import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { PhoneLinkView } from '../../shared/types.js';
import { JsonFile } from '../storage/json-file.js';
import type { Cipher } from '../privacy/passwords.js';
import { SYNC_DIRECTORY, parseSyncFile } from './folder-sync.js';
import { isWebUrl, type ImportedVisit } from './history.js';

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_TABS = 500;
const PAIRING_MS = 10 * 60_000;
const LISTEN_RETRY_MS = 30_000;
// A visit gets its title some seconds after it starts, so the newest visits wait for the next exchange.
export const SETTLE_MS = 10_000;
const DEVICE = /^[0-9a-f-]{36}$/;

export interface LinkedTab {
  url: string;
  title: string;
  // The tab in front in the window used last, so the phone can offer to continue it.
  active?: true;
}

interface SavedLink {
  version: 1;
  secret: string;
  port: number;
  device: string;
  name: string;
  syncedAt: number;
  lastRequest: number;
  tabs: LinkedTab[];
}

interface Link extends Omit<SavedLink, 'version' | 'secret'> {
  key: Buffer;
}

export interface PhoneLinkOptions {
  directory: string;
  cipher: Cipher;
  folder(): string | null;
  visits(after: number, until: number, limit: number): readonly ImportedVisit[];
  tabs(): LinkedTab[];
  importVisits(visits: ImportedVisit[]): void;
  onLinkChange(): void;
  onFile(): void;
  name?: string;
  now?(): number;
}

export function seal(key: Buffer, text: string, context: string): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(Buffer.from(context));
  return Buffer.concat([nonce, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]);
}

export function unseal(key: Buffer, data: Buffer, context: string): string | null {
  if (data.length < 28) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context)).setAuthTag(data.subarray(-16));
    return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function localHosts(): string[] {
  const addresses = Object.values(os.networkInterfaces()).flatMap((all) =>
    (all ?? []).flatMap((item) => (item.family === 'IPv4' && !item.internal ? [item.address] : [])),
  );
  const name = os.hostname();
  return [...(/^[\w-]+\.local$/i.test(name) ? [name] : []), ...addresses].slice(0, 8);
}

function parsePages(value: unknown, limit: number): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value
        .slice(0, limit)
        .filter((item) => typeof item?.url === 'string' && item.url.length <= 8192 && isWebUrl(item.url))
    : [];
}

const MAX_SYNCED_VISITS = 5000;
const titleOf = (value: unknown): string => (typeof value === 'string' ? value.slice(0, 512) : '');
const parseTabs = (value: unknown): LinkedTab[] =>
  parsePages(value, MAX_TABS).map((tab) => ({ url: tab.url as string, title: titleOf(tab.title) }));
const parseVisits = (value: unknown): ImportedVisit[] =>
  parsePages(value, MAX_SYNCED_VISITS).flatMap((visit) =>
    typeof visit.visitedAt === 'number' && Number.isFinite(visit.visitedAt)
      ? [{ url: visit.url as string, title: titleOf(visit.title), visitedAt: visit.visitedAt }]
      : [],
  );

// Serves the sync folder, new history and open tabs to one phone on the local network. The key travels only in the QR code.
// shortcut: one phone at a time; keep a list of links when people ask for a second one.
export class PhoneLink {
  private link: Link | null;
  private pairing: { key: Buffer; timer: NodeJS.Timeout } | null = null;
  private server: http.Server | null = null;
  private retry: NodeJS.Timeout | null = null;
  private readonly file: JsonFile;

  constructor(private readonly options: PhoneLinkOptions) {
    this.file = new JsonFile(path.join(options.directory, 'phone-link.json'), 'phone link');
    this.link = this.load();
  }

  // Used when the person syncs with no other computer, so the phone still has a folder to share.
  get folder(): string | null {
    return this.link ? path.join(this.options.directory, 'Phone Sync') : null;
  }

  get phone(): { name: string; tabs: readonly LinkedTab[] } | null {
    return this.link;
  }

  view(): PhoneLinkView {
    const port = (this.server?.address() as { port: number } | null)?.port;
    const code =
      this.pairing && port
        ? `com.yalqen.browser://pair?${new URLSearchParams({
            h: localHosts().join(','),
            p: String(port),
            k: this.pairing.key.toString('base64url'),
            n: this.computerName(),
          })
            .toString()
            .replaceAll('+', '%20')}`
        : null;
    return { name: this.link?.name ?? null, syncedAt: this.link?.syncedAt ?? null, code };
  }

  async start(): Promise<void> {
    if (this.link) await this.listen(this.link.port);
  }

  async pair(): Promise<PhoneLinkView> {
    if (!this.link && !this.pairing) {
      this.pairing = { key: randomBytes(32), timer: setTimeout(() => this.cancel(), PAIRING_MS) };
      this.pairing.timer.unref?.();
      await this.listen(0);
    }
    return this.view();
  }

  cancel(): void {
    if (!this.pairing) return;
    clearTimeout(this.pairing.timer);
    this.pairing = null;
    if (!this.link) this.close();
  }

  unlink(): void {
    this.cancel();
    this.close();
    if (!this.link) return;
    const folder = this.folder!;
    this.link = null;
    this.file.flush(() => null);
    // Stops the folder watcher first, because Windows can refuse to delete a watched folder.
    this.options.onLinkChange();
    fs.rmSync(folder, { recursive: true, force: true });
  }

  stop(): void {
    this.cancel();
    this.close();
    if (this.link) this.file.flush();
  }

