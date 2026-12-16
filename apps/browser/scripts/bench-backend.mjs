import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { mainModule } from './main-module.mjs';

const { values } = parseArgs({
  options: {
    'module-dir': { type: 'string', default: path.resolve(fileURLToPath(new URL('../dist/main/', import.meta.url))) },
    out: { type: 'string' },
    omnibox: { type: 'string', default: '5000,50000,500000' },
  },
});
const load = async (file) => (await import(pathToFileURL(mainModule(values['module-dir'], `${file}.js`)))).default;
const { HistoryStore } = await load('library/history');
const { EMPTY_HISTORY_INDEX, suggest } = await load('address-bar/suggestions');
const { BookmarkStore, bookmarksMenuTemplate } = await load('library/bookmarks');
const { matchRequestRule } = await load('devtools/request-rules');
const { tabListOrder } = await load('tabs/tab-shortcuts');
const { setThirdPartyCookieBlocking } = await load('privacy/third-party-cookies');

const visits = Array.from({ length: 5000 }, (_, index) => ({
  id: String(index),
  url: `https://site${index % 400}.example/articles/${index}`,
  title: `Article ${index} – Site ${index % 400}`,
  visitedAt: 1_000_000 - index * 100,
  faviconUrl: `https://site${index % 400}.example/favicon.ico`,
}));
const suggestionTabs = visits.slice(0, 500).map(({ id, title, url }) => ({ id, title, url }));
const bookmarkFolders = Array.from({ length: 250 }, (_, index) => ({
  id: String(index),
  title: `Folder ${index}`,
  createdAt: index,
}));
const bookmarkList = visits.map(({ id, url, title, visitedAt }) => ({
  id,
  url,
  title,
  folderId: Number(id) % 100 === 0 ? null : String(Number(id) % bookmarkFolders.length),
  createdAt: visitedAt,
}));
const rules = Array.from({ length: 100 }, (_, index) => ({
  id: String(index),
  enabled: true,
  pattern: `https://api${index}.example/v1/*`,
  action: 'block',
}));
const tabs = Array.from({ length: 500 }, (_, index) => ({
  id: String(index),
  pinnedUrl: index < 250 ? `https://site${index}.example/` : null,
}));
const opened = new Map(tabs.slice(0, 250).map(({ id }) => [id, '250']));
let checksum = 0;
const cookieListeners = {};
const cookieSession = {
  webRequest: Object.fromEntries(
    ['onBeforeSendHeaders', 'onHeadersReceived', 'onCompleted', 'onErrorOccurred'].map((name) => [
      name,
      (listener) => {
        cookieListeners[name] = listener;
      },
    ]),
  ),
  cookies: { remove: async () => {} },
};
setThirdPartyCookieBlocking(cookieSession, true);
const cookiePage = { getURL: () => 'https://www.example.co.uk/articles/123', isDestroyed: () => false };
const cookieRequests = Array.from({ length: 16 }, (_, index) => ({
  id: index,
  url: `https://cdn${index % 8}.${index < 8 ? 'example.co.uk' : 'tracker.net'}/resource/${index}`,
  resourceType: 'script',
  webContents: cookiePage,
  requestHeaders: { Cookie: 'existing=1', Accept: '*/*' },
}));

function measure(name, iterations, run) {
  for (let index = 0; index < Math.min(iterations, 100); index++) run(index);
  const samples = [];
  for (let repeat = 0; repeat < 7; repeat++) {
    const start = performance.now();
    for (let index = 0; index < iterations; index++) run(index);
    samples.push((performance.now() - start) / iterations);
  }
  samples.sort((a, b) => a - b);
  return { name, iterations, medianMs: Number(samples[3].toFixed(6)) };
}

// Repeat visits, many sites and Turkish titles, the same on every run. Oldest first, so an import keeps the repeats.
function omniboxVisits(count) {
  let seed = 1;
  const random = (limit) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
    return (seed >>> 8) % limit;
  };
  const words =
    'Şirket haber kiralık daire İstanbul yazılım geliştirme güncel spor ekonomi kitap ürün fiyat çeviri öğrenci okul sağlık müzik oyun video tarif yemek seyahat otel uçak bilet github issue pull react svelte rust electron docs api guide'.split(
      ' ',
    );
  const slug = (word) =>
    word
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z]/g, '');
  const pages = Array.from({ length: Math.ceil(count / 2) }, (_, index) => {
    const [first, second, third] = [0, 0, 0].map(() => words[random(words.length)]);
    const site = random(Math.ceil(count / 40));
    return {
      url: `https://www.site${site}.com/${slug(first)}/${slug(second)}-${index}`,
      title: `${first} ${second} ${third} ${index}`,
    };
  });
  const start = Date.now() - 300 * 24 * 60 * 60 * 1000;
  return Array.from({ length: count }, (_, index) => ({
    // The smaller of two draws makes some pages far more visited than others.
    ...pages[Math.min(random(pages.length), random(pages.length))],
    visitedAt: start + index,
  }));
}

