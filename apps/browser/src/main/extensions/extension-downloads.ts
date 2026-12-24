import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { ExtensionEvent } from '../../shared/extension-bridge.js';
import { listOf, objectOf } from '../../shared/untyped.js';
import type { DownloadManager } from '../library/download-manager.js';
import { isActive, type DownloadEntry, type DownloadStore } from '../library/downloads.js';

export function chromeDownload(entry: DownloadEntry, id: number, exists: boolean) {
  const state = entry.state === 'completed' ? 'complete' : isActive(entry) ? 'in_progress' : 'interrupted';
  const error =
    entry.state === 'cancelled'
      ? 'USER_CANCELED'
      : entry.state === 'blocked'
        ? 'FILE_BLOCKED'
        : entry.state === 'interrupted'
          ? 'NETWORK_FAILED'
          : undefined;
  return {
    id,
    url: entry.url,
    finalUrl: entry.url,
    referrer: '',
    filename: entry.savePath,
    incognito: false,
    danger: entry.state === 'blocked' ? 'file' : 'safe',
    mime: '',
    startTime: new Date(entry.startedAt).toISOString(),
    state,
    paused: entry.state === 'paused',
    canResume: entry.state === 'paused',
    ...(error ? { error } : {}),
    bytesReceived: entry.receivedBytes,
    totalBytes: entry.totalBytes,
    fileSize: state === 'complete' ? entry.totalBytes || entry.receivedBytes : entry.totalBytes,
    exists,
  };
}

export type ChromeDownload = ReturnType<typeof chromeDownload>;
const DELTA_KEYS = ['state', 'paused', 'canResume', 'error', 'danger', 'filename', 'totalBytes', 'fileSize'] as const;

export function downloadChanges(
  before: ReadonlyMap<number, ChromeDownload>,
  after: ReadonlyMap<number, ChromeDownload>,
): ExtensionEvent[] {
  const changes: ExtensionEvent[] = [];
  for (const [id, item] of after) {
    const old = before.get(id);
    if (!old) {
      changes.push(['downloads.onCreated', [item]]);
      // A download that ends inside one diff still owes listeners the state change Chrome would report.
      if (item.state !== 'in_progress')
        changes.push(['downloads.onChanged', [{ id, state: { previous: 'in_progress', current: item.state } }]]);
      continue;
    }
    const delta: Record<string, unknown> = {};
    for (const key of DELTA_KEYS) {
      const previous = (old as Record<string, unknown>)[key];
      const current = (item as Record<string, unknown>)[key];
      if (previous !== current) delta[key] = { previous, ...(current !== undefined ? { current } : {}) };
    }
    if (Object.keys(delta).length > 0) changes.push(['downloads.onChanged', [{ id, ...delta }]]);
  }
  for (const id of before.keys()) if (!after.has(id)) changes.push(['downloads.onErased', [id]]);
  return changes;
}

export function matchesDownload(item: ChromeDownload, query: unknown): boolean {
  const { id, url, filename, state, paused, query: terms } = objectOf(query);
  if (id !== undefined && item.id !== id) return false;
  if (url !== undefined && item.url !== url) return false;
  if (filename !== undefined && item.filename !== filename) return false;
  if (state !== undefined && item.state !== state) return false;
  if (paused !== undefined && item.paused !== paused) return false;
  const text = `${item.url} ${item.filename}`.toLowerCase();
  for (const term of listOf(terms)) {
    if (typeof term !== 'string' || !term) continue;
    const excluded = term.startsWith('-');
    if (text.includes((excluded ? term.slice(1) : term).toLowerCase()) === excluded) return false;
  }
  return true;
}

const safeFilename = (filename: unknown): filename is string =>
  typeof filename === 'string' && !/(^|[\\/])\.\.([\\/]|$)/.test(filename) && !/^([\\/]|[A-Za-z]:)/.test(filename);

// shortcut: conflictAction is ignored and names always uniquify, so an extension can never overwrite a file; honor 'prompt' if an extension needs it.
export function suggestedFilename(suggestion: unknown): string | null {
  const { filename } = objectOf(suggestion);
  return safeFilename(filename) ? path.basename(filename) || null : null;
}

export function downloadRequest(options: unknown) {
  const { url, filename, method, headers } = objectOf(options);
  if (typeof url !== 'string') throw new Error('Download url is required');
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    throw new Error('Invalid URL');
  }
  if (!['http:', 'https:', 'data:'].includes(protocol)) throw new Error(`Cannot download ${protocol} urls`);
  if (method !== undefined && method !== 'GET') throw new Error('Only GET downloads are supported');
  if (filename !== undefined && !safeFilename(filename)) throw new Error('Invalid filename');
  const pairs = listOf(headers).map(objectOf);
  const record = Object.fromEntries(
    pairs
      .filter(({ name, value }) => typeof name === 'string' && typeof value === 'string')
      .map(({ name, value }) => [name, value]),
  ) as Record<string, string>;
  return { url, filename: filename ?? null, headers: Object.keys(record).length > 0 ? record : undefined };
}

