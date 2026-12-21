import { isWebUrl, type HistoryStore, type ImportedVisit } from './history.js';
import { firefoxTimeToUnixMs, querySqliteCopy, webkitTimeToUnixMs } from './browser-import-storage.js';

export interface HistoryImportResult {
  visits: number;
  skipped: number;
}

interface ChromiumHistoryRow {
  url?: unknown;
  title?: unknown;
  last_visit_time?: unknown;
}

interface FirefoxHistoryRow {
  url?: unknown;
  title?: unknown;
  last_visit_date?: unknown;
}

// shortcut: an import writes in one go and stops the window for about a second at this size; import in parts to raise it.
export const MAX_IMPORTED_VISITS = 50_000;
const CHROMIUM_HISTORY_QUERY =
  'SELECT url, title, last_visit_time FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC, rowid';

type RowOrder = 'any' | 'newest-first';

export function parseChromiumHistory(rows: Iterable<ChromiumHistoryRow>, order: RowOrder = 'any'): ImportedVisit[] {
  return newestWebVisits(rows, (row) => webkitTimeToUnixMs(row.last_visit_time), order);
}

function newestWebVisits<Row extends { url?: unknown; title?: unknown }>(
  rows: Iterable<Row>,
  visitedAt: (row: Row) => number | null,
  sourceOrder: RowOrder,
): ImportedVisit[] {
  type Candidate = { visit: ImportedVisit; order: number };
  const newest: Candidate[] = [];
  const compare = (a: Candidate, b: Candidate) => a.visit.visitedAt - b.visit.visitedAt || b.order - a.order;
  const siftDown = (start: number): void => {
    let parent = start;
    for (;;) {
      const left = parent * 2 + 1;
      if (left >= newest.length) return;
      const right = left + 1;
      const child = right < newest.length && compare(newest[right], newest[left]) < 0 ? right : left;
      if (compare(newest[parent], newest[child]) <= 0) return;
      [newest[parent], newest[child]] = [newest[child], newest[parent]];
      parent = child;
    }
  };
  let heap = false;
  let order = 0;
  for (const row of rows) {
    if (sourceOrder === 'newest-first' && newest.length === MAX_IMPORTED_VISITS) break;
    const time = visitedAt(row);
    if (time === null) continue;
    if (newest.length === MAX_IMPORTED_VISITS) {
      if (!heap) {
        for (let index = Math.floor(newest.length / 2) - 1; index >= 0; index--) siftDown(index);
        heap = true;
      }
      if (time <= newest[0].visit.visitedAt) continue;
    }
    const url = typeof row.url === 'string' ? row.url : '';
    if (!isWebUrl(url)) continue;
    const candidate = {
      visit: { url, title: typeof row.title === 'string' ? row.title : '', visitedAt: time },
      order: order++,
    };
    if (newest.length < MAX_IMPORTED_VISITS) {
      newest.push(candidate);
      continue;
    }
    newest[0] = candidate;
    siftDown(0);
  }
  return newest.sort((a, b) => compare(b, a)).map(({ visit }) => visit);
}

export async function importChromiumHistory(store: HistoryStore, file: string): Promise<HistoryImportResult> {
  const visits = await querySqliteCopy(file, CHROMIUM_HISTORY_QUERY, (rows) =>
    parseChromiumHistory(rows, 'newest-first'),
  );
  const added = store.importVisits(visits);
  return { visits: added, skipped: visits.length - added };
}

const FIREFOX_HISTORY_QUERY =
  'SELECT url, title, last_visit_date FROM moz_places WHERE hidden = 0 ORDER BY last_visit_date DESC, rowid';

export function parseFirefoxHistory(rows: Iterable<FirefoxHistoryRow>, order: RowOrder = 'any'): ImportedVisit[] {
  return newestWebVisits(rows, (row) => firefoxTimeToUnixMs(row.last_visit_date), order);
}

export async function importFirefoxHistory(store: HistoryStore, file: string): Promise<HistoryImportResult> {
  const visits = await querySqliteCopy(file, FIREFOX_HISTORY_QUERY, (rows) =>
    parseFirefoxHistory(rows, 'newest-first'),
  );
  const added = store.importVisits(visits);
  return { visits: added, skipped: visits.length - added };
}
