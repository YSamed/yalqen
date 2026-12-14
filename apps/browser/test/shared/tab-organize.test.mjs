import assert from 'node:assert/strict';
import { test } from 'node:test';
import organize from '../../dist/shared/tab-organize.js';

const { organizeTabs, parseOpenedBy, searchQuery, titleWords, MAX_ORGANIZE_TABS } = organize;

const tab = (id, title, url, openedBy = null) => ({ id, title, url, openedBy });
const child = (id) => ({ id, kind: 'child' });
const groupOf = (groups, id) => groups.find((group) => group.tabIds.includes(id));

const trip = [
  tab('search', 'roma otel - Google Search', 'https://www.google.com/search?q=roma+otel'),
  tab('hotel', 'Hotel Artemide – Roma', 'https://www.booking.com/hotel/it/artemide', child('search')),
  tab('rooms', 'Roma Centro Rooms', 'https://www.airbnb.com/rooms/1', child('search')),
  tab('flight', 'İstanbul–Roma uçuş', 'https://www.skyscanner.com/routes/ist/rome'),
  tab('video', 'Svelte 5 runes - YouTube', 'https://www.youtube.com/watch?v=1'),
  tab('docs', 'Runes • Svelte docs', 'https://svelte.dev/docs/svelte/what-are-runes'),
  tab('pull', 'Split the chat reader · Pull Request #671 · YSamed/yalqen', 'https://github.com/YSamed/yalqen/pull/671'),
  tab('issues', 'Issues · YSamed/yalqen', 'https://github.com/YSamed/yalqen/issues'),
  tab('weather', 'Hava durumu', 'https://weather.example/today'),
];

test('opener chains, shared title words and one site each form a group', () => {
  const groups = organizeTabs({ tabs: trip });
  const roma = groupOf(groups, 'search');
  assert.deepEqual(roma.tabIds.toSorted(), ['flight', 'hotel', 'rooms', 'search']);
  assert.equal(roma.name, 'Roma otel');
  assert.equal(roma.reason, 'opener');
  assert.deepEqual(groupOf(groups, 'video').tabIds.toSorted(), ['docs', 'video']);
  assert.match(groupOf(groups, 'video').name, /^(Svelte|Runes)/);
  assert.deepEqual(groupOf(groups, 'pull').tabIds.toSorted(), ['issues', 'pull']);
  assert.equal(groupOf(groups, 'weather'), undefined);
});

test('children of an opener outside the candidates still group as siblings', () => {
  const groups = organizeTabs({
    tabs: [
      tab('a', 'Alpha', 'https://one.example/a', { id: 'pinned', kind: 'pinned' }),
      tab('b', 'Beta', 'https://two.example/b', { id: 'pinned', kind: 'pinned' }),
    ],
    openers: new Map([['pinned', { title: 'kedi maması - Google', url: 'https://google.com/search?q=kedi+maması' }]]),
  });
  assert.deepEqual(groups, [{ name: 'Kedi maması', reason: 'opener', tabIds: ['a', 'b'] }]);
});

test('a tab opened while another was active is not tied to it', () => {
  const groups = organizeTabs({
    tabs: [
      tab('a', 'Alpha', 'https://one.example/a'),
      tab('b', 'Beta', 'https://two.example/b', { id: 'a', kind: 'active' }),
    ],
  });
  assert.deepEqual(groups, []);
});

test('two searches on one engine are not a group by site alone', () => {
  const groups = organizeTabs({
    tabs: [
      tab('a', 'kedi - Google Search', 'https://www.google.com/search?q=kedi'),
      tab('b', 'react hooks - Google Search', 'https://www.google.com/search?q=react+hooks'),
    ],
  });
  assert.deepEqual(groups, []);
});

test('one weak link does not chain two topics into one group', () => {
  const groups = organizeTabs({
    tabs: [
      tab('r1', 'Roma otel', 'https://a.example/1'),
      tab('r2', 'Roma uçuş otel', 'https://b.example/2'),
      tab('r3', 'Roma otel fiyat', 'https://c.example/3'),
      tab('s1', 'Svelte runes', 'https://d.example/4'),
      tab('s2', 'Svelte runes store', 'https://e.example/5'),
      tab('s3', 'Svelte store', 'https://f.example/6'),
    ],
    together: (a, b) => ((a === 'r3' && b === 's1') || (a === 's1' && b === 'r3') ? 1 : 0),
  });
  assert.equal(groups.length, 2);
  assert.notEqual(groupOf(groups, 'r3'), groupOf(groups, 's1'));
});

test('tabs used together group even without a shared word', () => {
  const groups = organizeTabs({
    tabs: [
      tab('a', 'Kolezyum bileti', 'https://tickets.example/'),
      tab('b', 'Hotel Artemide', 'https://hotel.example/'),
    ],
    together: () => 1,
  });
  assert.deepEqual(groups, [{ name: null, reason: 'together', tabIds: ['a', 'b'] }]);
});

test('title words fold İ and I the same way and drop numbers, stop words and the site name', () => {
  assert.deepEqual(titleWords('(3) İSTANBUL Istanbul ve YouTube', 'youtube.com'), ['istanbul']);
  assert.deepEqual(titleWords('北京 烤鸭'), ['北京', '烤鸭']);
});

test('search queries come only from search engines', () => {
  assert.equal(searchQuery('https://duckduckgo.com/?q=roma%20otel'), 'roma otel');
  assert.equal(searchQuery('https://www.bing.com/search?q=a&form=x'), 'a');
  assert.equal(searchQuery('https://example.com/?q=roma'), null);
  assert.equal(searchQuery('not a url'), null);
});

test('only well-formed opener records are kept', () => {
  assert.deepEqual(parseOpenedBy({ id: 'x', kind: 'child' }), { id: 'x', kind: 'child' });
  assert.equal(parseOpenedBy({ id: 'x', kind: 'other' }), null);
  assert.equal(parseOpenedBy({ id: '', kind: 'child' }), null);
  assert.equal(parseOpenedBy(null), null);
});

test('a group name never carries more than forty characters', () => {
  const query = 'x'.repeat(80);
  const groups = organizeTabs({
    tabs: [tab('s', 'search', `https://google.com/search?q=${query}`), tab('a', 'A', 'https://a.example/', child('s'))],
  });
  assert.equal(groups[0].name.length, 40);
});

test('large tab lists are capped and stay fast', () => {
  const tabs = Array.from({ length: 1000 }, (_, i) =>
    tab(String(i), `topic${i % 40} item${i} shared${i % 7}`, `https://s${i % 15}.example/${i}`),
  );
  const started = performance.now();
  const groups = organizeTabs({ tabs });
  assert.ok(performance.now() - started < 2000);
  assert.ok(groups.flatMap((group) => group.tabIds).every((id) => Number(id) < MAX_ORGANIZE_TABS));
});

test('a name from title words keeps the order the titles read in', () => {
  const groups = organizeTabs({
    tabs: [
      tab('a', 'Roma otel rehberi', 'https://a.example/1'),
      tab('b', 'Roma otel fiyatları 2026', 'https://b.example/2'),
      tab('c', 'Roma otel yorumları', 'https://c.example/3'),
      tab('d', 'Roma otel haritası', 'https://d.example/4'),
      tab('e', 'Svelte runes dersi', 'https://e.example/5'),
      tab('f', 'Svelte runes örnekleri', 'https://f.example/6'),
    ],
  });
  assert.deepEqual(
    groups.map(({ name }) => name),
    ['Roma otel', 'Svelte runes'],
  );
});
