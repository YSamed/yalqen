import { randomUUID } from 'node:crypto';
import { readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from '../storage/json-file.js';

// Local files used to be opened as file:// pages. Electron keeps the
// grantFileProtocolExtraPrivileges fuse on for castLabs signing, so a file:// page
// shares an origin with every other local file: an image can be drawn to a canvas,
// a stylesheet read through the CSSOM, and a script executed. Chrome taints those
// reads; this scheme restores that by giving every local document its own origin and
// serving the document's resources from a second origin. The document still loads its
// own images, styles and scripts, but cannot read them back, and absolute file:
// references are refused by the document's policy.
export const LOCAL_SCHEME = 'yalqen-local';
export const DOC_SUFFIX = '.doc';
export const RES_SUFFIX = '.res';
const MAX_ENTRIES = 256;
const STORE_VERSION = 2;

export interface LocalEntry {
  file: string;
  directory: string;
  at: number;
  persist: boolean;
}

const entries = new Map<string, LocalEntry>();
const tokensByFile = new Map<string, string>();
let storeFile: string | null = null;

interface SavedEntry {
  token: string;
  file: string;
}

function addEntry(token: string, file: string, persist: boolean, at: number): void {
  entries.set(token, { file, directory: path.dirname(file), at, persist });
  tokensByFile.set(file, token);
}

function dropEntry(token: string): void {
  const entry = entries.get(token);
  entries.delete(token);
  if (entry && tokensByFile.get(entry.file) === token) tokensByFile.delete(entry.file);
}

// Tokens are stable per file so a restored tab, a bookmark or a reopened file keep
// the same origin, and only the directories the user opened are written to disk.
export function initializeLocalPages(directory: string): void {
  storeFile = path.join(directory, 'local-pages.json');
  try {
    const data = JSON.parse(readFileSync(storeFile, 'utf8')) as { version?: unknown; entries?: unknown };
    if (data.version !== STORE_VERSION || !Array.isArray(data.entries)) return;
    for (const value of data.entries.slice(0, MAX_ENTRIES) as SavedEntry[]) {
      if (typeof value?.token !== 'string' || typeof value?.file !== 'string') continue;
      addEntry(value.token, path.resolve(value.file), true, 0);
    }
  } catch {}
}

function persistLocalPages(): void {
  if (!storeFile) return;
  const saved = [...entries]
    .filter(([, entry]) => entry.persist)
    .map(([token, entry]): SavedEntry => ({ token, file: entry.file }));
  const content = JSON.stringify({ version: STORE_VERSION, entries: saved });
  if (!writeFileAtomic(storeFile, content)) console.warn('[local-pages] could not save the open directories');
}

export function localEntry(token: string): LocalEntry | undefined {
  return entries.get(token);
}

export function forgetLocalEntries(): void {
  entries.clear();
  tokensByFile.clear();
  if (!storeFile) return;
  try {
    unlinkSync(storeFile);
  } catch {}
}

function encodePath(relative: string): string {
  return relative
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function documentUrl(token: string): string {
  const entry = entries.get(token);
  return entry ? `${LOCAL_SCHEME}://${token}${DOC_SUFFIX}/${encodePath(path.basename(entry.file))}` : '';
}

export function resourceBase(token: string): string {
  const entry = entries.get(token);
  return entry ? `${LOCAL_SCHEME}://${token}${RES_SUFFIX}/${encodePath(path.basename(entry.file))}` : '';
}

export function openLocalPage(file: string, persist = true): string | null {
  const resolved = path.resolve(file);
  const name = path.basename(resolved);
  if (!name) return null;
  const existing = tokensByFile.get(resolved);
  if (existing && entries.has(existing)) {
    const entry = entries.get(existing);
    if (entry) {
      entry.at = Date.now();
      entry.persist ||= persist;
      persistLocalPages();
      return documentUrl(existing);
    }
  }
  const token = randomUUID();
  addEntry(token, resolved, persist, Date.now());
  while (entries.size > MAX_ENTRIES) {
    let oldestToken: string | undefined;
    let oldestAt = Infinity;
    for (const [candidate, entry] of entries) {
      if (entry.at < oldestAt) {
        oldestAt = entry.at;
        oldestToken = candidate;
      }
    }
    if (!oldestToken) break;
    dropEntry(oldestToken);
  }
  persistLocalPages();
  return documentUrl(token);
}
