import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import webRequestModule from '../../../dist/main/extensions/web-request.js';

const { ExtensionWebRequests } = webRequestModule;
const ID = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const ALL = { urls: ['<all_urls>'] };

function setup(grants = {}) {
  const listeners = {};
  const session = {
    webRequest: Object.fromEntries(
      [
        'onBeforeSendHeaders',
        'onSendHeaders',
        'onHeadersReceived',
        'onBeforeRedirect',
        'onResponseStarted',
        'onCompleted',
        'onErrorOccurred',
      ].map((name) => [name, (listener) => (listeners[name] = listener)]),
    ),
  };
  const of = (id) => grants[id] ?? { permissions: ['webRequest', 'webRequestBlocking'], hosts: ['<all_urls>'] };
  const has = (id, permission) => of(id).permissions.includes(permission);
  const check = (id, permission) => {
    if (!has(id, permission)) throw new Error(`Missing ${permission} permission`);
  };
  const requests = new ExtensionWebRequests(session, { of, has, check }, { tabId: () => 5, windowId: () => 1 });
  return { listeners, requests, session };
}

// A page whose listeners answer what `respond` returns; undefined leaves the request waiting.
function page(requests, id, respond = () => ({})) {
  const contents = new EventEmitter();
  contents.sent = [];
  contents.isDestroyed = () => false;
  contents.send = (_channel, name, [token, ids, details]) => {
    assert.equal(name, 'webRequest.event');
    contents.sent.push({ ids, details });
    const answer = token === null ? undefined : respond(details);
    if (answer) queueMicrotask(() => requests.call(id, contents, 'answer', [token, answer]));
  };
  return contents;
}

const request = (url = 'https://site.test/x.js', extra = {}) => ({
  id: 9,
  url,
  method: 'GET',
  resourceType: 'script',
  timestamp: 1,
  initiatorOrigin: 'https://site.test',
  ...extra,
});

test('only a blocking listener makes a request wait', async () => {
  const { requests, session } = setup();
  assert.equal(requests.decide(session, request()), null);
  const watcher = page(requests, ID);
  requests.call(ID, watcher, 'listen', [1, 'onBeforeRequest', ALL, []]);
  assert.equal(requests.decide(session, request()), null);
  assert.deepEqual(watcher.sent[0].ids, [1]);
  assert.equal(watcher.sent[0].details.type, 'script');
  assert.equal(requests.decide({}, request()), null);

  const blocker = page(requests, ID, ({ url }) => ({ cancel: url.includes('ad') }));
  requests.call(ID, blocker, 'listen', [1, 'onBeforeRequest', ALL, ['blocking']]);
  assert.deepEqual(await requests.decide(session, request('https://ad.test/x.js')), { cancel: true });
  assert.equal(await requests.decide(session, request()), null);
});

test('a redirect may lead to the web or into the extension itself only', async () => {
  const { requests, session } = setup();
  let redirectUrl;
  requests.call(
    ID,
    page(requests, ID, () => ({ redirectUrl })),
    'listen',
    [1, 'onBeforeRequest', ALL, ['blocking']],
  );
  for (const [target, allowed] of [
    ['https://other.test/', true],
    ['data:text/plain,', true],
    [`chrome-extension://${ID}/stub.js`, true],
    [`chrome-extension://${OTHER}/stub.js`, false],
    ['file:///etc/passwd', false],
    ['javascript:alert(1)', false],
  ]) {
    redirectUrl = target;
    assert.deepEqual(await requests.decide(session, request()), allowed ? { redirectURL: target } : null, target);
  }
});

test('an extension sees a request only with access to its address and to the page that asks', () => {
  const { requests, session } = setup({
    [ID]: { permissions: ['webRequest'], hosts: ['https://site.test/*', 'https://cdn.test/*'] },
  });
  const watcher = page(requests, ID);
  requests.call(ID, watcher, 'listen', [1, 'onBeforeRequest', ALL, []]);
  const seen = (url, extra) => {
    watcher.sent.length = 0;
    requests.decide(session, request(url, extra));
    return watcher.sent.length === 1;
  };
  assert.equal(seen('https://cdn.test/a.js'), true);
  assert.equal(seen('wss://cdn.test/socket'), true);
  assert.equal(seen('https://secret.test/a.js'), false);
  assert.equal(seen('https://cdn.test/a.js', { initiatorOrigin: 'https://secret.test' }), false);
  assert.equal(seen('https://site.test/', { initiatorOrigin: 'https://secret.test', resourceType: 'mainFrame' }), true);
  assert.equal(seen('https://cdn.test/a.js', { initiatorOrigin: `chrome-extension://${ID}` }), true);
  assert.equal(seen('https://cdn.test/a.js', { initiatorOrigin: `chrome-extension://${OTHER}` }), false);
});

