import fs from 'node:fs';
import path from 'node:path';
import { nativeImage, type NativeImage, type Session } from 'electron';
import { appFetch } from '../app/browser-fetch.js';
import { t } from '../../shared/i18n.js';
import type { ExtensionInfo, ExtensionSiteAccess } from '../../shared/types.js';
import { extensionSite, parseExtensionAccess } from '../../shared/extension-sites.js';
import {
  extensionIdentity,
  prepareRestrictedExtension,
  restrictedManifest,
  runtimeExtensionPath,
} from './extension-access.js';
import {
  actionTitle,
  extensionPage,
  iconFile,
  manifestText,
  optionsPage,
  parseMessages,
  popupPage,
  readJson,
  readManifest,
  resolveInside,
  withManifestKey,
  sanitizeSavedExtensions,
  type Manifest,
  type Messages,
  type SavedExtension,
} from './extension-manifest.js';
import { downloadCrx, parseStoreId } from './chrome-web-store.js';
import { JsonFile } from '../storage/json-file.js';
import { extractInWorker } from './zip.js';
import { ExtensionUpdater, type ConfirmUpdatePermissions, type UpdateOptions } from './extension-updater.js';
import type { ExtensionAction } from './action-menu.js';
import { errorMessage } from './extension-errors.js';

const MENU_ICON_SIZE = 16;
const LIST_ICON_SIZE = 64;
const STORE_DIRECTORY = 'store-extensions';

type StoreExtensionStatus = 'available' | 'installing' | 'installed';

interface ExtensionManagerOptions extends UpdateOptions {
  removed?: (extensionId: string) => void;
}

export class ExtensionManager {
  private readonly json: JsonFile;
  private readonly storeRoot: string;
  private readonly runtimeRoot: string;
  private entries: SavedExtension[];
  private readonly ids = new Map<string, string>();
  private readonly errors = new Map<string, string>();
  private readonly installing = new Set<string>();
  private readonly updater: ExtensionUpdater;
  private readonly changingAccess = new Set<string>();
  private readonly sessionSites = new Map<string, Set<string>>();
  private readonly loadingIds = new Set<string>();
  // Pinned extensions ask for these on every interface update, so each is read from disk once while it is loaded.
  private readonly menuIcons = new Map<string, NativeImage | null>();

  constructor(
    directory: string,
    private readonly browsing: Session,
    private readonly onChange: () => void,
    private readonly options: ExtensionManagerOptions = {},
  ) {
    const file = path.join(directory, 'extensions.json');
    this.storeRoot = path.join(directory, STORE_DIRECTORY);
    this.runtimeRoot = path.join(directory, 'extension-runtime');
    this.json = new JsonFile(file, 'extensions');
    this.entries = sanitizeSavedExtensions((readJson(file) as { extensions?: unknown } | null)?.extensions);
    this.updater = new ExtensionUpdater(
      {
        installing: this.installing,
        entries: () => this.entries,
        isStorePath: (directory) => this.isStorePath(directory),
        busy: (directory) => this.busy(directory),
        load: (directory) => this.load(directory),
        unload: (directory) => this.unload(directory),
        loadedId: (directory) => this.loadedAt(directory)?.id,
        onChange: () => this.onChange(),
      },
      options,
    );
    this.updater.recover();
  }

  async loadAll(): Promise<void> {
    await Promise.all(this.entries.filter((entry) => entry.enabled).map((entry) => this.load(entry.path)));
  }

  actions(): ExtensionAction[] {
    return this.entries.flatMap((entry) => {
      const extension = this.loadedAt(entry.path);
      if (!extension) return [];
      const manifest = extension.manifest as Manifest;
      return [
        {
          path: entry.path,
          id: extension.id,
          requestAccess: this.accessFor(entry.path).mode === 'click',
          title: actionTitle(manifest, extension.name),
          icon: this.menuIcon(entry.path, manifest),
          popupUrl: extensionPage(extension.url, popupPage(manifest)),
          optionsUrl: extensionPage(extension.url, optionsPage(manifest)),
        },
      ];
    });
  }

