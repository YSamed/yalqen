import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import extensionProxy from '../../../dist/main/extensions/extension-proxy.js';

const { ExtensionProxy, ExtensionProxyStore, extensionProxyConfig } = extensionProxy;
const single = (singleProxy, bypassList = []) => ({ mode: 'fixed_servers', rules: { singleProxy, bypassList } });

test('chrome.proxy values become what setProxy() takes', () => {
  assert.deepEqual(
    extensionProxyConfig(single({ scheme: 'https', host: 'VPN.test', port: 4443 }, ['<local>', 'a.test'])),
    {
      mode: 'fixed_servers',
      proxyRules: 'https://vpn.test:4443',
      proxyBypassRules: '<local>,a.test',
    },
  );
  assert.equal(extensionProxyConfig(single({ host: 'vpn.test' })).proxyRules, 'http://vpn.test:80');
  assert.equal(
    extensionProxyConfig({
      mode: 'fixed_servers',
      rules: { proxyForHttps: { host: 'a.test', port: 1 }, fallbackProxy: { scheme: 'socks5', host: 'b.test' } },
    }).proxyRules,
    'https=http://a.test:1;socks=socks5://b.test:1080',
  );
  const { pacScript } = extensionProxyConfig({ mode: 'pac_script', pacScript: { data: 'ş' } });
  assert.equal(Buffer.from(pacScript.split(',')[1], 'base64').toString(), 'ş');
  assert.deepEqual(extensionProxyConfig({ mode: 'direct' }), { mode: 'direct' });
});

test('values that name no usable proxy are refused', () => {
  for (const value of [
    undefined,
    { mode: 'other' },
    { mode: 'fixed_servers' },
    { mode: 'fixed_servers', rules: {} },
    single({ scheme: 'ftp', host: 'a.test' }),
    single({ scheme: 'constructor', host: 'a.test' }),
    single({ host: 'a.test;https=evil.test' }),
    single({ host: 'a.test', port: 70000 }),
    { mode: 'pac_script', pacScript: { url: 'file:///etc/passwd' } },
  ])
    assert.throws(() => extensionProxyConfig(value), Error, JSON.stringify(value));
});

test('the saved route survives a restart, and a damaged file means no route', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-proxy-store-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const read = () => new ExtensionProxyStore(directory);
  assert.deepEqual(read().holders, []);
  const older = { extensionId: 'b'.repeat(32), value: single({ host: 'older.test', port: 1 }) };
  const inUse = { extensionId: 'a'.repeat(32), value: single({ host: 'vpn.test', port: 1 }) };
  read().save([older, inUse]);
  assert.deepEqual(read().holders, [older, inUse]);
  assert.equal(read().config.proxyRules, 'http://vpn.test:1', 'the last one is in use');
  t.mock.method(console, 'warn', () => {});
  read().save([older, { ...inUse, value: single({ host: 'not a host' }) }]);
  assert.deepEqual(read().holders, [older]);
  read().save([]);
  assert.equal(read().config, null);
  for (const damaged of ['{', '{}', '[null, 1]']) {
    fs.writeFileSync(path.join(directory, 'extension-proxy.json'), damaged);
    assert.deepEqual(read().holders, []);
  }
});

const VPN = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);

function setup({ holders = [], userControlled = false } = {}) {
  const allowed = new Set([VPN, OTHER]);
  const events = [];
  const routes = [];
  const saves = [];
  const retries = [];
  const proxy = new ExtensionProxy(
    {
      check: (id) => assert.ok(allowed.has(id)),
      has: (id) => allowed.has(id),
      holders: () => [...allowed],
    },
    (id, name, args) => events.push({ id, name, details: args[0] }),
  );
  proxy.attach({
    store: { holders, save: (next) => saves.push(next.map(({ extensionId }) => extensionId)) },
    userControlled: () => userControlled,
    apply: async (config) => void routes.push(config?.proxyRules ?? null),
    retryPages: () => retries.push(routes.at(-1)),
  });
  const set = (id, host) => proxy.call(id, 'set', [{ value: single({ host, port: 1 }) }]);
  const level = (id) => proxy.call(id, 'get', []).levelOfControl;
  return { proxy, allowed, events, routes, saves, retries, set, level, clear: (id) => proxy.call(id, 'clear', []) };
}

