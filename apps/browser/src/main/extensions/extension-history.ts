import type { ExtensionEvent } from '../../shared/extension-bridge.js';
import { objectOf } from '../../shared/untyped.js';
import { isWebUrl, type HistoryChange, type HistoryStore, type VisitedPage } from '../library/history.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RESULTS = 100;
const MAX_VISIT_EVENTS = 1000;

const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

function historyItem(page: VisitedPage) {
  return {
    id: page.id,
    url: page.url,
    title: page.title,
    lastVisitTime: page.visitedAt,
    visitCount: page.visits,
    typedCount: 0,
  };
}

export function searchHistory(store: HistoryStore, query: unknown, now: number) {
  const { text, startTime, endTime, maxResults } = objectOf(query);
  const start = time(startTime) ?? now - DAY_MS;
  const end = time(endTime) ?? Infinity;
  const limit = Number.isInteger(maxResults) && (maxResults as number) > 0 ? (maxResults as number) : DEFAULT_RESULTS;
  return store.pages(typeof text === 'string' ? text : '', start, end, limit).map(historyItem);
}

const noChange = () => ({ visited: new Set<string>(), removed: new Set<string>(), cleared: false });

export class ExtensionHistory {
  private seen = noChange();

  constructor(private readonly store: HistoryStore) {}

  note({ visited = [], removed = [], cleared = false }: HistoryChange): void {
    if (cleared) this.seen = { ...noChange(), cleared };
    for (const url of visited) this.seen.visited.add(url);
    for (const url of removed) this.seen.removed.add(url);
  }

  changes(): ExtensionEvent[] {
    const { visited, removed, cleared } = this.seen;
    this.seen = noChange();
    const changes: ExtensionEvent[] = [...visited]
      .slice(0, MAX_VISIT_EVENTS)
      .flatMap((url) => this.store.pageAt(url) ?? [])
      .map((page) => ['history.onVisited', [historyItem(page)]]);
    const gone = [...removed].filter((url) => !this.store.pageAt(url));
    if (cleared) changes.push(['history.onVisitRemoved', [{ allHistory: true, urls: [] }]]);
    else if (gone.length > 0) changes.push(['history.onVisitRemoved', [{ allHistory: false, urls: gone }]]);
    return changes;
  }

  call(method: string, [query]: unknown[]): unknown {
    const { store } = this;
    const { url, title, startTime, endTime } = objectOf(query);
    switch (method) {
      case 'search':
        return searchHistory(store, query, Date.now());
      case 'getVisits': {
        if (typeof url !== 'string') throw new Error('url is required');
        const visits = store.visitsTo(url);
        return visits.map((entry) => ({
          id: visits[0].id,
          visitId: entry.id,
          visitTime: entry.visitedAt,
          referringVisitId: '0',
          transition: 'link',
          isLocal: true,
        }));
      }
      case 'addUrl':
        if (typeof url !== 'string' || !isWebUrl(url)) throw new Error('Url is invalid.');
        store.visit(url, typeof title === 'string' ? title : '');
        return undefined;
      case 'deleteUrl':
        if (typeof url !== 'string') throw new Error('url is required');
        store.removeUrl(url);
        return undefined;
      case 'deleteRange': {
        const start = time(startTime);
        const end = time(endTime);
        if (start === undefined || end === undefined) throw new Error('startTime and endTime are required');
        store.removeRange(start, end);
        return undefined;
      }
      case 'deleteAll':
        store.clear();
        return undefined;
    }
    throw new Error(`Unsupported history method: ${method}`);
  }
}