  list(): ExtensionInfo[] {
    return this.entries.map((entry) => {
      const extension = this.loadedAt(entry.path);
      const manifest = (extension?.manifest ?? readManifest(entry.path) ?? {}) as Manifest;
      const messages = this.messages(entry.path, manifest);
      return {
        path: entry.path,
        id: extension?.id ?? null,
        name: extension?.name || manifestText(manifest, 'name', messages) || path.basename(entry.path),
        version: extension?.version ?? manifestText(manifest, 'version', messages),
        description: manifestText(manifest, 'description', messages),
        enabled: entry.enabled,
        error: this.errors.get(entry.path) ?? null,
        icon: this.icon(entry.path, manifest, LIST_ICON_SIZE)?.toDataURL() ?? null,
        hasOptions: extension !== null && optionsPage(manifest) !== null,
        fromStore: this.isStorePath(entry.path),
        updating: this.busy(entry.path),
        updateError: this.updater.errors.get(entry.path) ?? null,
        access: this.accessFor(entry.path),
        sessionSites: [...(this.sessionSites.get(entry.path) ?? [])].sort(),
      };
    });
  }

  optionsUrl(directory: string): string | null {
    const extension = this.loadedAt(directory);
    return extension ? extensionPage(extension.url, optionsPage(extension.manifest as Manifest)) : null;
  }

  async install(chosen: string): Promise<string | null> {
    let directory: string;
    try {
      directory = fs.realpathSync(chosen);
    } catch (error) {
      return errorMessage(error);
    }
    if (this.changingAccess.has(directory)) return t('extensions.accessBusy');
    this.unload(directory);
    const error = await this.load(directory);
    const saved = this.entryAt(directory);
    if (error && !saved) {
      this.errors.delete(directory);
      return error;
    }
    if (saved) saved.enabled = true;
    else this.entries.push({ path: directory, enabled: true });
    this.changed();
    return error;
  }

  storeStatus(id: string): StoreExtensionStatus {
    if (this.installing.has(id)) return 'installing';
    return this.storeEntry(id) ? 'installed' : 'available';
  }

  storeEnabled(id: string): boolean {
    return this.storeEntry(id)?.enabled ?? false;
  }

  storeExtensions(): { id: string; extension: Electron.Extension }[] {
    return this.entries.flatMap((entry) => {
      const extension = this.isStorePath(entry.path) ? this.loadedAt(entry.path) : null;
      return extension ? [{ id: path.basename(entry.path), extension }] : [];
    });
  }

  async setStoreEnabled(id: string, enabled: boolean): Promise<void> {
    const entry = this.storeEntry(id);
    if (entry) await this.setEnabled(entry.path, enabled);
  }

  removeStore(id: string): void {
    const entry = this.storeEntry(id);
    if (entry) this.remove(entry.path);
  }

  async installFromStore(input: string): Promise<string | null> {
    const id = parseStoreId(input);
    if (!id) return t('extensions.invalidStoreId');
    if (this.installing.has(id)) return null;
    this.installing.add(id);
    this.onChange();
    try {
      return await this.downloadAndInstall(id);
    } finally {
      this.installing.delete(id);
      this.onChange();
    }
  }

  private async downloadAndInstall(id: string): Promise<string | null> {
    try {
      const { zip, key } = await downloadCrx(id, appFetch, process.versions.chrome);
      fs.mkdirSync(this.storeRoot, { recursive: true });
      const target = path.join(fs.realpathSync(this.storeRoot), id);
      const staging = `${target}.tmp`;
      fs.rmSync(staging, { recursive: true, force: true });
      try {
        await extractInWorker(zip, staging);
        if (key) this.pinExtensionId(staging, key);
        this.unload(target);
        fs.rmSync(target, { recursive: true, force: true });
        fs.renameSync(staging, target);
      } finally {
        fs.rmSync(staging, { recursive: true, force: true });
      }
      const known = this.entries.some((entry) => entry.path === target);
      const error = await this.install(target);
      if (error && !known) fs.rmSync(target, { recursive: true, force: true });
      return error;
    } catch (error) {
      return errorMessage(error);
    }
  }

