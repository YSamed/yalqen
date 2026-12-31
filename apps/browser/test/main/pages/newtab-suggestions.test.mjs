import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { indexHistory } from '../../helpers/history-index.mjs';
import changeFeed from '../../../dist/main/library/change-feed.js';
import downloadsPage from '../../../dist/main/pages/downloads-page.js';
import internalPages from '../../../dist/main/pages/internal-pages.js';
import suggestionModule from '../../../dist/main/address-bar/suggestions.js';
import i18n from '../../../dist/shared/i18n.js';
import { tempFolder } from '../../helpers/temp-folder.mjs';

i18n.setLocale('tr');

const { loadInternalPages, serveInternalPages } = internalPages;
const { suggest } = suggestionModule;
const page = (name) => path.resolve('src/renderer/public', name);

function serve(sources, settings = path.resolve('src/renderer/settings.html')) {
  let handle;
  const session = {
    protocol: {
      handle(_scheme, callback) {
        handle = callback;
      },
    },
  };
  const pages = loadInternalPages({
    newTab: page('newtab.html'),
    newTabScript: page('newtab-suggestions.js'),
    history: page('history.html'),
    downloads: page('downloads.html'),
    bookmarks: page('bookmarks.html'),
    settings,
  });
  serveInternalPages(session, pages, {
    history: { list: () => [], count: () => 0 },
    phone: () => null,
    downloads: { list: () => [], changes: new changeFeed.ChangeFeed() },
    bookmarks: () => ({ folders: [], bookmarks: [] }),
    showRepoPrompt: () => false,
    suggestions: () => [],
    ...sources,
  });
  return handle;
}