const OMNIBOX_TERMS = ['şirket haber', 'İSTANBUL', 'kiralık', 'github', 'site42', 'zzzqqq'];

function keystrokes(name, visitCount, type) {
  const inputs = OMNIBOX_TERMS.flatMap((term) =>
    [...term].map((_, index, letters) => letters.slice(0, index + 1).join('')),
  );
  for (const input of inputs) type(input);
  const samples = [];
  for (let repeat = 0; repeat < 10; repeat++) {
    for (const input of inputs) {
      const start = performance.now();
      checksum += type(input).length;
      samples.push(performance.now() - start);
    }
  }
  samples.sort((a, b) => a - b);
  const at = (share) => Number(samples[Math.floor(samples.length * share)].toFixed(3));
  return { name, visits: visitCount, medianMs: at(0.5), p95Ms: at(0.95), maxMs: at(0.9999) };
}

// Times each key typed in the address bar, and the first one after a new visit changed the index.
function measureOmnibox(count) {
  const visits = omniboxVisits(count);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-omnibox-bench-'));
  const store = new HistoryStore(folder);
  try {
    store.importVisits(visits);
    const type = (input) => suggest(input, { tabs: [], bookmarks: [], history: store.index() });
    return [
      keystrokes('each key', count, type),
      keystrokes('a visit and its first key', count, (input) => {
        store.visit('https://visited.example/', 'Visited');
        return type(input);
      }),
    ];
  } finally {
    store.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-backend-bench-'));
let results;
try {
  fs.writeFileSync(path.join(directory, 'history.json'), JSON.stringify(visits));
  fs.writeFileSync(
    path.join(directory, 'bookmarks.json'),
    JSON.stringify({ version: 1, folders: bookmarkFolders, bookmarks: bookmarkList }),
  );
  const store = new HistoryStore(directory);
  const sources = { tabs: [], bookmarks: [], history: store.index() };
  const bookmarkStore = new BookmarkStore(directory);
  results = [
    measure('history page search, 5000 visits', 500, (index) => {
      const query = ['article', 'site12', 'missing'][index % 3];
      checksum += store.count(query) + store.list(query, 500).length;
    }),
    measure('suggestions, broad match, 5000 pages', 1000, () => {
      checksum += suggest('article', sources).length;
    }),
    measure('suggestions, broad match, 500 fresh tabs per input', 500, () => {
      const freshTabs = suggestionTabs.map(({ id, title, url }) => ({ id, title, url }));
      checksum += suggest('article', { tabs: freshTabs, bookmarks: [], history: EMPTY_HISTORY_INDEX }).length;
    }),
    measure('bookmark search, 5000 bookmarks', 200, (index) => {
      checksum += bookmarkStore.bookmarks(['article', 'site12', 'missing'][index % 3]).length;
    }),
    measure('bookmark suggestions, 5000 bookmarks', 200, (index) => {
      checksum += suggest(['article', 'site12', 'missing'][index % 3], {
        tabs: [],
        bookmarks: bookmarkStore.suggestions?.() ?? bookmarkStore.bookmarks(),
        history: sources.history,
      }).length;
    }),
    measure('bookmark menu, 5000 bookmarks, 250 folders', 200, () => {
      checksum += bookmarksMenuTemplate(bookmarkFolders, bookmarkList, { open() {}, showAll() {} }).length;
    }),
    measure('request rules, last of 100 matches', 5000, () => {
      checksum += Number(matchRequestRule(rules, 'https://api99.example/v1/users').id);
    }),
    measure('tab ordering, 500 tabs, 250 opened pins', 2000, () => {
      checksum += tabListOrder(tabs, opened).length;
    }),
    measure('cookie classification, repeated page and 16 hosts', 20000, (index) => {
      const details = cookieRequests[index % cookieRequests.length];
      cookieListeners.onBeforeSendHeaders(details, (result) => {
        checksum += Number(result.requestHeaders !== undefined);
      });
      cookieListeners.onCompleted(details);
    }),
  ];
  store.close();
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}

const omnibox = values.omnibox.split(',').filter(Boolean).map(Number).flatMap(measureOmnibox);
const record = { node: process.version, visits: visits.length, checksum, results, omnibox };
if (values.out) fs.writeFileSync(values.out, `${JSON.stringify(record, null, 2)}\n`);
console.table(results);
if (omnibox.length) console.table(omnibox);
