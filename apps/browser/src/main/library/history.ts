import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { indexPage, searchKey, type HistoryIndex, type IndexedPage } from '../address-bar/suggestions.js';
import { withoutHash } from '../address-bar/url.js';
import { readSaved, reportLostFile } from '../storage/json-file.js';
import { storageDomain } from '../privacy/site-storage.js';
import { siteIcons } from './site-icons.js';

export const MAX_TITLE_CHANGES = 5;
// shortcut: the address bar looks in this many newest pages (p95 about 1 ms); give it a text index if people miss older ones.
export const MAX_INDEXED_PAGES = 20_000;
const MAX_TRACKED_TITLES = 1000;
const SCHEMA_VERSION = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
const OLD_FILE_KEPT_MS = 30 * DAY_MS;

const SCHEMA = `
  CREATE TABLE pages (
    id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, origin TEXT NOT NULL, title TEXT NOT NULL,
    text TEXT NOT NULL, favicon TEXT, visits INTEGER NOT NULL, last INTEGER NOT NULL
  );
  CREATE TABLE visits (id INTEGER PRIMARY KEY AUTOINCREMENT, page INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX pages_by_origin ON pages (origin, last);
  CREATE INDEX pages_by_time ON pages (last);
  CREATE INDEX visits_by_time ON visits (at);
  CREATE INDEX visits_by_page ON visits (page, at);
  PRAGMA user_version = ${SCHEMA_VERSION};`;
const ENTRY = 'CAST(v.id AS TEXT) AS id, p.url, p.title, v.at AS visitedAt, p.favicon AS faviconUrl';
const PAGES = `SELECT (SELECT CAST(id AS TEXT) FROM visits WHERE page = p.id ORDER BY at DESC, id DESC LIMIT 1) AS id,
  p.url, p.title, p.last AS visitedAt, p.favicon AS faviconUrl, p.visits FROM pages p`;
const ENTRIES = `SELECT ${ENTRY} FROM visits v JOIN pages p ON p.id = v.page`;

export interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  visitedAt: number;
  faviconUrl?: string | null;
}

export type ImportedVisit = Pick<HistoryEntry, 'url' | 'title' | 'visitedAt'>;

export interface VisitedPage extends HistoryEntry {
  visits: number;
}

export interface HistoryChange {
  visited?: string[];
  removed?: string[];
  cleared?: boolean;
}

interface PageRow {
  id: number;
  url: string;
  title: string;
  visits: number;
  last: number;
}

type TouchedPage = Pick<PageRow, 'url' | 'visits' | 'last'>;

export class HistoryStore {
  onChange: ((change: HistoryChange) => void) | null = null;
  private readonly file: string;
  private readonly oldFile: string;
  private db: DatabaseSync | null;
  private readonly statements = new Map<string, StatementSync>();
  private cachedPages: Map<string, IndexedPage> | null = null;
  private readonly hostIcons = new Map<string, string | undefined>();
  private readonly titleChanges = new Map<string, number>();
  private expiredAt = 0;

  constructor(
    directory: string,
    private readonly keptMonths: () => number = () => 0,
  ) {
    this.file = path.join(directory, 'history.db');
    this.oldFile = path.join(directory, 'history.json');
    this.db = this.open();
    this.takeOldFile();
  }

  /** Visits, newest first. */
  list(query = '', limit = -1, offset = 0): HistoryEntry[] {
    const { where, values } = matching(query);
    const matches = where && `WHERE page IN (SELECT p.id FROM pages p ${where})`;
    // Picks the rows before it reads their pages, so skipped and unmatched visits cost little.
    return this.rows(
      `SELECT ${ENTRY} FROM (SELECT * FROM visits ${matches} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?) v
       JOIN pages p ON p.id = v.page ORDER BY v.at DESC, v.id DESC`,
      ...values,
      limit,
      offset,
    );
  }

  count(query = ''): number {
    const { where, values } = matching(query);
    const [row] = this.rows<{ visits: number | null }>(
      `SELECT sum(p.visits) AS visits FROM pages p ${where}`,
      ...values,
    );
    return row?.visits ?? 0;
  }

