import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_READER_STYLE, sanitizeReaderStyle, type ReaderStyle } from '../../shared/reader.js';
import { permissionOrigin } from '../privacy/permissions.js';
import { JsonFile } from '../storage/json-file.js';

export const MAX_READER_SITES = 500;

interface SavedReader {
  version: 1;
  sites: Record<string, ReaderStyle>;
}

const same = (a: ReaderStyle, b: ReaderStyle) =>
  a.size === b.size && a.easy === b.easy && a.color === b.color && a.always === b.always;

/** How the reader view looks on each site. Without a directory it lives in memory only, for private and developer tabs. */
export class ReaderStore {
  private readonly json: JsonFile | null;
  // Oldest change first.
  private readonly sites = new Map<string, ReaderStyle>();

  constructor(directory: string | null) {
    this.json = directory === null ? null : new JsonFile(path.join(directory, 'reader.json'), 'reader');
    this.load();
  }

  get(url: string): ReaderStyle {
    const origin = permissionOrigin(url);
    return { ...((origin && this.sites.get(origin)) || DEFAULT_READER_STYLE) };
  }

  /** Whether articles of the site open in the reader by themselves. A site's front page is never an article. */
  opens(url: string): boolean {
    if (!this.get(url).always) return false;
    const { pathname, search } = new URL(url);
    return pathname !== '/' || search !== '';
  }

  set(url: string, value: unknown): void {
    const origin = permissionOrigin(url),
      style = sanitizeReaderStyle(value);
    if (!origin || !style || same(style, this.get(url))) return;
    this.sites.delete(origin);
    if (!same(style, DEFAULT_READER_STYLE)) this.sites.set(origin, style);
    if (this.sites.size > MAX_READER_SITES) this.sites.delete(this.sites.keys().next().value!);
    this.json?.schedule((): SavedReader => ({ version: 1, sites: Object.fromEntries(this.sites) }));
  }

  saveNow(): void {
    this.json?.flush();
  }

  private load(): void {
    if (!this.json) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.json.file, 'utf8')) as SavedReader;
      if (data.version !== 1) return;
      for (const [key, value] of Object.entries(data.sites).slice(-MAX_READER_SITES)) {
        const style = sanitizeReaderStyle(value);
        if (style && permissionOrigin(key) === key) this.sites.set(key, style);
      }
    } catch {}
  }
}
