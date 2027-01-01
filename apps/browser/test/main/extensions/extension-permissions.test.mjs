import assert from 'node:assert/strict';
import { test } from 'node:test';
import access from '../../../dist/main/extensions/extension-access.js';
import manifests from '../../../dist/main/extensions/extension-manifest.js';
import permissionRules from '../../../dist/main/extensions/extension-permissions.js';
import permissionRequests from '../../../dist/main/extensions/extension-permission-requests.js';

const { allPermissions, hasPermissions, missingPermissions, patternCovers, removablePermissions, withGranted } =
  permissionRules;
const { permissionSet, sanitizeSavedExtensions } = manifests;
const { restrictedManifest } = access;

const NOT_LISTED = /Only permissions specified in the manifest may be requested/;
const set = (permissions = [], origins = []) => ({ permissions, origins });
const manifest = {
  permissions: ['storage', 'notifications'],
  host_permissions: ['https://api.example.com/*'],
  content_scripts: [{ matches: ['https://news.test/*'] }],
  optional_permissions: ['bookmarks', 'history', 'debugger', 'proxy', 'Yalqen needs this'],
  optional_host_permissions: ['https://*/*', 'http://*.example.com/*'],
};
const withAccess = (mode, granted) => ({
  original: manifest,
  restricted: restrictedManifest(manifest, mode),
  current: restrictedManifest(withGranted(manifest, granted), mode),
});
const everywhere = { mode: 'all', sites: [] };

test('a host permission covers narrower patterns only, whatever their path', () => {
  for (const [outer, inner] of [
    ['<all_urls>', 'https://a.test/*'],
    ['<all_urls>', '*://*/*'],
    ['*://*/*', 'http://a.test/*'],
    ['https://*/*', 'https://a.test/deep/page'],
    ['https://*.a.test/*', 'https://a.test/*'],
    ['https://*.a.test/*', 'https://*.b.a.test/*'],
    ['https://A.test/*', 'https://a.test/*'],
    ['https://a.test/*', 'https://a.test:8443/*'],
    ['ftp://*/*', 'ftp://*/*'],
    ['http://[::1]/*', 'http://[::1]:8080/*'],
    ['<all_urls>', 'ftp://*/*'],
  ])
    assert.equal(patternCovers(outer, inner), true, `${outer} covers ${inner}`);
  for (const [outer, inner] of [
    ['*://*/*', '<all_urls>'],
    ['https://*/*', '*://*/*'],
    ['https://*/*', 'http://a.test/*'],
    ['https://a.test/*', 'https://*.a.test/*'],
    ['https://*.a.test/*', 'https://nota.test/*'],
    ['https://a.test:8443/*', 'https://a.test/*'],
    ['*://*/*', 'ftp://*/*'],
    ['http://[::1]/*', 'http://[::2]/*'],
    ['<all_urls>', 'file:///*'],
    ['<all_urls>', 'chrome://settings/*'],
    ['<all_urls>', 'https://a.test'],
    ['<all_urls>', 'nonsense'],
  ])
    assert.equal(patternCovers(outer, inner), false, `${outer} does not cover ${inner}`);
});

test('contains and getAll know every permission, also the ones Electron does not', () => {
  assert.equal(hasPermissions(manifest, set(['storage', 'notifications'], ['https://api.example.com/v1/*'])), true);
  assert.equal(hasPermissions(manifest, set([], ['https://news.test/*'])), false, 'optional hosts need a grant');
  assert.equal(hasPermissions({ ...manifest, optional_host_permissions: [] }, set([], ['https://news.test/*'])), true);
  assert.equal(hasPermissions(manifest, set(['bookmarks'])), false);
  assert.equal(hasPermissions(manifest, set()), true);
  assert.deepEqual(
    allPermissions(manifest),
    set(['storage', 'notifications'], ['https://api.example.com/*', 'https://news.test/*']),
  );
  assert.deepEqual(allPermissions({ optional_permissions: ['privacy'] }), set(['privacy']));
});