  remove(directory: string): void {
    if (this.busy(directory) || !this.hasEntry(directory)) return;
    const id = this.ids.get(directory);
    this.unload(directory);
    if (id) this.options.removed?.(id);
    this.errors.delete(directory);
    this.updater.errors.delete(directory);
    this.entries = this.entries.filter((entry) => entry.path !== directory);
    this.deleteStoreFiles(directory);
    this.sessionSites.delete(directory);
    fs.rmSync(runtimeExtensionPath(this.runtimeRoot, directory), { recursive: true, force: true });
    this.changed();
  }

  async setEnabled(directory: string, enabled: boolean): Promise<void> {
    const entry = this.entryAt(directory);
    if (!entry || entry.enabled === enabled || this.busy(directory)) return;
    entry.enabled = enabled;
    if (enabled) {
      await this.load(directory);
    } else {
      this.unload(directory);
      this.errors.delete(directory);
    }
    this.changed();
  }

  accessFor(directory: string): ExtensionSiteAccess {
    const access = this.entryAt(directory)?.access ?? { mode: 'all' as const, sites: [] };
    return { mode: access.mode, sites: [...access.sites] };
  }

  /** Whether an extension is being installed, updated or reloaded, so one that is missing now may be back soon. */
  get changing(): boolean {
    return this.installing.size > 0 || this.changingAccess.size > 0 || this.loadingIds.size > 0;
  }

  hasEntry(directory: string): boolean {
    return this.entryAt(directory) !== undefined;
  }

  private entryAt(directory: string): SavedExtension | undefined {
    return this.entries.find((entry) => entry.path === directory);
  }

  private busy(directory: string): boolean {
    return this.installing.has(path.basename(directory)) || this.changingAccess.has(directory);
  }

  accessWillChange(directory: string, access: ExtensionSiteAccess): boolean {
    return (
      JSON.stringify(this.accessFor(directory)) !== JSON.stringify(access) || !!this.sessionSites.get(directory)?.size
    );
  }

  async setAccess(directory: string, value: unknown): Promise<string | null> {
    const access = parseExtensionAccess(value);
    if (!access) return t('extensions.accessInvalid');
    return this.changeAccess(directory, (entry) => {
      entry.access = access;
      this.sessionSites.delete(directory);
    });
  }

  async grantSite(directory: string, url: string): Promise<string | null> {
    const site = extensionSite(url);
    if (!site || this.accessFor(directory).mode !== 'click') return t('extensions.accessInvalid');
    return this.changeAccess(directory, () => {
      const sites = this.sessionSites.get(directory) ?? new Set<string>();
      if (sites.size >= 100 && !sites.has(site)) throw new Error(t('extensions.accessInvalid'));
      sites.add(site);
      this.sessionSites.set(directory, sites);
    });
  }

  private async changeAccess(directory: string, change: (entry: SavedExtension) => void): Promise<string | null> {
    const entry = this.entryAt(directory);
    if (!entry) return t('extensions.accessInvalid');
    if (this.busy(directory)) return t('extensions.accessBusy');
    this.changingAccess.add(directory);
    this.onChange();
    try {
      change(entry);
      this.unload(directory);
      if (entry.enabled) {
        const error = await this.load(directory);
        if (error) {
          entry.enabled = false;
          return error;
        }
      }
      return null;
    } catch (error) {
      return errorMessage(error);
    } finally {
      this.changingAccess.delete(directory);
      this.changed();
      this.saveNow();
    }
  }

  scheduleUpdates(): void {
    this.updater.schedule();
  }

  stopUpdates(): void {
    this.updater.stop();
  }

  checkForUpdates(confirm?: ConfirmUpdatePermissions): Promise<string | null> {
    return this.updater.check(confirm);
  }