  /** Pages visited in the range, each with its newest visit there and its count of all visits. */
  pages(query: string, start: number, end: number, limit: number): VisitedPage[] {
    const { where, values } = matching(query);
    const [newest] = this.rows<{ last: number }>('SELECT last FROM pages ORDER BY last DESC LIMIT 1');
    if (!newest) return [];
    if (end > newest.last)
      return this.rows(
        `${PAGES} ${where || 'WHERE true'} AND p.last >= ? ORDER BY p.last DESC, p.id DESC LIMIT ?`,
        ...values,
        start,
        limit,
      );
    return this.rows(
      `SELECT ${ENTRY.replace('v.at', 'max(v.at)')}, p.visits FROM visits v JOIN pages p ON p.id = v.page
       ${where || 'WHERE true'} AND v.at >= ? AND v.at < ? GROUP BY p.id ORDER BY visitedAt DESC, v.id DESC LIMIT ?`,
      ...values,
      start,
      end,
      limit,
    );
  }

  recentPages(limit: number): VisitedPage[] {
    return this.rows(`${PAGES} ORDER BY p.last DESC LIMIT ?`, limit);
  }

  topPages(limit: number): { url: string; title: string }[] {
    return this.rows('SELECT url, title FROM pages ORDER BY visits DESC, last DESC LIMIT ?', limit);
  }

  visitsTo(url: string): HistoryEntry[] {
    return this.rows(`${ENTRIES} WHERE p.url = ? ORDER BY v.at DESC, v.id DESC`, url);
  }

  between(after: number, until: number, limit: number): HistoryEntry[] {
    return this.rows(
      `${ENTRIES} WHERE v.at > ? AND v.at <= ? ORDER BY v.at DESC, v.id DESC LIMIT ?`,
      after,
      until,
      limit,
    );
  }

  /** Visited sites, the latest first. */
  origins(): string[] {
    return this.rows<{ origin: string }>('SELECT origin FROM pages GROUP BY origin ORDER BY max(last) DESC').map(
      ({ origin }) => origin,
    );
  }

  pageAt(url: string): VisitedPage | undefined {
    return this.rows<VisitedPage>(`${PAGES} WHERE p.url = ?`, url)[0];
  }

  siteIcons(domains: readonly string[]): Record<string, string> {
    if (domains.length === 0) return {};
    const wanted = new Set(domains);
    const origins = this.origins().filter((origin) => wanted.has(storageDomain(new URL(origin).hostname)));
    const sites = this.rows<{ url: string; faviconUrl: string }>(
      `SELECT origin AS url, favicon AS faviconUrl, max(last) AS last FROM pages
       WHERE favicon IS NOT NULL AND origin IN (SELECT value FROM json_each(?)) GROUP BY origin ORDER BY last DESC`,
      JSON.stringify(origins),
    );
    return siteIcons(sites, domains);
  }

  index(): HistoryIndex {
    const pages = (this.cachedPages ??= new Map(
      this.rows<PageRow>(
        'SELECT url, title, visits, last FROM pages ORDER BY last DESC LIMIT ?',
        MAX_INDEXED_PAGES,
      ).map((page) => [page.url, indexPage(page.url, page.title, page.visits, page.last)]),
    ));
    return { pages: { [Symbol.iterator]: () => pages.values() }, favicons: { get: (host) => this.hostIcon(host) } };
  }

  visit(url: string, title: string): string | null {
    if (!isWebUrl(url)) return null;
    const now = Date.now();
    if (now - this.expiredAt > DAY_MS) this.expire(now);
    const id = this.attempt(null, () => this.write(() => this.addVisit(url, title, now)));
    if (id !== null) this.onChange?.({ visited: [url] });
    return id;
  }

