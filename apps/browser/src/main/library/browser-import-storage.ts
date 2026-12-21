import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WEBKIT_EPOCH_OFFSET_MS = 11_644_473_600_000;

function microsToUnixMs(value: unknown, epochOffsetMs: number): number | null {
  const micros =
    typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' ? Number(value) : 0;
  const ms = Math.floor(micros / 1000) - epochOffsetMs;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function webkitTimeToUnixMs(value: unknown): number | null {
  return microsToUnixMs(value, WEBKIT_EPOCH_OFFSET_MS);
}

export function firefoxTimeToUnixMs(value: unknown): number | null {
  return microsToUnixMs(value, 0);
}

export async function querySqliteCopy<Result>(
  file: string,
  query: string,
  read: (rows: Iterable<Record<string, unknown>>) => Result,
): Promise<Result> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yalqen-sqlite-'));
  try {
    const copy = path.join(dir, 'source.sqlite');
    await fs.promises.copyFile(file, copy);
    for (const suffix of ['-wal', '-journal']) {
      await fs.promises.copyFile(file + suffix, copy + suffix).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- load SQLite only when importing
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(copy, { readBigInts: true });
    try {
      return read(db.prepare(query).iterate());
    } catch (error) {
      const errcode = (error as { errcode?: unknown } | null)?.errcode;
      throw errcode === 1 || errcode === 26 ? new SyntaxError('Unexpected database') : error;
    } finally {
      db.close();
    }
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}
