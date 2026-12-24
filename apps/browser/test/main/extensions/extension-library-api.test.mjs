import assert from 'node:assert/strict';
import { test } from 'node:test';
import libraryApi from '../../../dist/main/extensions/extension-library-api.js';

const ENTRY = { id: 'x', url: 'https://x.test/f', savePath: '/tmp/f', state: 'progressing', startedAt: 1 };

function setup({ permissions = { a: ['downloads', 'history'], b: ['downloads', 'history'] } } = {}) {
  const sent = [];
  const stores = {
    history: { onChange: null, pageAt: (url) => ({ id: '1', url, title: '', visitedAt: 1, visits: 1 }) },
    bookmarks: { onChange: null, folders: () => [], bookmarks: () => [] },
    downloads: { list: () => [] },
    downloadManager: { onChange: null, actions: () => ({}), changed() {} },
    bookmarksChanged() {},
  };
  const has = (id, permission) => (permissions[id] ?? []).includes(permission);
  const api = new libraryApi.ExtensionLibraryApi(
    {
      has,
      holders: (permission) => Object.keys(permissions).filter((id) => has(id, permission)),
      of: (id) => ({ permissions: permissions[id] ?? [], hosts: [] }),
      check: (id, permission) => {
        if (!has(id, permission)) throw new Error(`Missing ${permission} permission`);
      },
    },
    {
      deliver: (id, name, args) => sent.push(['deliver', id, name, ...args]),
      sendTo: (id, name, args) => sent.push(['sendTo', id, name, ...args]),
    },
  );
  const suggest = (id, filename) => api.call(id, 'downloads', 'suggest', [sent.at(-1).at(-1), { filename }]);
  return { api, sent, stores, suggest };
}

test('the first name an extension gives a download wins', async () => {
  const { api, sent, stores, suggest } = setup();
  assert.equal(api.chooseDownloadName(ENTRY), null);
  api.attach(stores);
  assert.equal(api.chooseDownloadName(ENTRY), null);
  for (const id of ['a', 'b']) api.call(id, 'downloads', 'listen', []);
  const name = api.chooseDownloadName(ENTRY);
  assert.deepEqual(
    sent.map(([, id, event]) => `${id} ${event}`),
    ['a downloads.onDeterminingFilename', 'b downloads.onDeterminingFilename'],
  );
  suggest('b', 'folder/second.txt');
  suggest('a', 'late.txt');
  assert.equal(await name, 'second.txt');
});

test('a download keeps its name when every listener declines or goes away', async () => {
  const { api, stores, suggest } = setup();
  api.attach(stores);
  for (const id of ['a', 'b']) api.call(id, 'downloads', 'listen', []);
  const name = api.chooseDownloadName(ENTRY);
  suggest('a', undefined);
  suggest('a', 'twice.txt');
  api.forget('b');
  assert.equal(await name, null);
  const next = api.chooseDownloadName(ENTRY);
  suggest('a', '../escape.txt');
  assert.equal(await next, null);
});

test('history events wake only the extensions that listen for them', async () => {
  const { api, sent, stores } = setup();
  api.attach(stores);
  api.call('a', 'history', 'listen', []);
  stores.history.onChange({ visited: ['https://x.test/'] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    sent.map(([way, id]) => `${way} ${id}`),
    ['deliver a', 'sendTo b'],
  );
});

test('the library needs its permission and a known name', () => {
  const { api, stores } = setup({ permissions: { a: ['history'] } });
  assert.throws(() => api.call('a', 'history', 'search', []), /Unsupported history method/);
  api.attach(stores);
  assert.throws(() => api.call('a', 'bookmarks', 'getTree', []), /Missing bookmarks permission/);
  assert.throws(() => api.call('a', 'passwords', 'get', []), /Unknown extension API/);
  assert.throws(() => api.call('a', 'history', 5, []), /Unsupported history method/);
});
