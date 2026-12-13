import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import boosts from '../../../dist/main/library/boosts.js';
import { IS_POSIX } from '../../../dist/main/platform.js';

const {
  BoostStore,
  boostOrigin,
  boostSelector,
  boostStyles,
  darkApplies,
  darkChoice,
  darkChoicePatch,
  darkMayApply,
  fetchDarkResource,
  migrateDarkOptOuts,
  sanitizeBoost,
} = boosts;
const full = {
  enabled: true,
  accent: '#AABBCC',
  background: null,
  font: 'serif',
  hidden: ['.ad'],
  css: 'a{x:y}',
};

function withDir(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-boosts-'));
  try {
    run(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('sites are keyed by http(s) origin only', () => {
  assert.equal(boostOrigin('https://a.example/path?q#h'), 'https://a.example');
  assert.equal(boostOrigin('http://a.example:8080/x'), 'http://a.example:8080');
  for (const value of ['javascript:alert(1)', 'yalqen://settings/', 'https://u:p@a.example/', 'file:///etc', 5, null])
    assert.equal(boostOrigin(value), null, String(value));
});

test('selectors cannot end the rule, open an at-rule or swallow later rules', () => {
  for (const ok of ['.ad', 'div > #main:nth-of-type(2)', 'a[href^="https://x/{y}"]', '#\\31 23', 'li:not(.a, .b)'])
    assert.equal(boostSelector(` ${ok} `), ok, ok);
  for (const bad of [
    '',
    'a{}',
    'a}b{',
    'a;b',
    '@import "x"',
    'a/*',
    'a[href',
    'a[href)',
    'a(',
    'a)',
    'a[x="',
    'a\\',
    'a\nb',
    'x'.repeat(201),
    7,
  ])
    assert.equal(boostSelector(bad), null, String(bad));
});

test('a boost must be complete and valid, and is normalized', () => {
  assert.deepEqual(sanitizeBoost({ ...full, hidden: ['.ad', ' .ad ', '.b'] }), {
    ...full,
    accent: '#aabbcc',
    hidden: ['.ad', '.b'],
  });
  for (const bad of [
    null,
    { ...full, enabled: 'yes' },
    { ...full, accent: 'red' },
    { ...full, accent: undefined },
    { ...full, font: 'Comic Sans' },
    { ...full, hidden: ['a{}'] },
    { ...full, hidden: Array.from({ length: 51 }, (_, i) => `.a${i}`) },
    { ...full, css: 'x'.repeat(20_001) },
    { ...full, css: 5 },
  ])
    assert.equal(sanitizeBoost(bad), null, JSON.stringify(bad));
});

test('styles hide each selector in its own rule and keep custom CSS last', () => {
  const css = boostStyles({ ...full, accent: '#aabbcc', background: '#000000', hidden: ['.a', '#b'] });
  assert.match(css, /accent-color:#aabbcc/);
  assert.match(css, /background-color:#000000/);
  assert.match(css, /font-family:Georgia/);
  assert.ok(css.indexOf('.a{display:none!important}') < css.indexOf('#b{display:none!important}'));
  assert.ok(css.endsWith('a{x:y}'));
  assert.equal(boostStyles({ enabled: true, accent: null, background: null, font: null, hidden: [], css: '' }), '');
});

test('new pages skip the early dark check only when no site can turn dark', () => {
  const off = { darkSites: false, darkSitesAlways: [], darkSitesNever: ['https://b.example'] };
  assert.equal(darkMayApply(off), false);
  assert.equal(darkMayApply({ ...off, darkSites: true }), true);
  assert.equal(darkMayApply({ ...off, darkSitesAlways: ['https://a.example'] }), true);
  for (const url of ['https://a.example/', 'https://b.example/', 'http://c.example/x'])
    assert.equal(darkApplies(off, url), false, url);
});

test('a site choice overrides the general dark setting', () => {
  const settings = { darkSites: true, darkSitesAlways: ['https://a.example'], darkSitesNever: ['https://b.example'] };
  assert.equal(darkChoice(settings, 'https://a.example/page'), 'always');
  assert.equal(darkChoice(settings, 'https://b.example/'), 'never');
  assert.equal(darkChoice(settings, 'https://c.example/'), 'default');
  assert.equal(darkChoice(settings, 'yalqen://settings/'), 'default');
  assert.equal(darkApplies(settings, 'https://b.example/'), false);
  assert.equal(darkApplies(settings, 'https://c.example/'), true);
  assert.equal(darkApplies({ ...settings, darkSites: false }, 'https://a.example/'), true);
  assert.equal(darkApplies({ ...settings, darkSites: false }, 'https://c.example/'), false);
  assert.deepEqual(darkChoicePatch(settings, 'https://a.example/x', 'never'), {
    darkSitesAlways: [],
    darkSitesNever: ['https://b.example', 'https://a.example'],
  });
  assert.deepEqual(darkChoicePatch(settings, 'https://b.example/', 'default'), {
    darkSitesAlways: ['https://a.example'],
    darkSitesNever: [],
  });
  assert.equal(darkChoicePatch(settings, 'about:blank', 'always'), null);
  assert.equal(sanitizeBoost({ ...full, dark: false }).dark, undefined);
});

test('a site choice covers every subdomain of the site', () => {
  const settings = {
    darkSites: false,
    darkSitesAlways: ['https://www.shop.com.tr'],
    darkSitesNever: ['https://help.shop.com.tr'],
  };
  assert.equal(darkApplies(settings, 'https://checkout.shop.com.tr/cart'), true);
  assert.equal(darkApplies(settings, 'https://shop.com.tr/'), true);
  assert.equal(darkApplies(settings, 'https://help.shop.com.tr/'), false);
  assert.equal(darkApplies(settings, 'https://other.com.tr/'), false);
  const hosted = { darkSites: false, darkSitesAlways: ['https://alice.github.io'], darkSitesNever: [] };
  assert.equal(darkApplies(hosted, 'https://alice.github.io/blog'), true);
  assert.equal(darkApplies(hosted, 'https://bob.github.io/'), false);
  assert.deepEqual(darkChoicePatch(settings, 'https://checkout.shop.com.tr/cart', 'never'), {
    darkSitesAlways: [],
    darkSitesNever: ['https://checkout.shop.com.tr'],
  });
});

test('old per-site dark opt-outs move to the settings once', () =>
  withDir((directory) => {
    fs.writeFileSync(
      path.join(directory, 'boosts.json'),
      JSON.stringify({ 'https://a.example': { ...full, dark: false }, 'https://b.example': { ...full, dark: true } }),
    );
    let values = { darkSites: true, darkSitesAlways: [], darkSitesNever: ['https://z.example'] };
    const settings = { get: () => values, update: (patch) => (values = { ...values, ...patch }) };
    migrateDarkOptOuts(new BoostStore(directory), settings);
    assert.deepEqual(values.darkSitesNever, ['https://z.example', 'https://a.example']);
    const reloaded = new BoostStore(directory);
    assert.deepEqual(reloaded.darkOptOuts, []);
    assert.equal(reloaded.get('https://a.example').css, 'a{x:y}');
  }));

test('dark mode fetches only css and images, without cookies', async () => {
  const calls = [];
  const host = (type, body = 'a{}') => ({
    session: {
      fetch: async (url, init) => {
        calls.push([url, init]);
        return new Response(body, { headers: { 'content-type': type } });
      },
    },
  });
  const css = await fetchDarkResource(host('text/css; charset=utf-8'), 'https://cdn.example/a.css');
  assert.equal(new TextDecoder().decode(css.body), 'a{}');
  assert.equal(calls[0][1].credentials, 'omit');
  assert.ok(await fetchDarkResource(host('image/png'), 'https://cdn.example/a.png'));
  assert.equal(await fetchDarkResource(host('application/json'), 'https://api.example/me'), null);
  assert.equal(await fetchDarkResource(host('text/html'), 'https://a.example/'), null);
  assert.equal(await fetchDarkResource(host('text/css'), 'file:///etc/passwd'), null);
  assert.equal(await fetchDarkResource(host('text/css'), 42), null);
  assert.equal(
    await fetchDarkResource(host('text/css', 'x'.repeat(8 * 1024 * 1024 + 1)), 'https://a.example/b.css'),
    null,
  );
  assert.equal(calls.length, 5);
});

test('the store persists per origin, appends hidden elements and caps its size', () =>
  withDir((directory) => {
    const store = new BoostStore(directory);
    assert.equal(store.save('https://a.example/page', full), true);
    assert.equal(store.save('javascript:1', full), false);
    assert.equal(store.save('https://b.example', { ...full, css: 'x'.repeat(20_001) }), false);
    assert.equal(store.hide('https://b.example/x', 'div.banner'), true);
    assert.equal(store.hide('https://b.example/y', 'div.banner'), true);
    assert.deepEqual(store.get('https://b.example').hidden, ['div.banner']);
    assert.equal(store.hide('https://b.example/y', 'a{'), false);
    if (IS_POSIX) assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
    const reopened = new BoostStore(directory);
    assert.deepEqual(
      reopened.list().map((site) => site.origin),
      ['https://a.example', 'https://b.example'],
    );
    reopened.get('https://a.example').hidden.push('.changed');
    assert.deepEqual(reopened.get('https://a.example').hidden, ['.ad']);
    assert.equal(reopened.remove('https://a.example'), true);
    assert.equal(reopened.remove('https://a.example'), false);
    assert.equal(new BoostStore(directory).list().length, 1);
    for (let i = 0; i < 200; i++) store.save(`https://s${i}.example`, full);
    assert.equal(store.save('https://one-too-many.example', full), false);
    assert.equal(store.save('https://s0.example', { ...full, enabled: false }), true);
  }));

test('invalid stored entries are ignored on load', () =>
  withDir((directory) => {
    fs.writeFileSync(
      path.join(directory, 'boosts.json'),
      JSON.stringify({
        'https://ok.example': full,
        'https://ok.example/not-an-origin': full,
        'javascript:1': full,
        'https://bad.example': { ...full, hidden: ['a{}'] },
      }),
    );
    assert.deepEqual(
      new BoostStore(directory).list().map((site) => site.origin),
      ['https://ok.example'],
    );
    fs.writeFileSync(path.join(directory, 'boosts.json'), '[1]');
    assert.equal(new BoostStore(directory).list().length, 0);
  }));
