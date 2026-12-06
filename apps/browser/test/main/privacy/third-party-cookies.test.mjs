import assert from 'node:assert/strict';
import { test } from 'node:test';
import cookies from '../../../dist/main/privacy/third-party-cookies.js';

const { siteOf } = cookies;

test('sites are registrable domains, public suffixes included', () => {
  assert.equal(siteOf('https://www.example.com/a'), 'example.com');
  assert.equal(siteOf('https://a.b.gov.tr/'), 'b.gov.tr');
  assert.equal(siteOf('https://shop.example.co.uk/'), 'example.co.uk');
  assert.equal(siteOf('http://127.0.0.1:8080/'), '127.0.0.1');
  assert.equal(siteOf('http://localhost/'), 'localhost');
  assert.equal(siteOf('wss://chat.example.com/'), 'example.com');
  assert.equal(siteOf('yalqen://newtab/'), null);
  assert.equal(siteOf('data:text/plain,x'), null);
  assert.equal(siteOf('nope'), null);
});

test('subdomains share a site, other domains do not', () => {
  assert.equal(siteOf('https://cdn.example.com/x.js'), siteOf('https://www.example.com/'));
  assert.notEqual(siteOf('https://tracker.net/p'), siteOf('https://www.example.com/'));
  assert.notEqual(siteOf('https://a.gov.tr/'), siteOf('https://b.gov.tr/'));
});

test('private public suffixes keep hosted tenants separate', () => {
  assert.equal(siteOf('https://alice.github.io/'), 'alice.github.io');
  assert.equal(siteOf('https://static.alice.github.io/'), 'alice.github.io');
  assert.notEqual(siteOf('https://bob.github.io/script.js'), siteOf('https://alice.github.io/'));
  assert.equal(siteOf('https://static.alice.github.io/script.js'), siteOf('https://alice.github.io/'));
  assert.notEqual(siteOf('https://first.blogspot.com/'), siteOf('https://second.blogspot.com/'));
});

test('cookie listeners are attached only while blocking is on', () => {
  const calls = [];
  const webRequest = Object.fromEntries(
    ['onBeforeSendHeaders', 'onHeadersReceived', 'onCompleted', 'onErrorOccurred'].map((name) => [
      name,
      (...args) => calls.push([name, args.at(-1) !== null]),
    ]),
  );
  const session = { webRequest };
  cookies.setThirdPartyCookieBlocking(session, false);
  assert.deepEqual(calls, []);
  cookies.setThirdPartyCookieBlocking(session, true);
  cookies.setThirdPartyCookieBlocking(session, true);
  assert.deepEqual(calls, [
    ['onBeforeSendHeaders', true],
    ['onHeadersReceived', true],
    ['onBeforeSendHeaders', true],
    ['onHeadersReceived', true],
    ['onCompleted', true],
    ['onErrorOccurred', true],
  ]);
  calls.length = 0;
  cookies.setThirdPartyCookieBlocking(session, false);
  assert.deepEqual(calls, [
    ['onBeforeSendHeaders', true],
    ['onHeadersReceived', true],
    ['onBeforeSendHeaders', true],
    ['onHeadersReceived', true],
    ['onCompleted', false],
    ['onErrorOccurred', false],
  ]);
});