test('Proton VPN has every site it asks for, also the ftp ones', () => {
  const proton = {
    permissions: ['proxy'],
    host_permissions: ['https://*/', 'http://*/', 'ftp://*/', 'wss://*/', 'ws://*/'],
  };
  const origins = ['http://*/*', 'https://*/*', 'ftp://*/*', 'ws://*/*', 'wss://*/*', 'https://account.proton.me/*'];
  assert.equal(hasPermissions(proton, set(['proxy'], origins)), true);
});

test('a request finds what is new and never leaves the optional lists of the package', () => {
  const found = (wanted, rules = withAccess(everywhere)) => missingPermissions(wanted, rules);
  assert.deepEqual(found(set(['storage', 'bookmarks'], ['https://api.example.com/*', 'https://shop.test/*'])), {
    permissions: ['bookmarks'],
    origins: ['https://shop.test/*'],
  });
  assert.deepEqual(
    found(set(['bookmarks', 'history']), withAccess(everywhere, set(['bookmarks']))),
    set(['history']),
    'an earlier grant is not asked for again',
  );
  for (const wanted of [
    set(['cookies']),
    set(['debugger']),
    set(['proxy']),
    set(['Yalqen needs this']),
    set([], ['http://other.test/*']),
    set([], ['<all_urls>']),
    set(['bookmarks', 'cookies']),
  ])
    assert.throws(() => found(wanted), NOT_LISTED, JSON.stringify(wanted));
});

test('site access holds back hosts that an extension asks for, and nothing else', () => {
  const chosen = { mode: 'sites', sites: ['https://shop.test'] };
  assert.deepEqual(missingPermissions(set(['bookmarks']), withAccess(chosen)), set(['bookmarks']));
  assert.deepEqual(
    missingPermissions(set([], ['https://shop.test/*']), withAccess(chosen)),
    set([], ['https://shop.test/*']),
  );
  assert.equal(missingPermissions(set([], ['https://bank.test/*']), withAccess(chosen)), null);
  assert.equal(missingPermissions(set([], ['https://*/*']), withAccess(chosen)), null);
  assert.equal(missingPermissions(set([], ['https://shop.test/*']), withAccess({ mode: 'click', sites: [] })), null);
  const { current } = withAccess(chosen, set([], ['https://shop.test/*', 'https://bank.test/*']));
  assert.deepEqual(current.host_permissions, ['https://shop.test/*'], 'also for hosts granted before');
});

test('grants join the manifest while the package still lists them as optional', () => {
  const granted = withGranted(
    manifest,
    set(['bookmarks', 'cookies', 'proxy'], ['https://shop.test/*', 'http://b.test/*']),
  );
  assert.deepEqual(granted.permissions, ['storage', 'notifications', 'bookmarks']);
  assert.deepEqual(granted.host_permissions, ['https://api.example.com/*', 'https://shop.test/*']);
  assert.equal(withGranted(manifest, set(['cookies'])), manifest);
  assert.equal(withGranted(manifest, undefined), manifest);
  assert.deepEqual(withGranted({ optional_permissions: ['tabs'], permissions: ['tabs'] }, set(['tabs'])).permissions, [
    'tabs',
  ]);
});

test('only what the user granted later can be removed', () => {
  const granted = set(['bookmarks'], ['https://a.shop.test/*', 'https://b.test/*']);
  assert.deepEqual(removablePermissions(set(['bookmarks', 'history'], ['https://*.shop.test/*']), manifest, granted), {
    permissions: ['bookmarks'],
    origins: ['https://a.shop.test/*'],
  });
  assert.deepEqual(removablePermissions(set(['bookmarks']), manifest), set());
  for (const required of [set(['storage']), set([], ['https://api.example.com/*']), set([], ['https://news.test/*'])])
    assert.throws(() => removablePermissions(required, manifest, granted), /You cannot remove required permissions/);
  assert.throws(() => removablePermissions(set(['cookies']), manifest, granted), NOT_LISTED);
});

