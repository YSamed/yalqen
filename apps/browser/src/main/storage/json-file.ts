import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { bench } from '../bench/bench.js';

const SAVE_DELAY_MS = 500;
export const LAZY_SAVE_DELAY_MS = 5000;
const MAX_SAVE_WAIT_MS = 5000;

export function writeFileAtomic(file: string, content: string): boolean {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, content, { mode: 0o600 });
    fs.renameSync(temp, file);
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

const damagedFiles = { restored: [] as string[], lost: [] as string[] };

/** Files found damaged since the last call, so the app can tell the user once. */
export function takeDamagedFiles(): { restored: string[]; lost: string[] } {
  return { restored: damagedFiles.restored.splice(0), lost: damagedFiles.lost.splice(0) };
}

/** Adds a store of another kind to what takeDamagedFiles() tells. */
export function reportLostFile(file: string): void {
  damagedFiles.lost.push(path.basename(file));
}

/** Makes the backup match the file and drops a damaged copy, so deleted data does not live on beside it. */
export function renewCopies(file: string): void {
  dropCopies(file);
  backUp(file);
}

function dropCopies(file: string): void {
  for (const copy of [`${file}.bak`, `${file}.corrupt`]) fs.rmSync(copy, { force: true });
}

function backUp(file: string): void {
  const temp = `${file}.bak.tmp`;
  try {
    fs.copyFileSync(file, temp, fs.constants.COPYFILE_FICLONE);
    fs.renameSync(temp, `${file}.bak`);
  } catch (error) {
    console.warn(`[storage] could not back up ${path.basename(file)}:`, error);
    fs.rmSync(temp, { force: true });
  }
}

/**
 * Reads a store's file. A damaged file, or one this version does not know, is moved aside instead of being
 * overwritten by the next save, and the copy from the last good start takes its place.
 */
export function readSaved<T>(file: string, valid: (data: T) => boolean): T | null {
  const read = (from: string): T => {
    const data = JSON.parse(fs.readFileSync(from, 'utf8')) as T;
    if (typeof data !== 'object' || data === null || !valid(data)) throw new SyntaxError('Unexpected content');
    return data;
  };
  try {
    const data = read(file);
    backUp(file);
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    // Only the kind of error: a JSON error message quotes the content.
    console.warn(`[storage] ${path.basename(file)} is damaged:`, (error as Error).name);
  }
  try {
    fs.renameSync(file, `${file}.corrupt`);
  } catch (error) {
    console.warn(`[storage] could not set ${path.basename(file)} aside:`, error);
  }
  try {
    const data = read(`${file}.bak`);
    fs.copyFileSync(`${file}.bak`, file);
    damagedFiles.restored.push(path.basename(file));
    return data;
  } catch {
    damagedFiles.lost.push(path.basename(file));
    return null;
  }
}

export class JsonFile {
  private timer: NodeJS.Timeout | null = null;
  private pendingSince = 0;
  private pendingDelay = 0;
  private generation = 0;
  private data: (() => unknown) | null = null;
  private dirty = false;
  private copiesDropped = false;

  constructor(
    readonly file: string,
    private readonly label: string,
    private readonly maxWaitMs = MAX_SAVE_WAIT_MS,
  ) {}

  schedule(data: () => unknown, delayMs = SAVE_DELAY_MS): void {
    this.data = data;
    this.dirty = true;
    if (this.timer && delayMs > this.pendingDelay) return;
    const now = Date.now();
    if (this.timer) clearTimeout(this.timer);
    else this.pendingSince = now;
    this.pendingDelay = delayMs;
    const wait = Math.max(0, Math.min(delayMs, this.pendingSince + this.maxWaitMs - now));
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.writeInBackground();
    }, wait);
  }

  /** Call when the user deletes data: the copies go now and the backup returns with the next save. */
  forgetCopies(): void {
    dropCopies(this.file);
    this.copiesDropped = true;
  }

  flush(data?: () => unknown): boolean {
    if (data) {
      this.data = data;
      this.dirty = true;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.dirty || !this.data) return true;
    this.generation++;
    const temp = `${this.file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(temp, this.serialize(this.data), { mode: 0o600 });
      fs.renameSync(temp, this.file);
      this.dirty = false;
      this.saved();
      return true;
    } catch (error) {
      console.warn(`[${this.label}] could not save:`, error);
      return false;
    }
  }

  private async writeInBackground(): Promise<void> {
    if (!this.data) return;
    const generation = ++this.generation;
    const temp = `${this.file}.${generation}.tmp`;
    try {
      const json = this.serialize(this.data);
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      // Without the flush a power cut can leave the renamed file empty.
      await fs.promises.writeFile(temp, json, { mode: 0o600, flush: true });
      if (generation !== this.generation) {
        await fs.promises.rm(temp, { force: true });
        return;
      }
      fs.renameSync(temp, this.file);
      if (!this.timer) this.dirty = false;
      this.saved();
    } catch (error) {
      console.warn(`[${this.label}] could not save:`, error);
      await fs.promises.rm(temp, { force: true }).catch(() => {});
    }
  }

  private saved(): void {
    if (!this.copiesDropped) return;
    this.copiesDropped = false;
    backUp(this.file);
  }

  private serialize(data: () => unknown): string {
    const started = performance.now();
    const json = JSON.stringify(data());
    bench?.countWrite(this.label, Buffer.byteLength(json), performance.now() - started);
    return json;
  }
}