  importVisits(visits: readonly ImportedVisit[]): number {
    const oldest = this.oldestKept(Date.now());
    const added = this.attempt([], () =>
      this.write(() =>
        visits.flatMap(({ url, title, visitedAt }) => {
          const at = Math.trunc(visitedAt);
          if (!isWebUrl(url) || !Number.isFinite(at) || at < oldest) return [];
          const known = this.page(url);
          if (known && known.last >= at) return [];
          this.addVisit(url, title, at);
          return [url];
        }),
      ),
    );
    if (added.length > 0) {
      this.cachedPages = null;
      this.onChange?.({ visited: added });
    }
    return added.length;
  }

  setTitle(id: string | null, title: string): void {
    if (!id || !title) return;
    const page = this.pageOfVisit(id);
    if (!page || page.title === title) return;
    const changes = this.titleChanges.get(id) ?? 0;
    if (changes >= MAX_TITLE_CHANGES) return;
    if (this.titleChanges.size >= MAX_TRACKED_TITLES) this.titleChanges.clear();
    this.titleChanges.set(id, changes + 1);
    this.run('UPDATE pages SET title = ?, text = ? WHERE id = ?', title, searchText(page.url, title), page.id);
    this.reindex({ ...page, title });
  }

  setFavicon(id: string | null, faviconUrl: string): void {
    if (!id || !faviconUrl.startsWith('https:')) return;
    const page = this.pageOfVisit(id);
    if (!page) return;
    this.hostIcons.clear();
    this.run('UPDATE pages SET favicon = ?1 WHERE id = ?2 AND favicon IS NOT ?1', faviconUrl, page.id);
  }

  removeUrl(url: string): void {
    this.removeVisits('page = (SELECT id FROM pages WHERE url = ?)', url);
  }

  removeSite(host: string, withSubdomains = false): number {
    const origins = this.origins().filter((origin) => {
      const { hostname } = new URL(origin);
      return hostname === host || (withSubdomains && hostname.endsWith(`.${host}`));
    });
    return this.removeVisits(
      'page IN (SELECT id FROM pages WHERE origin IN (SELECT value FROM json_each(?)))',
      JSON.stringify(origins),
    );
  }

  removeRange(start: number, end: number): void {
    this.removeVisits('at >= ? AND at < ?', start, end);
  }

  remove(id: string): void {
    this.removeVisits('id = ?', Number(id));
  }

  clear(): void {
    this.clearSince(-Infinity);
  }

  clearSince(since: number): void {
    if (since <= 0) fs.rmSync(this.oldFile, { force: true });
    this.removeVisits('at >= ?', since);
  }

  /** Drops visits older than the time the user keeps history for. */
  expire(now = Date.now()): void {
    this.expiredAt = now;
    const oldest = this.oldestKept(now);
    if (Number.isFinite(oldest)) this.dropVisits('at < ?', oldest);
  }

  close(): void {
    this.statements.clear();
    this.db?.close();
    this.db = null;
  }

  private oldestKept(now: number): number {
    const months = this.keptMonths();
    if (!months) return -Infinity;
    const oldest = new Date(now);
    oldest.setMonth(oldest.getMonth() - months);
    return oldest.getTime();
  }

  private open(): DatabaseSync {
    try {
      return this.openFile();
    } catch (error) {
      console.error('[history] could not open the database:', (error as Error).message);
      if (isDamaged(error)) return this.replaceFile();
    }
    return this.openMemory();
  }

  private replaceFile(): DatabaseSync {
    try {
      for (const suffix of ['-wal', '-shm']) fs.rmSync(this.file + suffix, { force: true });
      fs.renameSync(this.file, `${this.file}.corrupt`);
      reportLostFile(this.file);
      return this.openFile();
    } catch (error) {
      console.error('[history] could not replace the database:', (error as Error).message);
      return this.openMemory();
    }
  }

  // Browsing goes on without saving visits, and the next start tries the file again.
  private openMemory(): DatabaseSync {
    return prepare(new DatabaseSync(':memory:'));
  }

