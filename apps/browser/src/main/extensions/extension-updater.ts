import fs from 'node:fs';
import path from 'node:path';
import { appFetch } from '../app/browser-fetch.js';
import { t } from '../../shared/i18n.js';
import { downloadCrx } from './chrome-web-store.js';
import { errorMessage } from './extension-errors.js';
import { readManifest, type Manifest, type SavedExtension } from './extension-manifest.js';
import { withGranted } from './extension-permissions.js';
import {
  addedPermissions,
  EXTENSION_CHECK_INTERVAL_MS,
  EXTENSION_FIRST_CHECK_MS,
  parseStoreUpdate,
  readUpdateManifest,
  updateManifestUrl,
} from './extension-updates.js';
import { extractInWorker } from './zip.js';

const DOWNLOAD_TIMEOUT_MS = 30_000;

export type ConfirmUpdatePermissions = (name: string, permissions: string[]) => Promise<boolean>;

export interface UpdateOptions {
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  automatic?: () => boolean;
}

interface UpdateHost {
  readonly installing: Set<string>;
  entries(): readonly SavedExtension[];
  isStorePath(directory: string): boolean;
  busy(directory: string): boolean;
  load(directory: string): Promise<string | null>;
  unload(directory: string): void;
  loadedId(directory: string): string | undefined;
  onChange(): void;
}

const mismatch = () => new Error(t('extensions.updatePackageMismatch'));
const removeDirectory = (directory: string) => fs.rmSync(directory, { recursive: true, force: true });

// The old files stay beside the new ones until the new version has loaded, so an update that fails or is cut short
// can be undone.
const stagingOf = (entry: SavedExtension) => `${entry.path}.update`;
const backupOf = (entry: SavedExtension) => `${entry.path}.previous`;

export class ExtensionUpdater {
  readonly errors = new Map<string, string>();
  private readonly requests = new Set<AbortController>();
  private checking: Promise<string | null> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly host: UpdateHost,
    private readonly options: UpdateOptions,
  ) {}

  schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.stopped && this.automatic()) this.checkAfter(EXTENSION_FIRST_CHECK_MS);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const controller of this.requests) controller.abort();
  }

  check(confirm?: ConfirmUpdatePermissions): Promise<string | null> {
    if (this.checking) return this.checking;
    if (this.stopped) return Promise.resolve(null);
    this.checking = this.updateAll(confirm).finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  recover(): void {
    for (const entry of this.host.entries()) {
      if (!this.host.isStorePath(entry.path)) continue;
      if (fs.existsSync(backupOf(entry))) this.restore(entry);
      removeDirectory(stagingOf(entry));
    }
  }

  private automatic(): boolean {
    return this.options.automatic?.() ?? true;
  }

  private checkAfter(delay: number): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.check().finally(() => {
        if (!this.stopped && !this.timer && this.automatic()) this.checkAfter(EXTENSION_CHECK_INTERVAL_MS);
      });
    }, delay);
    this.timer.unref();
  }

  private async updateAll(confirm?: ConfirmUpdatePermissions): Promise<string | null> {
    let firstError: string | null = null;
    for (const entry of [...this.host.entries()]) {
      if (this.stopped) break;
      const id = path.basename(entry.path);
      if (!this.host.isStorePath(entry.path) || this.host.busy(entry.path)) continue;
      this.host.installing.add(id);
      this.errors.delete(entry.path);
      this.host.onChange();
      try {
        const error = await this.update(entry, id, confirm);
        if (error) {
          this.errors.set(entry.path, error);
          firstError ??= error;
        }
      } catch (error) {
        const message = errorMessage(error);
        this.errors.set(entry.path, message);
        firstError ??= message;
      } finally {
        this.host.installing.delete(id);
        this.host.onChange();
      }
    }
    return firstError;
  }

  private async update(entry: SavedExtension, id: string, confirm?: ConfirmUpdatePermissions): Promise<string | null> {
    const controller = new AbortController();
    this.requests.add(controller);
    const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    try {
      const staged = await this.stage(entry, id, controller.signal);
      if (!staged) return null;
      clearTimeout(timeout);
      const permissions = addedPermissions(withGranted(staged.previous, entry.granted), staged.next);
      if (permissions.length > 0 && (!confirm || !(await confirm(String(staged.previous.name ?? id), permissions))))
        return t('extensions.updateNeedsPermission');
      if (
        this.stopped ||
        controller.signal.aborted ||
        !this.host.entries().includes(entry) ||
        (!confirm && !this.automatic())
      )
        return null;
      return await this.swap(entry, id);
    } catch (error) {
      return errorMessage(error);
    } finally {
      clearTimeout(timeout);
      this.requests.delete(controller);
      removeDirectory(stagingOf(entry));
    }
  }

  private async stage(
    entry: SavedExtension,
    id: string,
    signal: AbortSignal,
  ): Promise<{ previous: Manifest; next: Manifest } | null> {
    const fetchFile = this.options.fetch ?? appFetch;
    const staging = stagingOf(entry);
    const previous = readManifest(entry.path);
    if (!previous || typeof previous.version !== 'string') throw mismatch();
    const response = await fetchFile(updateManifestUrl(id, previous.version, process.versions.chrome), {
      credentials: 'omit',
      signal,
    });
    const update = parseStoreUpdate(await readUpdateManifest(response), id, previous.version);
    if (!update) return null;
    const { zip, key } = await downloadCrx(id, fetchFile, process.versions.chrome, { ...update, signal });
    if (!key) throw mismatch();
    removeDirectory(staging);
    await extractInWorker(zip, staging);
    const next = readManifest(staging);
    if (
      !next ||
      next.version !== update.version ||
      typeof next.manifest_version !== 'number' ||
      next.manifest_version < 3
    )
      throw mismatch();
    fs.writeFileSync(path.join(staging, 'manifest.json'), JSON.stringify({ ...next, key }, null, 2));
    return { previous, next };
  }

  private async swap(entry: SavedExtension, id: string): Promise<string | null> {
    try {
      this.host.unload(entry.path);
      fs.renameSync(entry.path, backupOf(entry));
      fs.renameSync(stagingOf(entry), entry.path);
      if (entry.enabled) {
        const error = await this.host.load(entry.path);
        if (error) throw new Error(error);
        if (this.host.loadedId(entry.path) !== id) throw mismatch();
      }
      removeDirectory(backupOf(entry));
      return null;
    } catch (error) {
      this.host.unload(entry.path);
      if (fs.existsSync(backupOf(entry))) this.restore(entry);
      if (entry.enabled) await this.host.load(entry.path);
      return errorMessage(error);
    }
  }

  private restore(entry: SavedExtension): void {
    removeDirectory(entry.path);
    fs.renameSync(backupOf(entry), entry.path);
  }
}