test('the new tab serves matching local suggestions and its script', async () => {
  const handle = serve({
    suggestions: (query) =>
      suggest(query, {
        tabs: [],
        bookmarks: [{ title: 'GitHub', url: 'https://github.com/' }],
        history: indexHistory([{ title: 'GitLab', url: 'https://gitlab.com/', visitedAt: 1 }]),
      }),
  });

  const response = await handle(new Request('yalqen://newtab/suggestions?q=git'));
  const { suggestions, inline } = await response.json();
  assert.deepEqual(
    suggestions.map(({ kind, url }) => [kind, url]),
    [
      ['bookmark', 'https://github.com/'],
      ['history', 'https://gitlab.com/'],
    ],
  );
  assert.deepEqual(inline, { text: 'github.com', url: 'https://github.com/' });
  assert.equal(response.headers.get('cache-control'), 'no-store');

  const script = await handle(new Request('yalqen://newtab/suggestions.js'));
  assert.match(script.headers.get('content-type'), /^application\/javascript/);
  assert.match(await script.text(), /fetch\(/);

  const mark = await handle(new Request('yalqen://newtab/mark.png'));
  assert.equal(mark.headers.get('content-type'), 'image/png');
  assert.ok((await mark.arrayBuffer()).byteLength > 0);
});

test('the new tab waits for suggestions that need exchange rates', async () => {
  const answer = { kind: 'answer', title: '1 USD = 40,00 TRY', url: '40,00' };
  const response = await serve({ suggestions: async () => [answer] })(
    new Request('yalqen://newtab/suggestions?q=dolar%20tl'),
  );
  assert.deepEqual((await response.json()).suggestions, [answer]);
});

test('the repo prompt is only rendered when it is due', async () => {
  const body = async (sources) => (await serve(sources)(new Request('yalqen://newtab/'))).text();
  assert.doesNotMatch(await body({}), /class="repo-prompt"/);
  assert.match(await body({ showRepoPrompt: () => true }), /yalqen:\/\/newtab\/repo\?action=star/);
  assert.doesNotMatch(await body({ showRepoPrompt: () => true }), /welcome|tips|announcement|feedback/);
});

test('the new tab shows the year around the logo in the first week of January only', async () => {
  const body = async (...date) => {
    const response = await serve({ now: () => new Date(...date) })(new Request('yalqen://newtab/'));
    return response.text();
  };
  for (const day of [1, 7]) {
    const html = await body(2027, 0, day, 23, 59);
    assert.match(html, /aria-label="2027">2<\/span>\s*<span class="year" aria-hidden="true">27</);
    assert.match(html, /class="greeting">Mutlu yıllar</);
  }
  assert.match(await body(2028, 0, 1), /aria-label="2028">2</);
  for (const date of [
    [2026, 11, 31, 23, 59],
    [2027, 0, 8],
    [2027, 1, 1],
  ]) {
    assert.doesNotMatch(await body(...date), /class="year|class="greeting|NEW_YEAR_SLOT/);
  }
});

test('the downloads page updates itself when the list changes', async () => {
  const changes = new changeFeed.ChangeFeed();
  let entries = [];
  const handle = serve({ downloads: { list: () => entries, changes } });

  const html = await (await handle(new Request('yalqen://downloads/'))).text();
  assert.match(html, /<div id="downloads" data-version="0">/);
  assert.match(html, /yalqen:\/\/downloads\/downloads\.js/);
  const script = await handle(new Request('yalqen://downloads/downloads.js'));
  assert.match(await script.text(), /downloads\/changes/);

  const waiting = handle(new Request('yalqen://downloads/changes?since=0'));
  entries = [
    {
      id: 'a',
      url: 'https://a.com/f',
      filename: 'f.zip',
      savePath: '/tmp/f.zip',
      state: 'completed',
      receivedBytes: 1,
      totalBytes: 1,
      startedAt: 1,
    },
  ];
  changes.notify();
  const update = await (await waiting).json();
  assert.equal(update.version, 1);
  assert.equal(update.html, downloadsPage.renderDownloads(entries));
});

test('only completed downloads are draggable rows', () => {
  const entry = {
    id: 'a b',
    url: 'https://a.com/f',
    filename: 'f.zip',
    savePath: '/tmp/f.zip',
    receivedBytes: 1,
    totalBytes: 1,
    startedAt: 1,
  };
  const done = downloadsPage.renderDownloads([{ ...entry, state: 'completed' }]);
  assert.match(done, /<li class="completed" draggable="true" data-drag="yalqen:\/\/downloads\/drag\?id=a%20b">/);
  const active = downloadsPage.renderDownloads([{ ...entry, state: 'progressing' }]);
  assert.doesNotMatch(active, /draggable/);
});

test('unchanged download polls omit HTML and do not read the list', async () => {
  let reads = 0;
  const handle = serve({
    downloads: {
      list: () => {
        reads++;
        return [];
      },
      changes: { version: 3, next: async () => 3 },
    },
  });
  const response = await handle(new Request('yalqen://downloads/changes?since=3'));
  assert.deepEqual(await response.json(), { version: 3 });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(reads, 0);
});

test('cancelled download polls stop waiting and return no redundant HTML', async () => {
  const controller = new AbortController();
  const handle = serve({});
  const waiting = handle(new Request('yalqen://downloads/changes?since=0', { signal: controller.signal }));
  controller.abort();
  assert.deepEqual(await (await waiting).json(), { version: 0 });
});

test('page titles with replacement patterns are inserted literally', async () => {
  const title = "Fiyat $& indirim $` $' $$";
  const handle = serve({
    history: { list: () => [{ id: 'v', url: 'https://example.com/', title, visitedAt: Date.now() }], count: () => 1 },
    bookmarks: () => ({
      folders: [],
      bookmarks: [{ id: 'b', url: 'https://example.com/', title, folderId: null, createdAt: 1 }],
    }),
  });
  for (const url of ['yalqen://history/', 'yalqen://bookmarks/']) {
    const html = await (await handle(new Request(url))).text();
    assert.ok(html.includes('Fiyat $&#38; indirim $` $&#39; $$'), url);
    assert.doesNotMatch(html, /__YALQEN_\w+_SLOT__/, url);
    assert.equal(html.match(/<!doctype html>/gi)?.length, 1, url);
  }
});

test('the bookmarks page loads its folder picker script from its own origin', async () => {
  const handle = serve({});
  const page = await handle(new Request('yalqen://bookmarks/'));
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(await page.text(), /<script src="yalqen:\/\/bookmarks\/bookmarks\.js" defer><\/script>/);
  const script = await handle(new Request('yalqen://bookmarks/bookmarks.js'));
  assert.match(script.headers.get('content-type'), /^application\/javascript/);
  assert.match(await script.text(), /folder-options/);
  assert.equal((await handle(new Request('yalqen://bookmarks/missing'))).status, 404);
  const history = await handle(new Request('yalqen://history/'));
  assert.doesNotMatch(history.headers.get('content-security-policy'), /script-src/);
});

test('the settings page and only its own assets are served under yalqen://settings', async () => {
  const dir = tempFolder('settings');
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'settings.html'), '<title>Ayarlar</title>');
  fs.writeFileSync(path.join(dir, 'assets', 'settings.js'), 'export {};');
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret');
  const handle = serve({}, path.join(dir, 'settings.html'));

  for (const url of ['yalqen://settings/', 'yalqen://settings/privacy']) {
    const response = await handle(new Request(url));
    assert.equal(await response.text(), '<title>Ayarlar</title>');
    assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  }
  const script = await handle(new Request('yalqen://settings/assets/settings.js'));
  assert.match(script.headers.get('content-type'), /^text\/javascript/);
  for (const url of ['yalqen://settings/assets/..%2Fsecret.txt', 'yalqen://settings/assets/missing.js']) {
    assert.equal((await handle(new Request(url))).status, 404);
  }
});

test('the tab archive reuses the history page under its own title', async () => {
  const handle = serve({
    archived: () => [
      { id: 'a', url: 'https://example.com/', title: 'Örnek', faviconUrl: null, history: null, closedAt: 1 },
    ],
  });

  const archive = await (await handle(new Request('yalqen://archive/'))).text();
  const history = await (await handle(new Request('yalqen://history/'))).text();
  const title = (html) => html.match(/<title>(.*)<\/title>/)[1];
  assert.equal(title(archive), i18n.t('archivePage.title'));
  assert.equal(title(history), i18n.t('historyPage.title'));
  assert.match(archive, new RegExp(`<h1>${i18n.t('archivePage.title')}</h1>`));
  assert.match(archive, /<time class="wide">/);
  assert.match(archive, /yalqen:\/\/archive\/restore\?id=a/);
  assert.doesNotMatch(archive, /__YALQEN_|\{\{/);
});
