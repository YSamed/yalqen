import assert from 'node:assert/strict';
import { test } from 'node:test';
import handlers from '../../../dist/main/privacy/permission-handlers.js';
import permissions from '../../../dist/main/privacy/permissions.js';

const SITE = 'https://meet.example.com';

function fixture(isPrivate = false, blocked = [], prompt) {
  let request;
  let check;
  let received;
  const store = new permissions.PermissionStore(null);
  handlers.installPermissionHandlers({
    sessions: [
      [
        {
          setPermissionRequestHandler: (handler) => (request = handler),
          setPermissionCheckHandler: (handler) => (check = handler),
          webRequest: { onBeforeSendHeaders: () => {}, onHeadersReceived: (handler) => (received = handler) },
        },
        isPrivate,
      ],
    ],
    storeFor: (_browsing, privateSession) => {
      assert.equal(privateSession, isPrivate);
      return store;
    },
    parentOf: () => undefined,
    blockedRequests: () => blocked,
    prompt,
  });
  const consoleListeners = [];
  const contents = {
    getURL: () => `${SITE}/room`,
    on: (event, listener) => event === 'console-message' && consoleListeners.push(listener),
    isDestroyed: () => false,
    reloads: 0,
    reload() {
      this.reloads += 1;
    },
  };
  return {
    store,
    contents,
    consoleListeners,
    page: (url = `${SITE}/room`, resourceType = 'mainFrame', responseHeaders = {}, webContents = contents) =>
      new Promise((resolve) => received({ url, resourceType, webContents, responseHeaders }, resolve)),
    console: (message) => consoleListeners.forEach((listener) => listener({ message })),
    request: (permission, details = {}) =>
      new Promise((resolve) =>
        request(contents, permission, resolve, { requestingUrl: `${SITE}/room`, mediaTypes: [], ...details }),
      ),
    check: (permission, origin = SITE, details = {}) => check(contents, permission, origin, details),
  };
}

for (const isPrivate of [false, true]) {
  test(`display requests reach the source picker without granting device access (private=${isPrivate})`, async () => {
    const f = fixture(isPrivate);
    f.store.set(SITE, ['camera', 'microphone'], 'deny');
    assert.equal(await f.request('display-capture', { mediaTypes: ['video', 'audio'] }), true);
    assert.equal(await f.request('media'), false);
    assert.equal(f.check('display-capture'), true);
    assert.equal(await f.request('media', { mediaTypes: ['video'] }), false);
    assert.equal(await f.request('media', { mediaTypes: ['audio'] }), false);
    assert.equal(f.check('media', SITE, { mediaType: 'video' }), false);
    assert.equal(f.store.decide(SITE, ['camera', 'microphone']), 'deny');
    assert.equal(await f.request('midiSysex'), false);
  });
}

test('display permission does not bypass web origin checks', async () => {
  const f = fixture();
  for (const requestingUrl of ['https://other.example.com/', 'file:///tmp/test.html', undefined]) {
    assert.equal(await f.request('display-capture', { requestingUrl }), false);
    assert.equal(await f.request('media', { requestingUrl }), false);
  }
  assert.equal(f.check('display-capture', 'https://other.example.com'), false);
  assert.equal(f.check('display-capture', 'file:///tmp/test.html'), false);
  assert.equal(f.check('display-capture', SITE, { embeddingOrigin: 'https://other.example.com' }), false);
});

test('blocked kinds are refused without a prompt unless the site was allowed', async () => {
  const f = fixture(false, ['notifications', 'camera']);
  assert.equal(await f.request('notifications'), false);
  assert.equal(await f.request('media', { mediaTypes: ['video', 'audio'] }), false);
  assert.equal(f.store.decide(SITE, ['notifications']), 'ask');
  f.store.set(SITE, ['notifications'], 'allow');
  assert.equal(await f.request('notifications'), true);
});

const BLOCKED_DRM = 'encrypted-media=()';
const policyOf = (response) =>
  Object.entries(response.responseHeaders ?? {}).find(([name]) => name.toLowerCase() === 'permissions-policy')?.[1];

for (const isPrivate of [false, true]) {
  test(`protected content is blocked by Permissions Policy until the site is allowed (private=${isPrivate})`, async () => {
    const f = fixture(isPrivate);
    assert.deepEqual(policyOf(await f.page()), [BLOCKED_DRM]);
    f.store.allowOnce(SITE, ['drm']);
    assert.deepEqual(await f.page(), {});
    f.store.set(SITE, ['drm'], 'deny');
    assert.deepEqual(policyOf(await f.page()), [BLOCKED_DRM]);
    f.store.set(SITE, ['drm'], 'allow');
    assert.deepEqual(await f.page(), {});
  });
}

