import { displayHost } from './hosts.js';

export type OpenKind = 'child' | 'pinned' | 'active';

export interface OpenedBy {
  id: string;
  kind: OpenKind;
}

export interface OrganizeTab {
  id: string;
  title: string;
  url: string;
  openedBy: OpenedBy | null;
}

export type OrganizeReason = 'opener' | 'words' | 'site' | 'together';

export interface OrganizeGroup {
  name: string | null;
  reason: OrganizeReason;
  tabIds: string[];
}

// Sent to the sidebar just before the tabs move, so it can animate them from where they were.
export interface OrganizeMotion {
  undo: boolean;
  groups: { name: string; reason: OrganizeReason | null; tabIds: string[] }[];
}

export interface OrganizeInput {
  tabs: readonly OrganizeTab[];
  // Titles and URLs of the openers, including ones that are not candidates themselves (a pinned tab, a search page).
  openers?: ReadonlyMap<string, { title: string; url: string }>;
  together?: (a: string, b: string) => number;
}

export const MAX_ORGANIZE_TABS = 300;
const MERGE_AT = 0.4;
const WEIGHT = { opener: 1, sibling: 0.8, words: 0.8, together: 0.6, site: 0.45 } as const;
const MAX_NAME = 40;
const OPEN_KINDS: readonly OpenKind[] = ['child', 'pinned', 'active'];

const STOP_WORDS = new Set(
  (
    'the and for with from your you are this that what how why who new home page login sign log in on of to a an ' +
    'is it by at or be as my our not all can will just more about search results result inbox untitled tab ' +
    've ile bir bu şu için gibi daha çok en de da mi mı mu mü ne nasıl neden ana sayfa giriş arama sonuçları yeni ' +
    'www com org net http https'
  ).split(' '),
);
const SEARCH_HOST = /(^|\.)(google|bing|duckduckgo|yandex|yahoo|ecosia|startpage|search\.brave|kagi|baidu)\.[a-z.]+$/;
const SEARCH_PARAMS = ['q', 'p', 'text', 'query', 'wd'];

export function parseOpenedBy(value: unknown): OpenedBy | null {
  const record = value as Partial<Record<keyof OpenedBy, unknown>> | null;
  return typeof record?.id === 'string' && record.id && OPEN_KINDS.includes(record.kind as OpenKind)
    ? { id: record.id, kind: record.kind as OpenKind }
    : null;
}

export function searchQuery(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!SEARCH_HOST.test(parsed.hostname.toLowerCase())) return null;
    for (const name of SEARCH_PARAMS) {
      const query = parsed.searchParams.get(name)?.replace(/\s+/g, ' ').trim();
      if (query) return query.slice(0, MAX_NAME);
    }
  } catch {
    // Not a URL.
  }
  return null;
}

function siteOf(url: string): string | null {
  if (!/^https?:/i.test(url)) return null;
  const host = displayHost(url).toLowerCase();
  return host || null;
}

function brandOf(site: string | null): string | null {
  const labels = site?.split('.') ?? [];
  return labels.length >= 2 ? labels[labels.length - 2] : null;
}

const segmenter = new Intl.Segmenter('und', { granularity: 'word' });

// Lower-cases without a locale so İ and I fold to i on every system; Turkish ı stays distinct.
export function titleWords(title: string, site: string | null = null): string[] {
  const brand = brandOf(site);
  const words = new Set<string>();
  for (const { segment, isWordLike } of segmenter.segment(title.replace(/İ/g, 'i'))) {
    if (!isWordLike) continue;
    const word = segment.toLowerCase();
    if (/^\d+$/.test(word) || STOP_WORDS.has(word) || word === brand) continue;
    if (word.length < 2 && !/\p{Script=Han}/u.test(word)) continue;
    words.add(word);
  }
  return [...words];
}

interface Prepared {
  tab: OrganizeTab;
  site: string | null;
  vector: Map<string, number>;
  root: string | null;
  searches: boolean;
}

function prepare(input: OrganizeInput): Prepared[] {
  const tabs = input.tabs.slice(0, MAX_ORGANIZE_TABS);
  const words = tabs.map((tab) => titleWords(tab.title, siteOf(tab.url)));
  const frequency = new Map<string, number>();
  for (const list of words) for (const word of list) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  return tabs.map((tab, index) => {
    const vector = new Map<string, number>();
    let norm = 0;
    for (const word of words[index]) {
      const count = frequency.get(word) ?? 1;
      if (count < 2) continue;
      const weight = Math.log(1 + tabs.length / count);
      vector.set(word, weight);
      norm += weight * weight;
    }
    norm = Math.sqrt(norm);
    for (const [word, weight] of vector) vector.set(word, weight / norm);
    const opener = tab.openedBy && tab.openedBy.kind !== 'active' ? tab.openedBy.id : null;
    return { tab, site: siteOf(tab.url), vector, root: opener, searches: !!searchQuery(tab.url) };
  });
}

