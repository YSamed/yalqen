import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import historyModule from '../../../dist/main/library/history.js';
import jsonFile from '../../../dist/main/storage/json-file.js';
import historyPage from '../../../dist/main/pages/history-page.js';

const { HistoryStore, MAX_INDEXED_PAGES, MAX_TITLE_CHANGES, isSameVisit } = historyModule;
const { renderHistory, serveHistory } = historyPage;
const DAY = 24 * 60 * 60 * 1000;

/** Runs a test in a new folder. open() gives a store on it and closes the one before, as a restart does. */
function withHistory(run) {
  return () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-history-'));
    let store;
    const open = (months) => {
      store?.close();
      return (store = new HistoryStore(directory, months));
    };
    const file = (name) => path.join(directory, name);
    try {
      return run({ directory, open, file });
    } finally {
      store?.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  };
}

const urls = (entries) => entries.map(({ url }) => url);
const writeOld = (file, entries) =>
  fs.writeFileSync(file('history.json'), JSON.stringify(entries.map((entry, index) => ({ id: `${index}`, ...entry }))));

test(
  'visits survive restart, can be searched, removed, and cleared',
  withHistory(({ open, file }) => {
    const store = open();
    assert.equal(store.visit('yalqen://newtab/', 'Yeni sekme'), null);
    assert.equal(store.visit('javascript:alert(1)', 'Unsafe'), null);
    const first = store.visit('https://example.com/one', 'İlk sayfa');
    const second = store.visit('https://example.com/two', 'İkinci sayfa');
    assert.ok(first && second);
    store.setTitle(second, 'Güncel başlık');
    store.setFavicon(second, 'http://example.com/insecure.ico');
    store.setFavicon(second, 'https://example.com/favicon.ico');

    const restored = open();
    assert.deepEqual(
      restored.list().map(({ id, faviconUrl }) => [id, faviconUrl]),
      [
        [second, 'https://example.com/favicon.ico'],
        [first, null],
      ],
    );
    assert.equal(restored.list('GUNCEL').length, 1);
    assert.equal(restored.list('example.com').length, 2);
    assert.equal(restored.count('example.com'), 2);
    assert.equal(restored.count('yok'), 0);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file('history.db')).mode & 0o777, 0o600);
    restored.remove(first);
    const again = open();
    assert.deepEqual(
      again.list().map(({ id }) => id),
      [second],
    );
    again.clear();
    assert.deepEqual(open().list(), []);
  }),
);

test('history page escapes page titles, URLs, and search terms', () => {
  const html = renderHistory(
    [
      {
        id: 'item',
        url: 'https://example.com/?q="bad"',
        title: '<script>alert(1)</script>',
        visitedAt: Date.now(),
      },
    ],
    '" autofocus onfocus="alert(1)',
  );
  assert.ok(html.includes('&#60;script&#62;alert(1)&#60;/script&#62;'));
  assert.ok(html.includes('q=&#34;bad&#34;'));
  assert.ok(html.includes('value="&#34; autofocus onfocus=&#34;alert(1)"'));
  assert.ok(!html.includes('<script>'));
});

test('history page lists the tabs of a linked phone, but not in search results', () => {
  const phone = { name: '<b>iPhone', tabs: [{ url: 'https://tab.example/?a="b"', title: '<i>Tab' }] };
  const html = renderHistory([], '', phone);
  assert.ok(html.includes('href="https://tab.example/?a=&#34;b&#34;"'));
  assert.ok(html.includes('&#60;i&#62;Tab') && html.includes('&#60;b&#62;iPhone'));
  assert.ok(!renderHistory([], 'x', phone).includes('tab.example'));
});

test('history page starts a day heading at each local day change', () => {
  const at = (day, hour) => new Date(2026, 0, day, hour, 30).getTime();
  const html = renderHistory(
    [
      { id: 'a', url: 'https://a.example/', title: 'A', visitedAt: at(12, 23) },
      { id: 'b', url: 'https://b.example/', title: 'B', visitedAt: at(12, 0) },
      { id: 'c', url: 'https://c.example/', title: 'C', visitedAt: at(11, 23) },
      { id: 'd', url: 'https://d.example/', title: 'D', visitedAt: at(12, 9) },
      { id: 'e', url: 'https://e.example/', title: 'E', visitedAt: at(10, 1) },
    ],
    '',
  );
  const sequence = [...html.matchAll(/<h2>([^<]+)<\/h2>|<strong>([^<]+)<\/strong>/g)].map(
    ([, day, title]) => day ?? title,
  );
  assert.deepEqual(sequence, [
    'January 12, 2026',
    'A',
    'B',
    'January 11, 2026',
    'C',
    'January 12, 2026',
    'D',
    'January 10, 2026',
    'E',
  ]);
  assert.match(html, /aria-label="Remove from history: A"/);
});