test('the extension before takes over when the one in use lets go of the proxy', async () => {
  const { proxy, allowed, routes, saves, set, level, clear } = setup();
  assert.equal(proxy.controller, null);
  await set(VPN, 'vpn.test');
  await set(OTHER, 'other.test');
  assert.equal(proxy.controller, OTHER, 'Settings names the one in use');
  assert.equal(level(VPN), 'controlled_by_other_extensions');
  assert.deepEqual(saves.at(-1), [VPN, OTHER]);

  await clear(OTHER);
  assert.deepEqual(routes, ['http://vpn.test:1', 'http://other.test:1', 'http://vpn.test:1'], 'never without a proxy');
  assert.equal(level(VPN), 'controlled_by_this_extension');
  assert.equal(proxy.controller, VPN);

  await set(OTHER, 'other.test');
  allowed.delete(OTHER);
  proxy.releaseUnloaded();
  assert.equal(routes.at(-1), 'http://vpn.test:1', 'the same when it is turned off or loses the permission');
  allowed.delete(VPN);
  proxy.releaseUnloaded();
  assert.equal(routes.at(-1), null);
  assert.deepEqual(saves.at(-1), []);
  assert.equal(proxy.controller, null);
});

test('a cleared proxy stays in use for a moment, longer while starting', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const saved = { extensionId: VPN, value: single({ host: 'vpn.test', port: 1 }) };
  const starting = setup({ holders: [saved] });
  starting.clear(VPN);
  assert.deepEqual(starting.saves, [], 'a browser closed now still opens on the route');
  t.mock.timers.tick(9999);
  assert.deepEqual(starting.routes, []);
  t.mock.timers.tick(1);
  assert.deepEqual([starting.routes, starting.saves], [[null], [[]]]);

  const later = setup();
  void later.set(VPN, 'vpn.test');
  later.clear(VPN);
  assert.deepEqual(later.saves.at(-1), []);
  t.mock.timers.tick(1000);
  void later.set(VPN, 'next.test');
  t.mock.timers.tick(5000);
  assert.deepEqual(later.routes, ['http://vpn.test:1', 'http://next.test:1'], 'a next one in time leaves no gap');
  later.clear(VPN);
  t.mock.timers.tick(2000);
  assert.equal(later.routes.at(-1), null);
});

test('a proxy that only blocks is not used while it may be cleared at once, unless a route is in use', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const block = ({ proxy }) => proxy.call(VPN, 'set', [{ value: single({ host: 'localhost', port: 9 }) }]);
  const idle = setup();
  block(idle);
  assert.equal(idle.level(VPN), 'controlled_by_this_extension');
  assert.equal(idle.proxy.controller, null);
  assert.deepEqual(idle.saves, [], 'a browser closed now does not open blocked');
  idle.clear(VPN);
  t.mock.timers.tick(60_000);
  assert.ok(!idle.routes.includes('http://localhost:9'), 'pages load as before');

  block(idle);
  t.mock.timers.tick(2000);
  assert.equal(idle.routes.at(-1), 'http://localhost:9', 'one that stays does block');
  assert.equal(idle.proxy.controller, VPN);
  await idle.clear(VPN);
  assert.equal(idle.routes.at(-1), null, 'and ends at once, since it protected nothing');
  assert.deepEqual(idle.retries, [null], 'with another try for the pages it stopped');

  const connecting = setup();
  block(connecting);
  void connecting.set(VPN, 'vpn.test');
  t.mock.timers.tick(60_000);
  assert.deepEqual(connecting.routes, ['http://vpn.test:1']);

  const saved = { extensionId: VPN, value: single({ host: 'vpn.test', port: 1 }) };
  const connected = setup({ holders: [saved] });
  block(connected);
  assert.deepEqual(connected.routes, ['http://localhost:9'], 'a VPN that was on blocks at once');
  connected.clear(VPN);
  await connected.set(VPN, 'next.test');
  assert.deepEqual(connected.retries, ['http://next.test:1'], 'pages it stopped load on the next server');
  connected.clear(VPN);
  t.mock.timers.tick(60_000);
  await Promise.resolve();
  assert.equal(connected.routes.at(-1), null);
  assert.equal(connected.retries.length, 1, 'but none loads by itself without the VPN');
});