test('the DRM policy reaches top documents and service worker fetches and keeps the site policy', async () => {
  const f = fixture();
  assert.deepEqual(await f.page(`${SITE}/frame`, 'subFrame'), {});
  assert.deepEqual(await f.page(`${SITE}/app.js`, 'script'), {});
  assert.deepEqual(policyOf(await f.page(`${SITE}/`, 'mainFrame', { 'permissions-policy': ['camera=()'] })), [
    'camera=()',
    BLOCKED_DRM,
  ]);
  assert.deepEqual(policyOf(await f.page('file:///tmp/a.html')), [BLOCKED_DRM]);
  assert.deepEqual(await f.page(`${SITE}/api`, 'xhr'), {});
  assert.deepEqual(policyOf(await f.page(`${SITE}/room`, 'xhr', {}, null)), [BLOCKED_DRM]);
  assert.deepEqual(policyOf(await f.page(`${SITE}/room`, 'other', {}, null)), [BLOCKED_DRM]);
  assert.deepEqual(await f.page(`${SITE}/sw.js`, 'script', {}, null), {});
});

test('blocking DRM everywhere overrides sites that were allowed and never prompts', async () => {
  const f = fixture(false, ['drm']);
  f.store.set(SITE, ['drm'], 'allow');
  assert.deepEqual(policyOf(await f.page()), [BLOCKED_DRM]);
  f.store.set(SITE, ['drm'], null);
  f.console('Permissions policy violation: encrypted-media is not allowed in this document.');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.store.decide(SITE, ['drm']), 'ask');
  assert.equal(f.contents.reloads, 0);
});

test('a blocked tab is watched once and unrelated console messages are ignored', async () => {
  const f = fixture();
  f.store.set(SITE, ['drm'], 'deny');
  await f.page();
  await f.page();
  assert.equal(f.consoleListeners.length, 1);
  f.console('Permissions policy violation: camera is not allowed in this document.');
  f.console('Permissions policy violation: encrypted-media is not allowed in this document.');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.contents.reloads, 0);
});

test('Chromium DRM permission requests stay allowed because the policy gates the page', async () => {
  const f = fixture();
  assert.equal(await f.request('mediaKeySystem'), true);
  assert.equal(f.check('mediaKeySystem'), true);
});

function bubble(answers) {
  const asked = [];
  return {
    asked,
    prompt: (_contents, request, stillNeeded) => {
      asked.push({ request, stillNeeded });
      return Promise.resolve(stillNeeded() ? (answers.shift() ?? null) : null);
    },
  };
}

test('the site bubble answers requests and its choice is stored like the dialog choice', async () => {
  const b = bubble(['once', 'block']);
  const f = fixture(false, [], b.prompt);
  assert.equal(await f.request('notifications'), true);
  assert.deepEqual(
    b.asked[0].request.actions.map((action) => action.id),
    ['allow', 'once', 'block'],
  );
  assert.deepEqual(b.asked[0].request.badge, ['bell']);
  assert.equal(f.store.get(SITE, 'notifications'), undefined);
  assert.equal(f.store.decide(SITE, ['notifications']), 'allow');
  assert.equal(await f.request('media', { mediaTypes: ['audio'] }), false);
  assert.equal(f.store.get(SITE, 'microphone'), 'deny');
  assert.deepEqual(b.asked[1].request.badge, ['microphone']);
  assert.equal(b.asked.length, 2);
});

test('a bubble closed by navigation stores nothing and a queued bubble skips once the site was answered', async () => {
  const b = bubble([null]);
  const f = fixture(false, [], b.prompt);
  assert.equal(await f.request('geolocation'), false);
  assert.equal(f.store.decide(SITE, ['geolocation']), 'ask');
  f.store.set(SITE, ['geolocation'], 'allow');
  assert.equal(await f.request('geolocation'), true);
  assert.equal(b.asked.length, 1);
  assert.equal(b.asked[0].stillNeeded(), false);
});

test('a blocked DRM tab opens the bubble once and reloads after Allow', async () => {
  const b = bubble(['allow']);
  const f = fixture(false, [], b.prompt);
  await f.page();
  f.console('Permissions policy violation: encrypted-media is not allowed in this document.');
  f.console('Encrypted Media access has been blocked because of a Feature Policy applied to the current document.');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(b.asked.length, 1);
  assert.deepEqual(b.asked[0].request.badge, ['shield']);
  assert.equal(f.store.get(SITE, 'drm'), 'allow');
  assert.equal(f.contents.reloads, 1);
  assert.deepEqual(await f.page(), {});
});