test(
  'the history page gives long histories in parts',
  withHistory(({ open }) => {
    const store = open();
    store.importVisits(
      Array.from({ length: 1001 }, (_, index) => ({
        url: `https://a.example/${index}`,
        title: 'A',
        visitedAt: index + 1,
      })),
    );
    const page = async (query) => {
      const url = new URL(`yalqen://history/${query}`);
      return serveHistory(url, '__YALQEN_HISTORY_SLOT__', store, null).text();
    };
    const rows = (html) => html.match(/class="visit"/g).length;
    return Promise.all([page(''), page('?page=2&q=a.example'), page('?page=99'), page('?page=x')]).then(
      ([first, second, last, invalid]) => {
        assert.equal(rows(first), 500);
        assert.ok(first.includes('page=2') && !first.includes('page=0'));
        assert.equal(rows(second), 500);
        assert.ok(second.includes('?q=a.example&#38;page=3') && second.includes('?q=a.example&#38;page=1'));
        assert.equal(rows(last), 1);
        assert.equal(rows(invalid), 500);
      },
    );
  }),
);

test(
  'the suggestion index follows every change to the visits',
  withHistory(({ open }) => {
    const store = open();
    const pages = () => [...store.index().pages].map(({ url, title, visits }) => [url, title, visits]);
    const first = store.visit('https://example.com/', 'Örnek');
    assert.deepEqual(pages(), [['https://example.com/', 'Örnek', 1]]);
    store.visit('https://example.com/', 'Örnek');
    assert.deepEqual(pages(), [['https://example.com/', 'Örnek', 2]]);
    store.setTitle(first, 'Başka');
    store.setFavicon(first, 'https://example.com/favicon.ico');
    assert.equal(store.index().favicons.get('example.com'), 'https://example.com/favicon.ico');
    assert.equal(store.index().favicons.get('other.example'), undefined);
    store.remove(first);
    assert.deepEqual(pages(), [['https://example.com/', 'Başka', 1]]);
    assert.equal(store.importVisits([{ url: 'https://b.example/', title: 'B', visitedAt: 5 }]), 1);
    assert.equal(pages().length, 2);
    store.clear();
    assert.deepEqual(pages(), []);
  }),
);

test(
  'the suggestion index holds the newest pages only, and a search finds the others',
  withHistory(({ open }) => {
    const store = open();
    store.importVisits(
      Array.from({ length: MAX_INDEXED_PAGES + 1 }, (_, index) => ({
        url: `https://example.com/${index}`,
        title: `Sayfa ${index}`,
        visitedAt: index + 1,
      })),
    );
    const pages = [...store.index().pages];
    assert.equal(pages.length, MAX_INDEXED_PAGES);
    assert.equal(pages.at(-1).url, 'https://example.com/1');
    assert.equal(store.count(), MAX_INDEXED_PAGES + 1);
    assert.deepEqual(urls(store.list('', 1, MAX_INDEXED_PAGES)), ['https://example.com/0']);
  }),
);

test(
  'a page that keeps retitling itself only records its first titles',
  withHistory(({ open }) => {
    const store = open();
    const id = store.visit('https://mail.example/', 'https://mail.example/');
    for (let count = 1; count <= MAX_TITLE_CHANGES + 3; count++) store.setTitle(id, `(${count}) Gelen kutusu`);
    const restored = open();
    assert.equal(restored.list()[0].title, `(${MAX_TITLE_CHANGES}) Gelen kutusu`);
    const next = restored.visit('https://mail.example/', 'https://mail.example/');
    restored.setTitle(next, '(9) Gelen kutusu');
    assert.equal(restored.list()[0].title, '(9) Gelen kutusu');
  }),
);

test('in-page moves to another fragment stay in the same visit', () => {
  assert.equal(isSameVisit('https://a.com/doc', 'https://a.com/doc#part'), true);
  assert.equal(isSameVisit('https://a.com/doc#one', 'https://a.com/doc#two'), true);
  assert.equal(isSameVisit('https://a.com/doc', 'https://a.com/doc'), true);
  assert.equal(isSameVisit('https://a.com/doc', 'https://a.com/other'), false);
  assert.equal(isSameVisit('https://a.com/doc?page=1', 'https://a.com/doc?page=2'), false);
});