function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let sum = 0;
  for (const [word, weight] of a) sum += weight * (b.get(word) ?? 0);
  return sum;
}

function pairScore(a: Prepared, b: Prepared, input: OrganizeInput): number {
  let score = 0;
  if (a.root === b.tab.id || b.root === a.tab.id) score += WEIGHT.opener;
  else if (a.root && a.root === b.root) score += WEIGHT.sibling;
  score += WEIGHT.words * cosine(a.vector, b.vector);
  if (a.site && a.site === b.site && !(a.searches && b.searches)) score += WEIGHT.site;
  score += WEIGHT.together * Math.min(1, Math.max(0, input.together?.(a.tab.id, b.tab.id) ?? 0));
  return Math.min(1, score);
}

// Average linkage keeps one weak link from chaining two topics together, which single linkage would do.
function cluster(items: Prepared[], input: OrganizeInput): number[][] {
  const n = items.length;
  const score = Array.from({ length: n }, () => new Float32Array(n));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) score[i][j] = score[j][i] = pairScore(items[i], items[j], input);
  const members: (number[] | null)[] = items.map((_, index) => [index]);
  for (;;) {
    let best = MERGE_AT;
    let pair: [number, number] | null = null;
    for (let i = 0; i < n; i++) {
      if (!members[i]) continue;
      for (let j = i + 1; j < n; j++)
        if (members[j] && score[i][j] >= best) {
          best = score[i][j];
          pair = [i, j];
        }
    }
    if (!pair) break;
    const [keep, drop] = pair;
    const a = members[keep]!.length;
    const b = members[drop]!.length;
    for (let k = 0; k < n; k++) {
      if (!members[k] || k === keep || k === drop) continue;
      score[keep][k] = score[k][keep] = (a * score[keep][k] + b * score[drop][k]) / (a + b);
    }
    members[keep] = [...members[keep]!, ...members[drop]!];
    members[drop] = null;
  }
  return members.filter((group): group is number[] => group !== null);
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

// Keeps the words in the order a title has them, so "Roma otel" does not come out as "Otel roma".
function inReadingOrder(keywords: string[], group: Prepared[]): void {
  const title = group.find((item) => keywords.every((word) => item.vector.has(word)));
  if (!title) return;
  const order = [...title.vector.keys()];
  keywords.sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

function nameGroup(group: Prepared[], input: OrganizeInput): { name: string | null; reason: OrganizeReason } {
  const ids = new Set(group.map((item) => item.tab.id));
  const roots = group.flatMap((item) => (item.root ? [item.root] : []));
  const sharedRoot = roots.find((root) => ids.has(root) || roots.filter((other) => other === root).length > 1);
  if (sharedRoot) {
    const opener = group.find((item) => item.tab.id === sharedRoot)?.tab ?? input.openers?.get(sharedRoot);
    const query = opener && searchQuery(opener.url);
    if (query) return { name: capitalize(query), reason: 'opener' };
  }
  const weights = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const item of group)
    for (const [word, weight] of item.vector) {
      weights.set(word, (weights.get(word) ?? 0) + weight);
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  const keywords = [...weights]
    .filter(([word]) => (counts.get(word) ?? 0) * 2 >= group.length)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([word]) => word);
  inReadingOrder(keywords, group);
  const reason = sharedRoot ? 'opener' : keywords.length ? 'words' : null;
  if (keywords.length) return { name: capitalize(keywords.join(' ')).slice(0, MAX_NAME), reason: reason ?? 'words' };
  const sites = new Set(group.map((item) => item.site));
  if (sites.size === 1 && group[0].site) return { name: group[0].site, reason: reason ?? 'site' };
  return { name: null, reason: reason ?? 'together' };
}

export function organizeTabs(input: OrganizeInput, minSize = 2): OrganizeGroup[] {
  const items = prepare(input);
  return cluster(items, input)
    .filter((group) => group.length >= minSize)
    .map((group) => {
      const tabs = group.toSorted((a, b) => a - b).map((index) => items[index]);
      return { ...nameGroup(tabs, input), tabIds: tabs.map((item) => item.tab.id) };
    })
    .sort((a, b) => b.tabIds.length - a.tabIds.length);
}
