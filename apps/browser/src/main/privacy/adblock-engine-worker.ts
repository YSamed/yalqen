import { parentPort } from 'node:worker_threads';
import { parseFilterLists, type FilterListsText } from './adblock-filters.js';

parentPort?.once('message', (input: FilterListsText) => {
  try {
    const bytes = parseFilterLists(input);
    parentPort?.postMessage(bytes, [bytes.buffer as ArrayBuffer]);
  } catch (error) {
    parentPort?.postMessage({ error: (error as Error).message });
  }
});