test('saved grants survive a restart, and a broken entry grants nothing', () => {
  const [kept, broken, old] = sanitizeSavedExtensions([
    { path: '/a', granted: { permissions: ['bookmarks', 7], origins: ['https://a.test/page'] } },
    { path: '/b', granted: 'all' },
    { path: '/c' },
  ]);
  assert.deepEqual(kept.granted, set(['bookmarks'], ['https://a.test/*']));
  assert.deepEqual(broken.granted, set());
  assert.equal('granted' in old, false);
  assert.deepEqual(permissionSet(undefined), set());
});

function requests(answers, rules = {}) {
  const calls = { questions: [], saved: set(), reloads: [], changed: 0, removed: [] };
  const extensions = {
    list: () => [{ id: 'a', name: 'Demo', icon: 'data:image/png;base64,AA==' }],
    missingPermissions: (_id, wanted) => (rules.missing ? rules.missing(wanted, calls) : wanted),
    removablePermissions: (_id, unwanted) => unwanted,
    saveGranted: (_id, change) => {
      calls.saved = change(calls.saved);
      return {};
    },
  };
  const api = new permissionRequests.ExtensionPermissionRequests({
    extensions,
    confirm: (request) => {
      calls.questions.push(request);
      return answers.shift();
    },
    changed: async (_id, _manifest, removed) => {
      calls.changed++;
      if (removed) calls.removed.push(removed);
      await rules.told;
    },
    reload: async (id, added) => void calls.reloads.push([id, added]),
  });
  return { api, calls };
}

test('the question names the extension and what it asks for, and a no changes nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { api, calls } = requests([false, false]);
  assert.equal(await api.request('a', set(['bookmarks'], ['https://shop.test/*'])), false);
  assert.match(calls.questions[0].title, /Demo/);
  assert.deepEqual(calls.questions[0].items, [
    'Read and change your data on shop.test',
    'Read and change your bookmarks',
  ]);
  assert.equal(await api.request('a', set(['contextMenus', 'alarms'])), false);
  assert.deepEqual(
    calls.questions[1].items,
    ['Add items to the right-click menu', 'Use the browser feature “alarms”'],
    'what the install question leaves out is explained too',
  );
  t.mock.timers.tick(60_000);
  assert.deepEqual([calls.saved, calls.changed, calls.reloads], [set(), 0, []]);
});

test('a yes is saved before the answer, and two of them cause one reload', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let answerSecond;
  const { api, calls } = requests([true, new Promise((resolve) => (answerSecond = resolve))]);
  assert.equal(await api.request('a', set(['bookmarks'])), true);
  assert.deepEqual(calls.saved, set(['bookmarks']));
  const second = api.request('a', set(['history']));
  assert.equal(await api.request('a', set(['tabs'])), false, 'one question at a time');
  t.mock.timers.tick(60_000);
  assert.deepEqual(calls.reloads, [], 'no reload under an open question, whose page it would close');
  answerSecond(true);
  assert.equal(await second, true);
  assert.equal(api.remove('a', set(['bookmarks'])), true);
  assert.deepEqual(calls.removed, [set(['bookmarks'])], 'a removal is told at once');
  t.mock.timers.tick(60_000);
  assert.deepEqual(calls.reloads, [['a', set(['history'])]], 'what is gone again is not told as added');
  assert.deepEqual(calls.saved, set(['history']));
});

test('the answer waits until the worker knows, since the extension may use the permission at once', async () => {
  let tell;
  const { api, calls } = requests([true], { told: new Promise((resolve) => (tell = resolve)) });
  let answer;
  const asked = api.request('a', set(['bookmarks'])).then((value) => (answer = value));
  await new Promise(setImmediate);
  assert.deepEqual([calls.saved, answer], [set(['bookmarks']), undefined]);
  tell();
  await asked;
  assert.equal(answer, true);
});

test('a yes to an outdated question grants nothing', async () => {
  const held = requests([true], { missing: () => null });
  assert.equal(await held.api.request('a', set([], ['https://bank.test/*'])), false);
  assert.equal(held.calls.questions.length, 0, 'held back by site access, so the user is not asked');
  const changed = requests([true], { missing: (wanted, calls) => (calls.questions.length === 0 ? wanted : null) });
  assert.equal(await changed.api.request('a', set([], ['https://shop.test/*'])), false);
  assert.deepEqual(changed.calls.saved, set());
});