test(
  'searches follow renamed, deleted, and time-cleared visits',
  withHistory(({ open, file }) => {
    writeOld(file, [
      { title: 'İstanbul', url: 'https://new.example/', visitedAt: 200 },
      { title: 'Isparta', url: 'https://old.example/', visitedAt: 100 },
    ]);
    const store = open();
    const [newest, oldest] = store.list().map(({ id }) => id);
    assert.deepEqual(urls(store.list('İSTANBUL')), ['https://new.example/']);
    assert.deepEqual(urls(store.list('ISPARTA')), ['https://old.example/']);
    store.setTitle(newest, 'İzmir');
    assert.equal(store.list('istanbul').length, 0);
    assert.deepEqual(urls(store.list('İZMİR')), ['https://new.example/']);
    store.clearSince(150);
    assert.equal(store.list('izmir').length, 0);
    store.remove(oldest);
    assert.equal(store.list('ısparta').length, 0);
  }),
);

test(
  'imported visits keep their times, skip known ones and stay newest first',
  withHistory(({ open, file }) => {
    writeOld(file, [
      { title: 'Yalqen', url: 'https://both.example/', visitedAt: 300 },
      { title: 'Eski başlık', url: 'https://stale.example/', visitedAt: 100 },
    ]);
    const store = open();
    const visits = [
      { url: 'https://both.example/', title: 'Chrome', visitedAt: 200 },
      { url: 'https://stale.example/', title: '', visitedAt: 400 },
      { url: 'https://new.example/', title: 'Yeni', visitedAt: 250 },
      { url: 'https://new.example/', title: 'Yeni', visitedAt: 250 },
      { url: 'https://untitled.example/', title: '', visitedAt: 50 },
      { url: 'ftp://files.example/', title: 'FTP', visitedAt: 500 },
      { url: 'https://nan.example/', title: 'NaN', visitedAt: Number.NaN },
    ];
    assert.equal(store.importVisits(visits), 3);
    assert.deepEqual(
      store.list().map(({ url, title, visitedAt }) => [url, title, visitedAt]),
      [
        ['https://stale.example/', 'Eski başlık', 400],
        ['https://both.example/', 'Yalqen', 300],
        ['https://new.example/', 'Yeni', 250],
        ['https://stale.example/', 'Eski başlık', 100],
        ['https://untitled.example/', 'https://untitled.example/', 50],
      ],
    );
    assert.equal(store.importVisits(visits), 0);
    assert.equal(open().count(), 5);
  }),
);

test(
  'a site is removed by host, with subdomains only when asked',
  withHistory(({ open }) => {
    const store = open();
    for (const url of [
      'https://mail.google.com/a',
      'https://www.google.com/b',
      'https://google.com/c',
      'https://notgoogle.com/d',
    ])
      store.visit(url, url);
    assert.equal(store.removeSite('www.google.com'), 1);
    assert.equal(store.removeSite('www.google.com'), 0);
    assert.equal(store.removeSite('google.com', true), 2);
    assert.deepEqual(urls(open().list()), ['https://notgoogle.com/d']);
  }),
);

test(
  'callers get only the pages and visits they ask for',
  withHistory(({ open }) => {
    const store = open();
    for (const [url, title, visitedAt] of [
      ['https://a.example/', 'A old', 1],
      ['https://b.example/', 'B', 2],
      ['https://a.example/', 'A new', 3],
      ['https://c.example/x', 'C', 5],
    ])
      store.importVisits([{ url, title, visitedAt }]);
    store.setFavicon(store.list()[0].id, 'https://c.example/icon.png');
    assert.deepEqual(
      store.topPages(2).map((page) => ({ ...page })),
      [
        { url: 'https://a.example/', title: 'A new' },
        { url: 'https://c.example/x', title: 'C' },
      ],
    );
    assert.deepEqual(urls(store.recentPages(2)), ['https://c.example/x', 'https://a.example/']);
    assert.deepEqual(
      store.between(1, 3, 10).map(({ visitedAt }) => visitedAt),
      [3, 2],
    );
    assert.deepEqual(urls(store.between(0, 5, 1)), ['https://c.example/x']);
    assert.deepEqual(store.origins(), ['https://c.example', 'https://a.example', 'https://b.example']);
    assert.deepEqual(
      store.visitsTo('https://a.example/').map(({ visitedAt }) => visitedAt),
      [3, 1],
    );
    assert.equal(store.pageAt('https://a.example/').visits, 2);
    assert.equal(store.pageAt('https://none.example/'), undefined);
    assert.deepEqual(store.siteIcons(['c.example', 'a.example']), { 'c.example': 'https://c.example/icon.png' });
  }),
);