  saveNow(): void {
    this.json.flush();
  }

  private async load(directory: string): Promise<string | null> {
    let reserved: string | null = null;
    try {
      const manifest = readManifest(directory);
      if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
        throw new Error(t('extensions.accessPackageFailed'));
      const identity = extensionIdentity(directory, manifest);
      if (
        this.loadingIds.has(identity.id) ||
        [...this.ids].some(([other, id]) => other !== directory && id === identity.id)
      )
        throw new Error(t('extensions.accessDuplicate'));
      reserved = identity.id;
      this.loadingIds.add(reserved);
      const access = this.accessFor(directory);
      const source =
        access.mode === 'all'
          ? directory
          : prepareRestrictedExtension(this.runtimeRoot, directory, {
              ...restrictedManifest(manifest, access, [...(this.sessionSites.get(directory) ?? [])]),
              key: identity.key,
            });
      const extension = await this.browsing.extensions.loadExtension(source);
      if (extension.id !== identity.id) {
        this.browsing.extensions.removeExtension(extension.id);
        throw new Error(t('extensions.accessPackageFailed'));
      }
      this.ids.set(directory, extension.id);
      this.errors.delete(directory);
      return null;
    } catch (error) {
      const message = errorMessage(error);
      this.errors.set(directory, message);
      console.warn(`[extensions] could not load ${directory}:`, message);
      return message;
    } finally {
      if (reserved) this.loadingIds.delete(reserved);
    }
  }

  private pinExtensionId(directory: string, key: string): void {
    const file = path.join(directory, 'manifest.json');
    const pinned = withManifestKey(fs.readFileSync(file, 'utf8'), key);
    if (pinned) fs.writeFileSync(file, pinned);
  }

  private isStorePath(directory: string): boolean {
    let root = path.resolve(this.storeRoot);
    try {
      root = fs.realpathSync(root);
    } catch {}
    let parent = path.dirname(directory);
    try {
      parent = fs.realpathSync(parent);
    } catch {}
    return parent === root && parseStoreId(path.basename(directory)) !== null;
  }

  private storeEntry(id: string): SavedExtension | undefined {
    return this.entries.find((entry) => path.basename(entry.path) === id && this.isStorePath(entry.path));
  }

  private deleteStoreFiles(directory: string): void {
    try {
      if (path.dirname(directory) === fs.realpathSync(this.storeRoot)) {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    } catch {}
  }

  private unload(directory: string): void {
    const id = this.ids.get(directory);
    if (!id) return;
    this.ids.delete(directory);
    this.menuIcons.delete(directory);
    if (this.browsing.extensions.getExtension(id)) this.browsing.extensions.removeExtension(id);
  }

  private loadedAt(directory: string): Electron.Extension | null {
    const id = this.ids.get(directory);
    return id ? this.browsing.extensions.getExtension(id) : null;
  }

  private messages(directory: string, manifest: Manifest): Messages {
    const locale = typeof manifest.default_locale === 'string' ? manifest.default_locale : null;
    const file = locale ? resolveInside(directory, path.join('_locales', locale, 'messages.json')) : null;
    return file ? parseMessages(readJson(file)) : {};
  }

  private menuIcon(directory: string, manifest: Manifest): NativeImage | null {
    let icon = this.menuIcons.get(directory);
    if (icon === undefined) {
      icon = this.icon(directory, manifest, MENU_ICON_SIZE);
      this.menuIcons.set(directory, icon);
    }
    return icon;
  }

  private icon(directory: string, manifest: Manifest, size: number): NativeImage | null {
    const relative = iconFile(manifest, size);
    const file = relative ? resolveInside(directory, relative) : null;
    if (!file) return null;
    const image = nativeImage.createFromPath(file);
    return image.isEmpty() ? null : image.resize({ width: size, height: size, quality: 'best' });
  }

  private changed(): void {
    this.json.schedule(() => ({ version: 1, extensions: this.entries }));
    this.onChange();
  }
}