test('nobody sees the requests of the Chrome Web Store', () => {
  const { requests, session } = setup();
  const watcher = page(requests, ID);
  requests.call(ID, watcher, 'listen', [1, 'onBeforeRequest', ALL, []]);
  requests.decide(session, request('https://chromewebstore.google.com/detail/x'));
  requests.decide(session, request('https://site.test/', { initiatorOrigin: 'https://chromewebstore.google.com' }));
  assert.deepEqual(watcher.sent, []);
});

test('filters narrow by address, type and tab', () => {
  const { requests, session } = setup();
  const watcher = page(requests, ID);
  const listen = (id, filter) => requests.call(ID, watcher, 'listen', [id, 'onBeforeRequest', filter, []]);
  listen(1, { urls: ['*://site.test/*'] });
  listen(2, { urls: ['*://elsewhere.test/*'] });
  listen(3, { ...ALL, types: ['image'] });
  listen(4, { ...ALL, types: ['script'], tabId: 5 });
  listen(5, { ...ALL, tabId: 6 });
  requests.decide(session, request(undefined, { webContents: { isDestroyed: () => false } }));
  assert.deepEqual(watcher.sent[0].ids, [1, 4]);
});

test('pages change headers one after the other', async () => {
  const { listeners, requests } = setup();
  const add = (name) => (details) => ({ requestHeaders: [...details.requestHeaders, { name, value: '1' }] });
  const spec = ['onBeforeSendHeaders', ALL, ['blocking', 'requestHeaders']];
  requests.call(ID, page(requests, ID, add('X-One')), 'listen', [1, ...spec]);
  requests.call(OTHER, page(requests, OTHER, add('X-Two')), 'listen', [1, ...spec]);
  const response = await new Promise((resolve) =>
    listeners.onBeforeSendHeaders({ ...request(), requestHeaders: { Accept: '*/*' } }, resolve),
  );
  assert.deepEqual(response, { requestHeaders: { Accept: '*/*', 'X-One': '1', 'X-Two': '1' } });
});

test('response headers keep repeated names and can be cancelled', async () => {
  const { listeners, requests } = setup();
  let answer = ({ responseHeaders }) => ({ responseHeaders });
  requests.call(
    ID,
    page(requests, ID, (details) => answer(details)),
    'listen',
    [1, 'onHeadersReceived', ALL, ['blocking', 'responseHeaders']],
  );
  const receive = () =>
    new Promise((resolve) =>
      listeners.onHeadersReceived(
        { ...request(), statusCode: 200, responseHeaders: { 'Set-Cookie': ['a=1', 'b=2'] } },
        resolve,
      ),
    );
  assert.deepEqual(await receive(), { responseHeaders: { 'Set-Cookie': ['a=1', 'b=2'] } });
  answer = () => ({ cancel: true });
  assert.deepEqual(await receive(), { cancel: true });
});

test('a page that navigates or dies releases its requests and its listeners', async () => {
  const { listeners, requests, session } = setup();
  const silent = page(requests, ID, () => undefined);
  requests.call(ID, silent, 'listen', [1, 'onBeforeRequest', ALL, ['blocking']]);
  requests.call(ID, silent, 'listen', [2, 'onCompleted', ALL, []]);
  assert.equal(typeof listeners.onCompleted, 'function');
  const waiting = requests.decide(session, request());
  silent.emit('render-process-gone');
  assert.equal(await waiting, null);
  assert.equal(requests.decide(session, request()), null);
  assert.equal(listeners.onCompleted, null);
});

test('only the page that was asked can answer', async () => {
  const { requests, session } = setup();
  const silent = page(requests, ID, () => undefined);
  requests.call(ID, silent, 'listen', [1, 'onBeforeRequest', ALL, ['blocking']]);
  const waiting = requests.decide(session, request());
  requests.call(OTHER, page(requests, OTHER), 'answer', [1, { cancel: true }]);
  requests.call(ID, silent, 'answer', [1, {}]);
  assert.equal(await waiting, null);
});

test('listening needs the permissions and a list of urls', () => {
  const { requests } = setup({
    [ID]: { permissions: ['webRequest'], hosts: ['<all_urls>'] },
    [OTHER]: { permissions: [], hosts: ['<all_urls>'] },
  });
  const contents = page(requests, ID);
  const listen = (id, ...args) => requests.call(id, contents, 'listen', args);
  assert.throws(() => listen(OTHER, 1, 'onCompleted', ALL, []), /webRequest permission/);
  assert.throws(() => listen(ID, 1, 'onBeforeRequest', ALL, ['blocking']), /webRequestBlocking permission/);
  assert.throws(() => listen(ID, 1, 'onBeforeRequest', {}, []), /urls/);
  assert.throws(() => listen(ID, 1, 'onNothing', ALL, []), /Unsupported/);
});
