import fs from 'node:fs';
import type { Extension, Session } from 'electron';
import { JsonFile } from '../storage/json-file.js';
import { objectOf } from '../../shared/untyped.js';

export type InstalledDetails =
  { reason: 'install' } | { reason: 'update'; previousVersion: string } | { reason: 'chrome_update' };

interface SeenVersions {
  extension: string;
  /** Missing in what older versions of Yalqen saved. */
  browser?: string;
}

export function installedDetails(seen: SeenVersions | undefined, now: SeenVersions): InstalledDetails | null {
  if (!seen) return { reason: 'install' };
  if (seen.extension !== now.extension) return { reason: 'update', previousVersion: seen.extension };
  return seen.browser === now.browser ? null : { reason: 'chrome_update' };
}

// Electron never fires chrome.runtime.onInstalled, and extensions such as Bitwarden set their defaults there.
// Extensions installed before this record existed get "install" once, since they never had it. As in Chrome, they also
// hear of a new browser version, which brings back the menus that older versions of Yalqen lost.
export class InstallEvents {
  private readonly versions: Record<string, SeenVersions>;
  private readonly store: JsonFile;

  constructor(
    session: Session,
    file: string,
    private readonly dispatch: (extensionId: string, details: InstalledDetails) => void,
  ) {
    this.store = new JsonFile(file, 'extension-versions');
    this.versions = this.read(file);
    session.extensions.on('extension-loaded', (_event, extension) => this.loaded(extension));
    for (const extension of session.extensions.getAllExtensions()) this.loaded(extension);
  }

  forget(extensionId: string): void {
    if (!(extensionId in this.versions)) return;
    delete this.versions[extensionId];
    this.store.schedule(() => this.versions);
  }

  private loaded(extension: Extension): void {
    const now = { extension: extension.version, browser: process.versions.chrome };
    const details = installedDetails(this.versions[extension.id], now);
    if (!details) return;
    this.versions[extension.id] = now;
    this.store.schedule(() => this.versions);
    this.dispatch(extension.id, details);
  }

  private read(file: string): Record<string, SeenVersions> {
    try {
      const saved = Object.entries(objectOf(JSON.parse(fs.readFileSync(file, 'utf8'))));
      return Object.fromEntries(
        saved.map(([id, seen]) => [id, typeof seen === 'string' ? { extension: seen } : (seen as SeenVersions)]),
      );
    } catch {
      return {};
    }
  }
}
