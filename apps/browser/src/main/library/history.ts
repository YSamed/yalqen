import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { JsonFile, readSaved, LAZY_SAVE_DELAY_MS } from '../storage/json-file.js';
import { indexHistory, searchKey, type HistoryIndex } from '../address-bar/suggestions.js';
import { withoutHash } from '../address-bar/url.js';

export const MAX_VISITS = 5000;
export const MAX_TITLE_CHANGES = 5;

export interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  visitedAt: number;
  faviconUrl?: string;
}

export type ImportedVisit = Pick<HistoryEntry, 'url' | 'title' | 'visitedAt'>;

export class HistoryStore {
  onChange: (() => void) | null = null;
  private readonly file: string;
  private entries: HistoryEntry[] = [];
  private readonly json: JsonFile;
  private cachedIndex: HistoryIndex | null = null;
  private readonly titleChanges = new WeakMap<HistoryEntry, number>();
  private readonly searchTexts = new WeakMap<HistoryEntry, { title: string; url: string; text: string }>();

  constructor(directory: string) {
    this.file = path.join(directory, 'history.json');
    this.json = new JsonFile(this.file, 'history');
    const data = readSaved<unknown[]>(this.file, Array.isArray);
    if (data) this.entries = data.filter(isHistoryEntry).slice(0, MAX_VISITS);
  }

  list(query = ''): HistoryEntry[] {
    const term = searchKey(query.trim()).slice(0, 200);
    if (!term) return [...this.entries];
    return this.entries.filter((entry) => {
      let cached = this.searchTexts.get(entry);
      if (!cached || cached.title !== entry.title || cached.url !== entry.url) {
        cached = { title: entry.title, url: entry.url, text: searchKey(`${entry.title} ${entry.url}`) };
        this.searchTexts.set(entry, cached);
      }
      return cached.text.includes(term);
    });
  }

  index(): HistoryIndex {
    this.cachedIndex ??= indexHistory(this.entries);
    return this.cachedIndex;
  }

  visit(url: string, title: string): string | null {
    if (!isWebUrl(url)) return null;
    const entry = { id: randomUUID(), url, title: title || url, visitedAt: Date.now() };
    this.entries.unshift(entry);
    if (this.entries.length > MAX_VISITS) this.entries.length = MAX_VISITS;
    this.changed();
    return entry.id;
  }

  importVisits(visits: readonly ImportedVisit[]): number {
    const newest = new Map<string, HistoryEntry>();
    for (const entry of this.entries) {
      const known = newest.get(entry.url);
      if (!known || known.visitedAt < entry.visitedAt) newest.set(entry.url, entry);
    }
    const added = new Set<HistoryEntry>();
    for (const { url, title, visitedAt } of visits) {
      const known = newest.get(url);
      if (!isWebUrl(url) || !Number.isFinite(visitedAt) || (known && known.visitedAt >= visitedAt)) continue;
      const entry = { id: randomUUID(), url, title: title || known?.title || url, visitedAt };
      newest.set(url, entry);
      added.add(entry);
    }
    if (added.size === 0) return 0;
    this.entries = [...this.entries, ...added].sort((a, b) => b.visitedAt - a.visitedAt).slice(0, MAX_VISITS);
    this.changed();
    return this.entries.filter((entry) => added.has(entry)).length;
  }

  setTitle(id: string | null, title: string): void {
    if (!id || !title) return;
    const entry = this.entries.find((item) => item.id === id);
    if (!entry || entry.title === title) return;
    const changes = this.titleChanges.get(entry) ?? 0;
    if (changes >= MAX_TITLE_CHANGES) return;
    this.titleChanges.set(entry, changes + 1);
    entry.title = title;
    this.changed(LAZY_SAVE_DELAY_MS);
  }

  setFavicon(id: string | null, faviconUrl: string): void {
    if (!id || !faviconUrl.startsWith('https:')) return;
    const entry = this.entries.find((item) => item.id === id);
    if (!entry || entry.faviconUrl === faviconUrl) return;
    entry.faviconUrl = faviconUrl;
    this.changed(LAZY_SAVE_DELAY_MS);
  }

  removeUrl(url: string): void {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.url !== url);
    if (this.entries.length !== before) this.removed();
  }

  removeSite(host: string, withSubdomains = false): number {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => {
      const entryHost = hostname(entry.url);
      return !(entryHost === host || (withSubdomains && entryHost.endsWith(`.${host}`)));
    });
    const removed = before - this.entries.length;
    if (removed) {
      this.removed();
      this.saveNow();
    }
    return removed;
  }

  removeRange(start: number, end: number): void {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.visitedAt < start || entry.visitedAt >= end);
    if (this.entries.length !== before) this.removed();
  }

  remove(id: string): void {
    const index = this.entries.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    this.entries.splice(index, 1);
    this.removed();
  }

  clear(): void {
    this.entries = [];
    this.removed();
    this.saveNow();
  }

  clearSince(since: number): void {
    this.entries = since > 0 ? this.entries.filter((entry) => entry.visitedAt < since) : [];
    this.removed();
    this.saveNow();
  }

  saveNow(): void {
    this.json.flush();
  }

  private removed(): void {
    this.json.forgetCopies();
    this.changed();
  }

  private changed(delayMs?: number): void {
    this.cachedIndex = null;
    this.json.schedule(() => this.entries, delayMs);
    this.onChange?.();
  }
}

export function isSameVisit(previousUrl: string, nextUrl: string): boolean {
  return withoutHash(previousUrl) === withoutHash(nextUrl);
}

export function isWebUrl(url: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

function isHistoryEntry(value: unknown): value is HistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<HistoryEntry>;
  return (
    typeof entry.id === 'string' &&
    typeof entry.url === 'string' &&
    isWebUrl(entry.url) &&
    typeof entry.title === 'string' &&
    typeof entry.visitedAt === 'number' &&
    Number.isFinite(entry.visitedAt) &&
    (entry.faviconUrl === undefined || typeof entry.faviconUrl === 'string')
  );
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
