import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runInWorker } from '../app/worker-job.js';

// Below this, starting a worker costs the main thread more than the hashing, and many small files can finish at once.
const WORKER_MIN_BYTES = 8 * 1024 * 1024;

export async function hashFile(file: string): Promise<string[]> {
  const algorithms = [createHash('md5'), createHash('sha1'), createHash('sha256')];
  for await (const chunk of fs.createReadStream(file)) for (const hash of algorithms) hash.update(chunk);
  return algorithms.map((hash) => hash.digest('hex'));
}

/** The MD5, SHA-1 and SHA-256 of a file. A large file is read in a worker. */
export async function fileHashes(file: string): Promise<string[]> {
  const { size } = await fs.promises.stat(file);
  if (size < WORKER_MIN_BYTES) return hashFile(file);
  return runInWorker(path.join(__dirname, 'file-hashes-worker.js'), file, () => hashFile(file));
}