export class ExtensionDownloads {
  private seen: Map<number, ChromeDownload> | null = null;
  private readonly ids = new Map<string, number>();
  private nextId = 1;

  constructor(
    private readonly store: DownloadStore,
    private readonly manager: DownloadManager,
    private readonly report: (event: ExtensionEvent) => void,
  ) {}

  changes(): ExtensionEvent[] {
    const now = new Map(
      this.visible().map((entry) => {
        const id = this.idOf(entry);
        return [id, chromeDownload(entry, id, entry.state === 'completed')] as const;
      }),
    );
    const before = this.seen;
    this.seen = now;
    return before ? downloadChanges(before, now) : [];
  }

  pending(entry: DownloadEntry): ChromeDownload {
    return chromeDownload(entry, this.idOf(entry), false);
  }

  async call(method: string, [first, second]: unknown[], permissions: readonly string[]): Promise<unknown> {
    const actions = this.manager.actions(() => {});
    switch (method) {
      case 'download': {
        const { url, filename, headers } = downloadRequest(first);
        const id = await this.manager.download(url, filename, headers);
        if (!id) throw new Error('Download canceled');
        return this.idOf({ id });
      }
      case 'search': {
        const { limit } = objectOf(first);
        const matches = this.matching(first).map(({ item }) => item);
        return Number.isInteger(limit) && (limit as number) > 0 ? matches.slice(0, limit as number) : matches;
      }
      case 'pause':
      case 'resume':
      case 'cancel':
      case 'show':
        actions[method](this.entryOf(first).id);
        return undefined;
      case 'open':
        if (!permissions.includes('downloads.open')) throw new Error('Missing downloads.open permission');
        actions.open(this.entryOf(first).id);
        return undefined;
      case 'showDefaultFolder':
        actions.openFolder();
        return undefined;
      case 'erase':
        return this.erase(first);
      case 'removeFile':
        return this.removeFile(first);
      case 'acceptDanger':
        this.entryOf(first);
        // shortcut: extensions can never override a threat-list block, add a user-confirmed path if a trusted extension needs it.
        throw new Error('Yalqen does not let extensions accept dangerous downloads.');
      case 'getFileIcon': {
        const { size } = objectOf(second);
        const icon = await app.getFileIcon(this.entryOf(first).savePath, { size: size === 16 ? 'small' : 'normal' });
        return icon.toDataURL();
      }
      case 'setShelfEnabled':
      case 'setUiOptions':
        return undefined;
    }
    throw new Error(`Unsupported downloads method: ${method}`);
  }

  private idOf({ id }: Pick<DownloadEntry, 'id'>): number {
    let numeric = this.ids.get(id);
    if (numeric === undefined) {
      numeric = this.nextId++;
      this.ids.set(id, numeric);
    }
    return numeric;
  }

  private visible(): DownloadEntry[] {
    // Chrome's API covers browser downloads only, so screenshots the user opted to list stay hidden from extensions.
    return this.store.list().filter((entry) => !entry.private && !entry.screenshot);
  }

  private entryOf(id: unknown): DownloadEntry {
    const found = this.visible().find((entry) => this.ids.get(entry.id) === id);
    if (!found) throw new Error('Invalid download id');
    return found;
  }

  private matching(query: unknown): { entry: DownloadEntry; item: ChromeDownload }[] {
    return this.visible()
      .map((entry) => ({
        entry,
        item: chromeDownload(entry, this.idOf(entry), entry.state === 'completed' && fs.existsSync(entry.savePath)),
      }))
      .filter(({ item }) => matchesDownload(item, query));
  }

  private erase(query: unknown): number[] {
    const erased = this.matching(query).filter(({ item }) => item.state !== 'in_progress');
    for (const { entry } of erased) this.store.remove(entry.id);
    this.manager.changed();
    return erased.map(({ item }) => item.id);
  }

  private async removeFile(id: unknown): Promise<undefined> {
    const { state, savePath } = this.entryOf(id);
    if (state !== 'completed') throw new Error('Download must be complete');
    const stat = await fs.promises.lstat(savePath).catch(() => null);
    if (!stat) throw new Error('Download file already deleted');
    if (!stat.isFile()) throw new Error('Download file was moved or replaced');
    await fs.promises.unlink(savePath);
    this.report(['downloads.onChanged', [{ id, exists: { previous: true, current: false } }]]);
    this.manager.changed();
    return undefined;
  }
}