test('the extension answers the proxy without seeing the address of the page', async () => {
  const { proxy, events, set } = setup();
  await set(VPN, 'vpn.test');
  const ask = () => {
    const info = { host: 'vpn.test', port: 1, realm: 'vpn', scheme: 'basic' };
    const answer = proxy.authenticate({ ...info, url: 'https://secret.test/page' });
    return { answer, ...events.at(-1) };
  };
  const answered = ask();
  assert.equal(answered.id, VPN);
  assert.doesNotMatch(JSON.stringify(answered.details), /secret/);
  const authCredentials = { username: 'user', password: 'pass' };
  proxy.call(OTHER, 'answerAuth', [answered.details.requestId, { authCredentials: { username: 'x', password: 'y' } }]);
  proxy.call(VPN, 'answerAuth', [answered.details.requestId, { authCredentials }]);
  assert.deepEqual(await answered.answer, authCredentials);

  const refused = ask();
  proxy.call(VPN, 'answerAuth', [refused.details.requestId, { cancel: true }]);
  assert.equal(await refused.answer, null);
});

test('extensions hear about pages the proxy could not load', async () => {
  const errors = ({ events }) => events.filter(({ name }) => name === 'proxy.onProxyError');
  const vpn = setup();
  vpn.proxy.failed('ERR_PROXY_CONNECTION_FAILED');
  assert.deepEqual(errors(vpn), [], 'not without an extension proxy');
  await vpn.set(VPN, 'vpn.test');
  vpn.proxy.failed('ERR_NAME_NOT_RESOLVED');
  assert.deepEqual(errors(vpn), []);
  vpn.proxy.failed('ERR_PROXY_CONNECTION_FAILED');
  assert.deepEqual(errors(vpn)[0].details, { fatal: true, error: 'net::ERR_PROXY_CONNECTION_FAILED', details: '' });

  const saved = { extensionId: VPN, value: single({ host: 'vpn.test', port: 1 }) };
  const user = setup({ holders: [saved], userControlled: true });
  user.proxy.failed('ERR_PROXY_CONNECTION_FAILED');
  assert.deepEqual(errors(user), [], 'nor for the proxy the user set');
  assert.equal(user.proxy.controller, null, 'which no extension controls');
});

test('the extension in use hears every few seconds that something loads, without the address', async (t) => {
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  const heard = ({ events }) => events.filter(({ name }) => name === 'webRequest.onBeforeRequest');
  const vpn = setup();
  vpn.proxy.requested();
  assert.deepEqual(heard(vpn), [], 'not without an extension proxy');
  await vpn.set(OTHER, 'other.test');
  await vpn.set(VPN, 'vpn.test');
  for (const later of [0, 4999, 1, 4999]) {
    now += later;
    vpn.proxy.requested();
  }
  assert.deepEqual(
    heard(vpn).map(({ id, details }) => [id, details.url]),
    [
      [VPN, 'about:blank'],
      [VPN, 'about:blank'],
    ],
  );

  const saved = { extensionId: VPN, value: single({ host: 'vpn.test', port: 1 }) };
  const user = setup({ holders: [saved], userControlled: true });
  user.proxy.requested();
  assert.deepEqual(heard(user), [], 'nor for the proxy the user set');
});
