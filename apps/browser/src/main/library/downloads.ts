import fs from 'node:fs';
import path from 'node:path';
import { formatBytes } from '../../shared/format-bytes.js';
import { t } from '../../shared/i18n.js';
import type { DownloadsSummary } from '../../shared/types.js';
import { JsonFile } from '../storage/json-file.js';

type DownloadState = 'progressing' | 'paused' | 'checking' | 'blocked' | 'completed' | 'cancelled' | 'interrupted';

export interface DownloadEntry {
  id: string;
  url: string;
  filename: string;
  savePath: string;
  state: DownloadState;
  receivedBytes: number;
  totalBytes: number;
  startedAt: number;
  private?: boolean;
  screenshot?: boolean;
  profile?: string;
}

const MAX_ENTRIES = 200;
const STATES = new Set<string>([
  'progressing',
  'paused',
  'checking',
  'blocked',
  'completed',
  'cancelled',
  'interrupted',
]);

export function uniquePath(directory: string, filename: string, taken: (file: string) => boolean): string {
  const name = path.basename(filename).replace(/^\.+/, '') || t('downloads.defaultFilename');
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = path.join(directory, name);
  for (let i = 1; taken(candidate); i++) candidate = path.join(directory, `${stem} (${i})${ext}`);
  return candidate;
}

export function downloadStatus(entry: DownloadEntry): string {
  const size =
    entry.totalBytes > 0
      ? `${formatBytes(entry.receivedBytes)} / ${formatBytes(entry.totalBytes)}`
      : formatBytes(entry.receivedBytes);
  switch (entry.state) {
    case 'progressing':
      return entry.totalBytes > 0
        ? t('downloads.progress', { percent: Math.floor((entry.receivedBytes / entry.totalBytes) * 100), size })
        : size;
    case 'paused':
      return t('downloads.paused', { size });
    case 'completed':
      return t('downloads.completed', { size: formatBytes(entry.totalBytes || entry.receivedBytes) });
    case 'checking':
      return t('threats.checkingFile');
    case 'blocked':
      return t('threats.blockedFile');
    case 'cancelled':
      return t('downloads.cancelled');
    case 'interrupted':
      return t('downloads.failed');
  }
}

export function isActive(entry: DownloadEntry): boolean {
  return entry.state === 'progressing' || entry.state === 'paused' || entry.state === 'checking';
}

export function downloadsSummary(entries: readonly DownloadEntry[]): Omit<DownloadsSummary, 'started' | 'completed'> {
  const active = entries.filter(isActive);
  const known = active.every((entry) => entry.totalBytes > 0);
  const total = active.reduce((sum, entry) => sum + entry.totalBytes, 0);
  const received = active.reduce((sum, entry) => sum + entry.receivedBytes, 0);
  return { active: active.length, progress: active.length > 0 && known && total > 0 ? received / total : null };
}

function isEntry(value: unknown): value is DownloadEntry {
  const entry = value as DownloadEntry;
  return (
    typeof entry === 'object' &&
    entry !== null &&
    typeof entry.id === 'string' &&
    typeof entry.url === 'string' &&
    typeof entry.filename === 'string' &&
    typeof entry.savePath === 'string' &&
    STATES.has(entry.state) &&
    Number.isFinite(entry.receivedBytes) &&
    Number.isFinite(entry.totalBytes) &&
    Number.isFinite(entry.startedAt) &&
    (entry.profile === undefined || typeof entry.profile === 'string')
  );
}

export class DownloadStore {
  readonly file: string;
  private readonly json: JsonFile;
  private entries: DownloadEntry[] = [];
  private started = 0;
  private completed = 0;

  constructor(directory: string) {
    this.file = path.join(directory, 'downloads.json');
    this.json = new JsonFile(this.file, 'downloads');
    try {
      const data: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(data)) {
        this.entries = data
          .filter(isEntry)
          .slice(0, MAX_ENTRIES)
          .map((entry) => (isActive(entry) ? { ...entry, state: 'interrupted' } : entry));
      }
    } catch {}
  }

  // profile: a space profile id or null for the shared pool; left out, every download counts.
  list(profile?: string | null): DownloadEntry[] {
    return this.of(profile).map((entry) => ({ ...entry }));
  }

  summary(profile?: string | null): DownloadsSummary {
    return { ...downloadsSummary(this.of(profile)), started: this.started, completed: this.completed };
  }

  get(id: string): DownloadEntry | undefined {
    const entry = this.entries.find((item) => item.id === id);
    return entry && { ...entry };
  }

  add(entry: DownloadEntry): void {
    if (!entry.screenshot) this.started++;
    this.entries.unshift({ ...entry });
    if (this.entries.length > MAX_ENTRIES) this.entries.length = MAX_ENTRIES;
    this.save();
  }

  update(id: string, patch: Partial<Omit<DownloadEntry, 'id'>>): void {
    const entry = this.entries.find((item) => item.id === id);
    if (!entry) return;
    const stateChanged = patch.state !== undefined && patch.state !== entry.state;
    if (stateChanged && patch.state === 'completed' && !entry.screenshot) this.completed++;
    Object.assign(entry, patch);
    if (stateChanged) this.save();
  }

  remove(id: string): void {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.id !== id);
    if (this.entries.length !== before) this.save();
  }

  removeSince(since: number): void {
    this.entries = this.entries.filter((entry) => isActive(entry) || entry.startedAt < since);
    this.save();
    this.saveNow();
  }

  removePrivate(): void {
    this.entries = this.entries.filter((entry) => !entry.private || isActive(entry));
  }

  clearFinished(profile?: string | null): void {
    const finished = new Set(this.of(profile).filter((entry) => !isActive(entry)));
    this.entries = this.entries.filter((entry) => !finished.has(entry));
    this.save();
  }

  removeProfile(profile: string): void {
    this.entries = this.entries.filter((entry) => entry.profile !== profile || isActive(entry));
    this.save();
  }

  private of(profile: string | null | undefined): DownloadEntry[] {
    return profile === undefined ? this.entries : this.entries.filter((entry) => (entry.profile ?? null) === profile);
  }

  saveNow(): void {
    this.json.flush();
  }

  private save(): void {
    this.json.schedule(() => this.entries.filter((entry) => !entry.private));
  }
}

export interface DownloadActions {
  open(id: string): void;
  show(id: string): void;
  pause(id: string): void;
  resume(id: string): void;
  cancel(id: string): void;
  retry(id: string): void;
  remove(id: string): void;
  showAll(): void;
  openFolder(): void;
}

export function downloadCommands(entry: DownloadEntry): [keyof DownloadActions & string, string][] {
  switch (entry.state) {
    case 'progressing':
      return [
        ['pause', t('downloads.pause')],
        ['cancel', t('downloads.cancel')],
      ];
    case 'paused':
      return [
        ['resume', t('downloads.resume')],
        ['cancel', t('downloads.cancel')],
      ];
    case 'completed':
      return [
        ['open', t('downloads.open')],
        ['show', t(process.platform === 'darwin' ? 'downloads.showInFinder' : 'downloads.showInFolder')],
        ['remove', t('downloads.removeFromList')],
      ];
    case 'checking':
      return [];
    case 'blocked':
      return [
        ['show', t(process.platform === 'darwin' ? 'downloads.showInFinder' : 'downloads.showInFolder')],
        ['remove', t('downloads.removeFromList')],
      ];
    case 'cancelled':
    case 'interrupted':
      return [
        ['retry', t('downloads.retry')],
        ['remove', t('downloads.removeFromList')],
      ];
  }
}