function fixture(allowed) {
  const listeners = {};
  const session = {
    webRequest: Object.fromEntries(
      ['onBeforeSendHeaders', 'onHeadersReceived', 'onCompleted', 'onErrorOccurred'].map((name) => [
        name,
        (...args) => {
          listeners[name] = args.at(-1);
        },
      ]),
    ),
  };
  let url = 'https://www.example.com/';
  let destroyed = false;
  const contents = { getURL: () => url, isDestroyed: () => destroyed };
  cookies.setThirdPartyCookieBlocking(session, true, allowed);
  const request = (requestUrl, extra = {}) => {
    const details = {
      id: 1,
      url: requestUrl,
      resourceType: 'script',
      requestHeaders: { Cookie: 'old=1', Accept: '*/*' },
      webContents: contents,
      ...extra,
    };
    let response;
    listeners.onBeforeSendHeaders(details, (value) => {
      response = value;
    });
    return response;
  };
  const receive = (id, responseHeaders) =>
    new Promise((resolve) => listeners.onHeadersReceived({ id, url: 'https://x/', responseHeaders }, resolve));
  return {
    session,
    listeners,
    request,
    receive,
    navigate: (value) => {
      url = value;
    },
    destroy: () => {
      destroyed = true;
    },
  };
}

test('cached classification follows page navigation, schemes and unavailable contents', () => {
  const f = fixture();
  assert.deepEqual(f.request('https://cdn.example.com/a.js'), {});
  assert.deepEqual(f.request('https://tracker.net/a.js'), { requestHeaders: { Accept: '*/*' } });
  f.navigate('https://tracker.net/');
  assert.deepEqual(f.request('https://tracker.net/b.js'), {});
  assert.deepEqual(f.request('https://cdn.example.com/a.js'), { requestHeaders: { Accept: '*/*' } });
  assert.deepEqual(f.request('file://cdn.example.com/a.js'), {});
  assert.deepEqual(f.request('not a URL'), {});
  assert.deepEqual(f.request('https://example.com/', { resourceType: 'mainFrame' }), {
    requestHeaders: { 'Sec-CH-Prefers-Color-Scheme': '"light"', Accept: '*/*', Cookie: 'old=1' },
  });
  f.navigate('yalqen://newtab/');
  assert.deepEqual(f.request('https://tracker.net/c.js'), { requestHeaders: { Accept: '*/*' } });
  f.navigate('');
  assert.deepEqual(f.request('https://tracker.net/c.js'), {});
  f.navigate('https://example.com/');
  assert.deepEqual(f.request('https://tracker.net/c.js', { webContents: null }), {});
  f.destroy();
  assert.deepEqual(f.request('https://tracker.net/c.js'), {});
});

test('third-party responses lose every Set-Cookie header and failed requests are forgotten', async () => {
  const f = fixture();
  const url = 'https://tracker.net/p';
  assert.deepEqual(f.request(url, { requestHeaders: { cOoKiE: 'old=1; keep=2', Other: 'x' } }), {
    requestHeaders: { Other: 'x' },
  });
  assert.deepEqual(await f.receive(1, { 'Set-Cookie': ['SID=anon'], 'set-cookie': ['fresh=4'], Other: ['y'] }), {
    responseHeaders: { Other: ['y'] },
  });
  assert.deepEqual(await f.receive(1, { 'Set-Cookie': ['late=1'] }), {});
  f.request(url, { id: 4 });
  assert.deepEqual(await f.receive(4, { Other: ['y'] }), {});
  f.request(url, { id: 2 });
  f.listeners.onErrorOccurred({ id: 2 });
  assert.deepEqual(await f.receive(2, { 'Set-Cookie': ['unexpected=1'] }), {});
  assert.deepEqual(await f.receive(3, { 'Set-Cookie': ['first-party=1'] }), {});
});

test('extension pages keep their cookies and the response cookies they receive', async () => {
  const f = fixture();
  f.navigate('chrome-extension://fcoeoabgfenejglbffodgkkbkcdhcgfn/sidepanel.html');
  assert.deepEqual(f.request('https://claude.ai/api/bootstrap', { resourceType: 'xhr' }), {});
  assert.deepEqual(await f.receive(1, { 'Set-Cookie': ['s=1'] }), {});
  f.navigate('https://www.example.com/');
  assert.deepEqual(f.request('https://claude.ai/api/bootstrap', { id: 2 }), { requestHeaders: { Accept: '*/*' } });
});