test(
  'the old file moves in once, whole, and only its backup stays',
  withHistory(({ open, file }) => {
    const old = [
      { url: 'https://a.example/', title: 'Yeni', visitedAt: 300, faviconUrl: 'https://a.example/icon.png' },
      { url: 'https://b.example/', title: 'B', visitedAt: 200 },
      { url: 'https://a.example/', title: 'Eski', visitedAt: 100 },
    ];
    writeOld(file, [...old, { url: 'javascript:alert(1)', title: 'Bad', visitedAt: 1 }, { url: 7 }, null]);
    const moved = (store) => store.list().map(({ url, title, visitedAt }) => [url, title, visitedAt]);
    const expected = [
      ['https://a.example/', 'Yeni', 300],
      ['https://b.example/', 'B', 200],
      ['https://a.example/', 'Yeni', 100],
    ];
    const store = open();
    assert.deepEqual(moved(store), expected);
    assert.equal(store.pageAt('https://a.example/').faviconUrl, 'https://a.example/icon.png');
    assert.ok(!fs.existsSync(file('history.json')) && fs.existsSync(file('history.json.bak')));
    assert.deepEqual(moved(open()), expected);

    // A stop between the commit and the delete, or a run of an older version, leaves the file behind.
    writeOld(file, [{ url: 'https://late.example/', title: 'Geç', visitedAt: 400 }, ...old]);
    assert.deepEqual(moved(open()), [['https://late.example/', 'Geç', 400], ...expected]);

    const past = new Date(Date.now() - 31 * DAY);
    fs.utimesSync(file('history.json.bak'), past, past);
    open();
    assert.ok(!fs.existsSync(file('history.json.bak')));
  }),
);

test(
  'a move that fails keeps the old file for the next start',
  withHistory(({ open, file }) => {
    open();
    writeOld(file, [
      { url: 'https://a.example/', title: 'A', visitedAt: 2 },
      { url: 'https://b.example/', title: 'B', visitedAt: 1 },
    ]);
    const db = new DatabaseSync(file('history.db'));
    db.exec("CREATE TRIGGER full BEFORE INSERT ON pages WHEN new.title = 'A' BEGIN SELECT raise(ABORT, 'full'); END");
    assert.equal(open().count(), 0);
    assert.ok(fs.existsSync(file('history.json')));
    db.exec('DROP TRIGGER full');
    db.close();
    assert.equal(open().count(), 2);
  }),
);

test(
  'a deleted site leaves nothing on the disk',
  withHistory(({ directory, open, file }) => {
    writeOld(file, [
      { url: 'https://secret.example/private', title: 'Gizlisayfa', visitedAt: Date.now() },
      { url: 'https://kept.example/', title: 'Kept', visitedAt: Date.now() - 1 },
    ]);
    fs.writeFileSync(file('history.db.corrupt'), 'secret.example');
    const store = open();
    store.visit('https://secret.example/other', 'Gizlisayfa');
    store.list('gizlisayfa');
    assert.equal(store.removeSite('secret.example'), 2);
    const found = () =>
      fs
        .readdirSync(directory)
        .filter((name) => /secret\.example|gizlisayfa/i.test(fs.readFileSync(file(name), 'latin1')));
    assert.deepEqual(found(), []);
    store.visit('https://secret.example/again', 'Gizlisayfa');
    store.clear();
    assert.deepEqual(found(), []);
  }),
);

test(
  'a damaged or unknown database is set aside, reported, and replaced',
  withHistory(({ open, file }) => {
    jsonFile.takeDamagedFiles();
    const store = open();
    store.visit('https://a.example/', 'A');
    store.close();
    fs.writeFileSync(file('history.db'), 'not a database'.repeat(500));
    const replaced = open();
    assert.deepEqual(jsonFile.takeDamagedFiles(), { restored: [], lost: ['history.db'] });
    assert.ok(fs.existsSync(file('history.db.corrupt')));
    assert.ok(replaced.visit('https://b.example/', 'B'));
    replaced.close();

    const db = new DatabaseSync(file('history.db'));
    db.exec('PRAGMA user_version = 99');
    db.close();
    assert.equal(open().count(), 0);
    assert.deepEqual(jsonFile.takeDamagedFiles().lost, ['history.db']);
  }),
);

