import fs from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { ElectronBlocker, adsLists, fetchLists, fetchResources } from '@ghostery/adblocker-electron';
import { parseFilterLists, type FilterListsText } from './adblock-filters.js';

const FILTER_LISTS = [
  ...adsLists.filter((url) => !url.includes('/peter-lowe/')),
  'https://filters.adtidy.org/extension/ublock/filters/13.txt',
];
const LISTS_SIGNATURE = FILTER_LISTS.join('\n');
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

class ScopedScriptletBlocker extends ElectronBlocker {
  override getCosmeticsFilters(...args: Parameters<ElectronBlocker['getCosmeticsFilters']>) {
    const filters = super.getCosmeticsFilters(...args);
    return { ...filters, scripts: filters.scripts.map((script) => `(function () {\n${script}\n})();`) };
  }
}

export async function loadEngine(cacheFile: string): Promise<{ blocker: ElectronBlocker; stale: boolean }> {
  try {
    const { mtimeMs } = await fs.stat(cacheFile);
    const blocker = ScopedScriptletBlocker.deserialize(await fs.readFile(cacheFile));
    const listsChanged = (await fs.readFile(listsFile(cacheFile), 'utf8').catch(() => '')) !== LISTS_SIGNATURE;
    return { blocker, stale: listsChanged || Date.now() - mtimeMs > CACHE_MAX_AGE_MS };
  } catch {
    return { blocker: await fetchEngine(cacheFile), stale: false };
  }
}

export async function fetchEngine(cacheFile: string): Promise<ElectronBlocker> {
  const [lists, resources] = await Promise.all([fetchLists(fetch, FILTER_LISTS), fetchResources(fetch)]);
  const bytes = await parseInWorker({ lists: lists.join('\n'), resources });
  const blocker = ScopedScriptletBlocker.deserialize(bytes);
  const temp = `${cacheFile}.tmp`;
  await fs.mkdir(path.dirname(cacheFile), { recursive: true });
  await fs.writeFile(temp, bytes);
  await fs.rename(temp, cacheFile);
  await fs.writeFile(listsFile(cacheFile), LISTS_SIGNATURE);
  return blocker;
}

// Parsing the lists takes a quarter of a second or more; keep it off the main thread.
function parseInWorker(input: FilterListsText): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const parseHere = () => {
      try {
        resolve(parseFilterLists(input));
      } catch (error) {
        reject(error as Error);
      }
    };
    let worker: Worker;
    try {
      worker = new Worker(path.join(__dirname, 'adblock-engine-worker.js'));
    } catch {
      parseHere();
      return;
    }
    let settled = false;
    worker.once('message', (result: Uint8Array | { error: string }) => {
      settled = true;
      void worker.terminate();
      if (result instanceof Uint8Array) resolve(result);
      else reject(new Error(result.error));
    });
    worker.once('error', () => {
      if (settled) return;
      settled = true;
      parseHere();
    });
    worker.postMessage(input);
  });
}

function listsFile(cacheFile: string): string {
  return `${cacheFile}.lists`;
}