test('cookie blocking distinguishes hosted tenants and follows tenant navigation', () => {
  const f = fixture();
  f.navigate('https://alice.github.io/');
  assert.deepEqual(f.request('https://bob.github.io/script.js'), { requestHeaders: { Accept: '*/*' } });
  assert.deepEqual(f.request('https://static.alice.github.io/script.js'), {});
  f.navigate('https://bob.github.io/');
  assert.deepEqual(f.request('https://bob.github.io/script.js'), {});
  assert.deepEqual(f.request('https://alice.github.io/script.js'), { requestHeaders: { Accept: '*/*' } });
});

test('a third-party request redirected to the page site keeps first-party response cookies', async () => {
  const f = fixture();
  f.request('https://tracker.net/redirect');
  assert.deepEqual(await f.receive(1, { 'Set-Cookie': ['tracker=1'] }), { responseHeaders: {} });
  assert.deepEqual(f.request('https://www.example.com/final'), {});
  assert.deepEqual(await f.receive(1, { 'Set-Cookie': ['first-party=1'] }), {});

  f.request('https://www.example.com/redirect', { id: 2 });
  assert.deepEqual(await f.receive(2, { 'Set-Cookie': ['first-party=1'] }), {});
  f.request('https://tracker.net/final', { id: 2 });
  assert.deepEqual(await f.receive(2, { 'Set-Cookie': ['fresh=1'] }), { responseHeaders: {} });
});

test('domain eviction and independently enabled sessions preserve classification', () => {
  const a = fixture();
  const b = fixture();
  b.navigate('https://tracker.net/');
  for (let index = 0; index < 600; index++) {
    assert.deepEqual(a.request(`https://host${index}.example.com/`, { id: index + 10 }), {});
  }
  assert.deepEqual(a.request('https://tracker.net/p'), { requestHeaders: { Accept: '*/*' } });
  assert.deepEqual(b.request('https://tracker.net/p'), {});
  cookies.setThirdPartyCookieBlocking(a.session, false);
  assert.equal(a.listeners.onCompleted, null);
  a.navigate('https://tracker.net/');
  cookies.setThirdPartyCookieBlocking(a.session, true);
  assert.deepEqual(a.request('https://tracker.net/p'), {});
  assert.deepEqual(a.request('https://example.com/p'), { requestHeaders: { Accept: '*/*' } });
});

test('a page exception preserves third-party cookies and follows changes without replacing listeners', async () => {
  let allowed = true;
  const f = fixture((url) => allowed && url === 'https://www.example.com/');
  assert.deepEqual(f.request('https://tracker.net/p'), {});
  assert.deepEqual(await f.receive(1, { 'Set-Cookie': ['fresh=1'] }), {});
  allowed = false;
  assert.deepEqual(f.request('https://tracker.net/p'), { requestHeaders: { Accept: '*/*' } });
  allowed = true;
  f.navigate('https://other.test/');
  assert.deepEqual(f.request('https://tracker.net/p'), { requestHeaders: { Accept: '*/*' } });
});

test('document requests carry the color scheme hint, other requests do not', () => {
  const listeners = {};
  const session = {
    webRequest: new Proxy({}, { get: (_, name) => (listener) => (listeners[name] = listener) }),
  };
  cookies.setThirdPartyCookieBlocking(
    session,
    true,
    () => false,
    () => true,
  );
  const send = (resourceType, requestHeaders) => {
    let response;
    listeners.onBeforeSendHeaders({ id: 1, url: 'https://www.google.com/', resourceType, requestHeaders }, (v) => {
      response = v;
    });
    return response;
  };
  assert.deepEqual(send('mainFrame', { Accept: '*/*', 'sec-ch-prefers-color-scheme': '"light"' }), {
    requestHeaders: { Accept: '*/*', 'Sec-CH-Prefers-Color-Scheme': '"dark"' },
  });
  assert.deepEqual(send('script', { Accept: '*/*' }), {});
});