test(
  'damage found while browsing does not stop the history',
  withHistory(({ open, file }) => {
    const first = open();
    first.importVisits(
      Array.from({ length: 2000 }, (_, index) => ({
        url: `https://a.example/${index}`,
        title: 'A',
        visitedAt: index + 1,
      })),
    );
    first.close();
    const size = fs.statSync(file('history.db')).size;
    const handle = fs.openSync(file('history.db'), 'r+');
    fs.writeSync(handle, Buffer.alloc(size - 8192, 0xff), 0, size - 8192, 8192);
    fs.closeSync(handle);
    jsonFile.takeDamagedFiles();
    const store = open();
    store.visit('https://b.example/', 'B');
    assert.ok(store.visit('https://c.example/', 'C'));
    assert.equal(store.list()[0].url, 'https://c.example/');
    assert.deepEqual(jsonFile.takeDamagedFiles().lost, ['history.db']);
    assert.deepEqual(urls(open().list())[0], 'https://c.example/');
  }),
);

test(
  'browsing goes on when the database cannot be opened',
  withHistory(({ open, file }) => {
    fs.mkdirSync(file('history.db'));
    writeOld(file, [{ url: 'https://old.example/', title: 'Old', visitedAt: 1 }]);
    const store = open();
    assert.ok(store.visit('https://a.example/', 'A'));
    assert.equal(store.count(), 2);
    assert.ok(fs.existsSync(file('history.json')));
    store.close();
    assert.equal(store.visit('https://b.example/', 'B'), null);
    assert.deepEqual(store.list(), []);
  }),
);

test(
  'visits older than the chosen time go, and stay when the user keeps them forever',
  withHistory(({ open }) => {
    const now = Date.now();
    const visits = [
      { url: 'https://old.example/', title: 'Old', visitedAt: now - 400 * DAY },
      { url: 'https://recent.example/', title: 'Recent', visitedAt: now - 300 * DAY },
    ];
    let months = 0;
    const store = open(() => months);
    assert.equal(store.importVisits(visits), 2);
    store.visit('https://today.example/', 'Today');
    assert.equal(store.count(), 3);
    months = 12;
    store.expire();
    assert.deepEqual(urls(store.list()), ['https://today.example/', 'https://recent.example/']);
    assert.equal(store.importVisits(visits), 0);
  }),
);

test(
  'removing visits leaves the address bar index the same as a fresh one',
  withHistory(({ open }) => {
    const store = open();
    const visit = (url, visitedAt) => store.importVisits([{ url, title: url, visitedAt }]);
    visit('https://a.example/', 1);
    visit('https://a.example/', 4);
    visit('https://b.example/', 2);
    visit('https://c.example/', 3);
    const indexed = () => [...store.index().pages].toSorted((a, b) => b.lastVisit - a.lastVisit);
    assert.equal(indexed().length, 3);
    store.remove(store.visitsTo('https://a.example/')[0].id);
    store.removeUrl('https://b.example/');
    const kept = indexed();
    assert.deepEqual(
      kept.map(({ url, visits, lastVisit }) => [url, visits, lastVisit]),
      [
        ['https://c.example/', 1, 3],
        ['https://a.example/', 1, 1],
      ],
    );
    assert.deepEqual(kept, [...open().index().pages]);
  }),
);

test(
  'a page is found by its newest visit in the range, also when it was visited again later',
  withHistory(({ open }) => {
    const store = open();
    for (const [name, visitedAt] of [
      ['a', 1],
      ['b', 2],
      ['a', 3],
      ['c', 5],
    ])
      store.importVisits([{ url: `https://${name}.example/`, title: name, visitedAt }]);
    const found = (...range) => store.pages(...range).map(({ url, visitedAt }) => [url[8], visitedAt]);
    assert.deepEqual(found('', 0, Infinity, 10), [
      ['c', 5],
      ['a', 3],
      ['b', 2],
    ]);
    assert.deepEqual(found('', 3, Infinity, 1), [['c', 5]]);
    assert.deepEqual(found('a.example', 0, Infinity, 10), [['a', 3]]);
    assert.deepEqual(found('', 0, 3, 10), [
      ['b', 2],
      ['a', 1],
    ]);
    assert.deepEqual(found('', 0, 5, 10), [
      ['a', 3],
      ['b', 2],
    ]);
    assert.deepEqual(
      store.list('a.example', 1, 1).map(({ visitedAt }) => visitedAt),
      [1],
    );
  }),
);