  private openFile(): DatabaseSync {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.closeSync(fs.openSync(this.file, 'a', 0o600));
    const db = new DatabaseSync(this.file, { timeout: 1000 });
    try {
      return prepare(db);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  // Earlier versions kept history in a JSON file. An older version that runs again writes a new one, so every start looks.
  private takeOldFile(): void {
    const backup = `${this.oldFile}.bak`;
    try {
      const entries = readSaved<unknown[]>(this.oldFile, Array.isArray)?.filter(isOldEntry);
      if (entries) {
        this.write(() => {
          for (const { url, title, visitedAt, faviconUrl } of entries.toReversed()) {
            const at = Math.trunc(visitedAt);
            const known = this.page(url);
            if (known && this.rows('SELECT 1 FROM visits WHERE page = ? AND at = ?', known.id, at).length > 0) continue;
            this.addVisit(url, title, at, faviconUrl);
          }
        });
        if (this.db?.location()) fs.rmSync(this.oldFile);
      } else if (Date.now() - fs.statSync(backup).mtimeMs > OLD_FILE_KEPT_MS) {
        fs.rmSync(backup);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        console.error('[history] could not take over the old file:', (error as Error).message);
    }
  }

  // Must run inside write().
  private addVisit(url: string, title: string, at: number, favicon: string | null = null): string {
    let page = this.page(url);
    const named = title && title !== url;
    if (page) {
      const newest = at >= page.last;
      const name = named && newest ? title : page.title;
      this.statement(
        `UPDATE pages SET visits = visits + 1, last = max(last, ?), title = ?, text = ?, favicon = coalesce(?, favicon)
         WHERE id = ?`,
      ).run(at, name, searchText(url, name), favicon, page.id);
      page = { ...page, title: name, visits: page.visits + 1, last: Math.max(page.last, at) };
    } else {
      const name = title || url;
      const { lastInsertRowid } = this.statement(
        'INSERT INTO pages (url, origin, title, text, favicon, visits, last) VALUES (?, ?, ?, ?, ?, 1, ?)',
      ).run(url, new URL(url).origin, name, searchText(url, name), favicon, at);
      page = { id: Number(lastInsertRowid), url, title: name, visits: 1, last: at };
    }
    const { lastInsertRowid } = this.statement('INSERT INTO visits (page, at) VALUES (?, ?)').run(page.id, at);
    this.reindex(page);
    return String(lastInsertRowid);
  }

  private removeVisits(where: string, ...values: SQLInputValue[]): number {
    for (const copy of [`${this.file}.corrupt`, `${this.oldFile}.bak`, `${this.oldFile}.corrupt`])
      fs.rmSync(copy, { force: true });
    return this.dropVisits(where, ...values);
  }

  private dropVisits(where: string, ...values: SQLInputValue[]): number {
    const { removed, touched } = this.attempt({ removed: 0, touched: [] as TouchedPage[] }, () =>
      this.write(() => {
        this.statement('DELETE FROM touched').run();
        this.statement(`INSERT INTO touched SELECT DISTINCT page FROM visits WHERE ${where}`).run(...values);
        const { changes } = this.statement(`DELETE FROM visits WHERE ${where}`).run(...values);
        const touched = this.statement(
          `UPDATE pages SET (visits, last) = (SELECT count(*), coalesce(max(at), 0) FROM visits WHERE page = pages.id)
           WHERE id IN (SELECT page FROM touched) RETURNING url, visits, last`,
        ).all() as unknown as TouchedPage[];
        this.statement('DELETE FROM pages WHERE visits = 0 AND id IN (SELECT page FROM touched)').run();
        return { removed: Number(changes), touched };
      }),
    );
    if (removed === 0) return 0;
    this.refreshIndex(touched);
    this.hostIcons.clear();
    const cleared = this.rows('SELECT 1 FROM visits LIMIT 1').length === 0;
    // The log still holds the deleted rows until it is folded into the file.
    this.attempt(undefined, () => {
      if (cleared) this.db?.exec('VACUUM');
      this.db?.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    });
    this.onChange?.(
      cleared ? { cleared } : { removed: touched.filter(({ visits }) => visits === 0).map(({ url }) => url) },
    );
    return removed;
  }

  private page(url: string): PageRow | undefined {
    return this.statement('SELECT id, url, title, visits, last FROM pages WHERE url = ?').get(url) as
      PageRow | undefined;
  }

  private pageOfVisit(id: string): PageRow | undefined {
    return this.rows<PageRow>(
      'SELECT p.id, p.url, p.title, p.visits, p.last FROM visits v JOIN pages p ON p.id = v.page WHERE v.id = ?',
      Number(id),
    )[0];
  }

  private hostIcon(host: string): string | undefined {
    if (this.hostIcons.has(host)) return this.hostIcons.get(host);
    const origins = ['https://', 'https://www.', 'http://', 'http://www.'].map((prefix) => prefix + host);
    const [found] = this.rows<{ favicon: string }>(
      'SELECT favicon FROM pages WHERE origin IN (?, ?, ?, ?) AND favicon IS NOT NULL ORDER BY last DESC LIMIT 1',
      ...origins,
    );
    this.hostIcons.set(host, found?.favicon);
    return found?.favicon;
  }

  private reindex({ url, title, visits, last }: Omit<PageRow, 'id'>): void {
    this.cachedPages?.set(url, indexPage(url, title, visits, last));
  }

  private refreshIndex(touched: readonly TouchedPage[]): void {
    // A full index leaves out older pages, and they may now take the place of the removed ones.
    if (!this.cachedPages || this.cachedPages.size >= MAX_INDEXED_PAGES) {
      this.cachedPages = null;
      return;
    }
    for (const { url, visits, last } of touched) {
      const page = this.cachedPages.get(url);
      if (visits === 0) this.cachedPages.delete(url);
      else if (page) this.cachedPages.set(url, { ...page, visits, lastVisit: last });
    }
  }

  private write<T>(work: () => T): T {
    const { db } = this;
    if (!db) throw new Error('The history is closed');
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      this.cachedPages = null;
      throw error;
    }
  }

  private run(sql: string, ...values: SQLInputValue[]): void {
    this.attempt(undefined, () => void this.statement(sql).run(...values));
  }

  private rows<T = HistoryEntry>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.attempt([], () => this.statement(sql).all(...values) as T[]);
  }

  private statement(sql: string): StatementSync {
    if (!this.db) throw new Error('The history is closed');
    let statement = this.statements.get(sql);
    if (!statement) this.statements.set(sql, (statement = this.db.prepare(sql)));
    return statement;
  }

  // A full or failing disk must not stop browsing.
  private attempt<T>(fallback: T, work: () => T): T {
    if (!this.db) return fallback;
    try {
      return work();
    } catch (error) {
      console.error('[history]', (error as Error).message);
      if (isDamaged(error)) {
        this.close();
        this.cachedPages = null;
        this.hostIcons.clear();
        this.db = this.replaceFile();
      }
      return fallback;
    }
  }
}

class UnknownSchema extends Error {}

// SQLITE_CORRUPT and SQLITE_NOTADB; the higher bits hold the detail.
function isDamaged(error: unknown): boolean {
  return error instanceof UnknownSchema || [11, 26].includes((error as { errcode: number }).errcode & 0xff);
}

function prepare(db: DatabaseSync): DatabaseSync {
  db.exec(
    'PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY',
  );
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (version === 0) db.exec(`BEGIN; ${SCHEMA} COMMIT`);
  else if (version !== SCHEMA_VERSION) throw new UnknownSchema(`Unknown version ${version}`);
  db.exec('CREATE TEMP TABLE touched (page INTEGER PRIMARY KEY)');
  return db;
}

function searchText(url: string, title: string): string {
  return searchKey(`${title} ${url}`);
}

function matching(query: string): { where: string; values: string[] } {
  const term = searchKey(query.trim()).slice(0, 200);
  return term ? { where: 'WHERE instr(p.text, ?) > 0', values: [term] } : { where: '', values: [] };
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

function isOldEntry(value: unknown): value is HistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<HistoryEntry>;
  return (
    typeof entry.url === 'string' &&
    isWebUrl(entry.url) &&
    typeof entry.title === 'string' &&
    typeof entry.visitedAt === 'number' &&
    Number.isFinite(entry.visitedAt) &&
    (entry.faviconUrl === undefined || typeof entry.faviconUrl === 'string')
  );
}