  private computerName(): string {
    return (this.options.name ?? os.hostname().replace(/\.local$/i, '')).slice(0, 64);
  }

  private load(): Link | null {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file.file, 'utf8')) as Partial<SavedLink> | null;
      if (!saved || typeof saved.secret !== 'string' || !this.options.cipher.available()) return null;
      const key = Buffer.from(this.options.cipher.decrypt(saved.secret), 'base64');
      if (key.length !== 32 || !Number.isInteger(saved.port) || !DEVICE.test(saved.device ?? '')) return null;
      return {
        key,
        port: saved.port!,
        device: saved.device!,
        name: titleOf(saved.name),
        syncedAt: Number(saved.syncedAt) || 0,
        lastRequest: Number(saved.lastRequest) || 0,
        tabs: parseTabs(saved.tabs),
      };
    } catch {
      return null;
    }
  }

  private save(): void {
    const { cipher } = this.options;
    if (!this.link || !cipher.available()) return;
    this.file.schedule(() => {
      if (!this.link) return null;
      const { key, ...rest } = this.link;
      return { version: 1, secret: cipher.encrypt(key.toString('base64')), ...rest };
    });
  }

  private listen(port: number): Promise<void> {
    if (this.server) return Promise.resolve();
    const server = http.createServer((request, response) => this.receive(request, response));
    server.headersTimeout = 10_000;
    server.requestTimeout = 60_000;
    this.server = server;
    return new Promise((resolve) => {
      server.once('listening', resolve);
      server.on('error', (error) => {
        console.warn('[phone-link] could not listen:', error);
        if (this.server === server) {
          this.server = null;
          this.retry = setTimeout(() => void this.start(), LISTEN_RETRY_MS);
          this.retry.unref?.();
        }
        resolve();
      });
      server.listen(port, '0.0.0.0');
    });
  }

  private close(): void {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
  }

  private receive(request: http.IncomingMessage, response: http.ServerResponse): void {
    const refuse = (status: number) => void response.writeHead(status, { connection: 'close' }).end();
    if (request.method !== 'POST' || request.url !== '/sync') return refuse(404);
    if (Number(request.headers['content-length']) > MAX_BODY_BYTES) return refuse(413);
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('error', () => {});
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) request.destroy();
      else chunks.push(chunk);
    });
    request.on('end', () => {
      let answer: Buffer | null;
      try {
        answer = this.answer(Buffer.concat(chunks));
      } catch (error) {
        console.warn('[phone-link] could not answer:', error);
        return refuse(500);
      }
      if (!answer) return refuse(403);
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': answer.length });
      response.end(answer);
    });
  }

  private answer(body: Buffer): Buffer | null {
    const key = this.link?.key ?? this.pairing?.key;
    const text = key && unseal(key, body, 'request');
    if (!key || !text) return null;
    const request = JSON.parse(text) as Record<string, unknown>;
    const { id, time, device } = request;
    if (typeof id !== 'string' || typeof time !== 'number' || !Number.isFinite(time)) return null;
    if (typeof device !== 'string' || !DEVICE.test(device)) return null;
    // The phone counts up, so a recorded request does not work a second time.
    if (this.link && (device !== this.link.device || time <= this.link.lastRequest)) return null;

    const now = this.options.now?.() ?? Date.now();
    const isNew = !this.link;
    const link: Link = (this.link ??= {
      key,
      port: (this.server?.address() as { port: number } | null)?.port ?? 0,
      device,
      name: '',
      syncedAt: 0,
      lastRequest: 0,
      tabs: [],
    });
    if (isNew) {
      this.cancel();
      this.options.onLinkChange();
    }
    link.lastRequest = time;
    link.syncedAt = now;
    link.name = titleOf(request.name) || 'iPhone';
    link.tabs = parseTabs(request.tabs);
    this.save();

    const since = typeof request.since === 'number' ? request.since : 0;
    const until = now - SETTLE_MS;
    // Read before the import, so the phone does not get its own visits back.
    const visits = this.options
      .visits(since, until, MAX_SYNCED_VISITS)
      .map(({ url, title, visitedAt }) => ({ url, title, visitedAt }));
    const received = parseVisits(request.visits).map((visit) => ({
      ...visit,
      visitedAt: Math.min(visit.visitedAt, now),
    }));
    if (received.length) this.options.importVisits(received);
    if (request.put) this.store(device, request.put);
    return seal(
      key,
      JSON.stringify({
        name: this.computerName(),
        hosts: localHosts(),
        files: this.files(),
        visits,
        until,
        tabs: this.options.tabs().slice(0, MAX_TABS),
      }),
      `response:${id}`,
    );
  }

  private directory(): string | null {
    const folder = this.options.folder();
    return folder && path.join(folder, SYNC_DIRECTORY);
  }

  private files(): unknown[] {
    const directory = this.directory();
    if (!directory) return [];
    try {
      return fs.readdirSync(directory).flatMap((name) => {
        if (name.startsWith('.') || !name.endsWith('.json')) return [];
        const text = fs.readFileSync(path.join(directory, name), 'utf8');
        return parseSyncFile(text) ? [JSON.parse(text)] : [];
      });
    } catch {
      return [];
    }
  }

  private store(device: string, value: unknown): void {
    const directory = this.directory();
    const text = JSON.stringify(value);
    if (!directory || parseSyncFile(text)?.device !== device) return;
    const temp = path.join(directory, `.${device}.tmp`);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(temp, text, { mode: 0o600 });
    fs.renameSync(temp, path.join(directory, `${device}.json`));
    this.options.onFile();
  }
}
