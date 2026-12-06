import assert from 'node:assert/strict';
import { test } from 'node:test';
import apis from '../../../dist/main/extensions/browser-apis.js';
import speech from '../../../dist/main/extensions/extension-speech.js';

const { closedSessions, topSites, readingListChanges, removalPlan } = apis;

test('recently closed tabs come newest first and hide urls without the tabs permission', () => {
  const tabs = [1, 2, 3].map((n) => ({
    id: `t${n}`,
    url: `https://${n}.example/`,
    title: `Tab ${n}`,
    faviconUrl: null,
    closedAt: n * 1000,
    history: null,
  }));
  const sessions = closedSessions(tabs, true, 2);
  assert.deepEqual(
    sessions.map(({ lastModified, tab }) => [lastModified, tab.sessionId, tab.url]),
    [
      [3, 't3', 'https://3.example/'],
      [2, 't2', 'https://2.example/'],
    ],
  );
  assert.equal('url' in closedSessions(tabs, false)[0].tab, false);
  assert.equal(closedSessions(tabs, true, 999).length, 3);
});

test('top sites rank web pages by visits, then by the latest visit', () => {
  const visit = (url, title, visitedAt) => ({ id: String(visitedAt), url, title, visitedAt });
  assert.deepEqual(
    topSites([
      visit('https://a.example/', 'A old', 1),
      visit('https://b.example/', 'B', 2),
      visit('https://a.example/', 'A new', 3),
      visit('yalqen://settings/', 'Settings', 4),
      visit('https://c.example/', 'C', 5),
    ]),
    [
      { url: 'https://a.example/', title: 'A new' },
      { url: 'https://c.example/', title: 'C' },
      { url: 'https://b.example/', title: 'B' },
    ],
  );
});

test('reading list changes become added, updated and removed events', () => {
  const entry = (url, read, title = url) => ({ id: url, url, title, read, addedAt: 5 });
  const changes = readingListChanges(
    [entry('https://a/', false), entry('https://b/', false)],
    [entry('https://a/', true), entry('https://c/', false)],
  );
  assert.deepEqual(
    changes.map(([name, [item]]) => [name, item.url, item.hasBeenRead]),
    [
      ['readingList.onEntryUpdated', 'https://a/', true],
      ['readingList.onEntryAdded', 'https://c/', false],
      ['readingList.onEntryRemoved', 'https://b/', false],
    ],
  );
});

test('browsing data removal never widens a ranged or per-site request to everything', () => {
  assert.deepEqual(removalPlan({ since: 100 }, { history: true, downloads: true, cache: true }), {
    since: 100,
    history: true,
    downloads: true,
    cache: true,
    storages: [],
    origins: null,
  });
  assert.deepEqual(removalPlan({ origins: ['https://a.example/path'] }, { cookies: true, indexedDB: true }), {
    since: 0,
    history: false,
    downloads: false,
    cache: false,
    storages: ['cookies', 'indexdb'],
    origins: ['https://a.example'],
  });
  assert.throws(() => removalPlan({ since: 100 }, { cookies: true }), /only for all time/);
  assert.throws(() => removalPlan({ origins: ['https://a.example'] }, { history: true }), /for given origins/);
  assert.throws(() => removalPlan({ excludeOrigins: ['https://a.example'] }, { cookies: true }), /excludeOrigins/);
  assert.throws(() => removalPlan({}, { passwords: true }), /cannot remove passwords/);
  assert.deepEqual(removalPlan({ since: 9 }, { appcache: true, serverBoundCertificates: true }).storages, []);
  assert.throws(() => removalPlan({ origins: ['file:///etc'] }, { cookies: true }), /Invalid origin/);
});

test('speech options are clamped to what the Web Speech API accepts', () => {
  assert.deepEqual(speech.speechOptions({ rate: 50, pitch: -1, volume: 0.5, enqueue: true, voiceName: 'Ava' }), {
    enqueue: true,
    voiceName: 'Ava',
    lang: null,
    rate: 10,
    pitch: 0,
    volume: 0.5,
  });
});
