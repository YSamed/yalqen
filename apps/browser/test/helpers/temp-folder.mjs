import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const folders = [];
process.once('exit', () => {
  for (const folder of folders) {
    try {
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (error) {
      console.warn(`Could not remove ${folder}:`, error.message);
    }
  }
});

/** A new folder that goes when the test file ends, after the last delayed save of a store in it. */
export function tempFolder(name) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), `yalqen-${name}-`));
  folders.push(folder);
  return folder;
}
