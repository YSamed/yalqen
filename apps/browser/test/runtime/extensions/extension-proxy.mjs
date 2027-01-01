import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session, webContents } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../../dist/main/extensions/extension-bridge.js';
import browserFetch from '../../../dist/main/app/browser-fetch.js';
import extensionProxy from '../../../dist/main/extensions/extension-proxy.js';
import proxyModule from '../../../dist/main/privacy/proxy.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-proxy-')));
app.setPath('userData', path.join(profile, 'profile'));
const windows = [];
const deadline = setTimeout(() => app.exit(1), 40000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

// .invalid never resolves, so a page that loads proves it went through the proxy.
const SITE = 'http://yalqen-extension-proxy.invalid/';
const EXPECTED = `Basic ${Buffer.from('user:right').toString('base64')}`;
let refused = 0;
let served = 0;
const server = http.createServer((request, response) => {
  if (request.headers['proxy-authorization'] !== EXPECTED) {
    refused += 1;
    response.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="vpn"' });
    response.end();
    return;
  }
  served += 1;
  response.writeHead(200, { 'Content-Type': 'text/html' });
  response.end('<title>through the proxy</title>');
});

const WORKER = `let password = 'right';
const seen = [];
const errors = [];
let requests = 0;
chrome.webRequest.onBeforeRequest.addListener(() => void (requests += 1), { urls: ['<all_urls>'] });
chrome.proxy.onProxyError.addListener((details) => errors.push(details));
chrome.webRequest.onAuthRequired.addListener((details, callback) => {
  seen.push(details);
  setTimeout(() => callback({ authCredentials: { username: 'user', password } }), 10);
}, { urls: ['<all_urls>'] }, ['asyncBlocking']);
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.password) password = message.password;
  reply(message.requests ? requests : message.errors ? errors : seen);
});`;

function writeExtension(name, permissions, worker) {
  const source = path.join(profile, name);
  fs.mkdirSync(source);
  const manifest = {
    manifest_version: 3,
    name,
    version: '1.0',
    permissions,
    host_permissions: ['https://*/', 'http://*/', 'ftp://*/', 'wss://*/', 'ws://*/'],
    background: { service_worker: 'worker.js' },
  };
  fs.writeFileSync(path.join(source, 'manifest.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(source, 'worker.js'), worker);
  fs.writeFileSync(path.join(source, 'page.html'), '<title>Extension page</title>');
  return source;
}

async function eventually(check) {
  for (let tries = 0; tries < 50; tries++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`Timed out: ${check}`);
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const browsing = session.fromPartition('persist:extension-proxy');
    const off = { enabled: false, scheme: 'socks5', host: '127.0.0.1', port: 9 };
    const control = new proxyModule.ProxyControl(off, { contents: () => webContents.getAllWebContents() });
    control.addSession(browsing);
    browsing.webRequest.onBeforeRequest((_details, callback) => {
      bridge.proxy.requested();
      callback({});
    });
    app.on('web-contents-created', (_event, contents) => control.addContents(contents));
    const bridge = new extensionBridge.ExtensionBridge(
      browsing,
      {
        open: () => null,
        close: () => false,
        closeSidePanel: () => {},
        isTab: () => false,
        viewType: () => null,
        windowId: () => -1,
        isActive: () => false,
        windows: () => [{ id: 1, focused: true }],
      },
      path.resolve(import.meta.dirname, '../../../dist/preload/extension-apis.js'),
    );
    const store = new extensionProxy.ExtensionProxyStore(profile);
    const saved = () => new extensionProxy.ExtensionProxyStore(profile);
    bridge.proxy.attach({
      store,
      userControlled: () => control.userControlled(),
      apply: (config) => control.applyExtension(config),
      retryPages() {},
    });
    app.on('login', (event, _contents, { url }, info, callback) => {
      if (!info.isProxy) return;
      event.preventDefault();
      void bridge.proxy
        .authenticate({ ...info, url })
        .then((credentials) => (credentials ? callback(credentials.username, credentials.password) : callback()));
    });

    const open = async (source) => {
      const { id } = await browsing.extensions.loadExtension(source);
      const page = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
      windows.push(page);
      await page.loadURL(`chrome-extension://${id}/page.html`);
      return (code) =>
        page.webContents.executeJavaScript(`Promise.resolve(${code}).catch((error) => 'error: ' + error.message)`);
    };
    const vpn = await open(writeExtension('vpn', ['proxy', 'webRequest', 'webRequestAuthProvider'], WORKER));
    const other = await open(writeExtension('other', ['proxy'], ''));
    const plain = await open(writeExtension('plain', [], ''));
    const tab = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(tab);
    const load = async (page) => {
      const address = `${SITE}${page}`;
      return tab.loadURL(address).then(
        () => tab.getTitle(),
        (error) => error.code,
      );
    };
    const level = async (run) => (await run('chrome.proxy.settings.get({})')).levelOfControl;
    const set = (value) => `chrome.proxy.settings.set(${JSON.stringify({ value, scope: 'regular' })})`;
    const fixed = {
      mode: 'fixed_servers',
      rules: { singleProxy: { scheme: 'http', host: '127.0.0.1', port }, bypassList: ['<local>', '*.example.com'] },
    };

    // Proton VPN asks for what it already has, and only opens its sign-in page when the answer is yes.
    const asks = (run, query) => run(`chrome.permissions.request(${JSON.stringify(query)})`);
    const origins = ['http://*/*', 'https://*/*', 'ftp://*/*', 'ws://*/*', 'wss://*/*', 'https://account.proton.me/*'];
    const listed = { permissions: ['proxy'], origins };
    assert.equal(await vpn(`chrome.permissions.contains(${JSON.stringify(listed)})`), true);
    assert.equal(await asks(vpn, listed), true);
    assert.equal(await asks(plain, { origins: ['https://example.com/*'] }), true);
    assert.notEqual(await asks(plain, { permissions: ['geolocation'] }), true, 'nothing new is granted silently');

    assert.equal(await plain('typeof chrome.proxy'), 'undefined');
    assert.equal(await level(vpn), 'controllable_by_this_extension');
    assert.equal(await load('before'), 'ERR_NAME_NOT_RESOLVED', 'nothing goes through the proxy yet');

    const blocking = { mode: 'fixed_servers', rules: { singleProxy: { scheme: 'https', host: 'localhost', port: 9 } } };
    await vpn(set(blocking));
    assert.equal(await load('starting'), 'ERR_NAME_NOT_RESOLVED', 'a VPN that starts does not stop pages');
    await vpn('chrome.proxy.settings.clear({})');
    assert.equal(await load('started'), 'ERR_NAME_NOT_RESOLVED');

    await vpn('chrome.runtime.sendMessage({ password: "wrong" })');
    await vpn(set(fixed));
    assert.notEqual(await load('wrong'), 'through the proxy');
    assert.equal(served, 0);
    assert.ok(refused <= 4, `a refused password is not tried forever (${refused})`);

    await vpn('chrome.runtime.sendMessage({ password: "right" })');
    await vpn(set(fixed));
    assert.equal(await load('fixed'), 'through the proxy', 'the extension answers the proxy with its credentials');
    const [details] = await vpn('chrome.runtime.sendMessage({})');
    assert.equal(details.isProxy, true);
    assert.deepEqual(details.challenger, { host: '127.0.0.1', port });
    assert.equal(await level(vpn), 'controlled_by_this_extension');
    assert.equal(await level(other), 'controlled_by_other_extensions');
    assert.equal(tab.webContents.getWebRTCIPHandlingPolicy(), 'disable_non_proxied_udp');
    assert.match(await browsing.resolveProxy('https://www.example.com/'), /^DIRECT$/, 'the bypass list is kept');

    assert.ok((await vpn('chrome.runtime.sendMessage({ requests: true })')) > 0, 'a VPN hears that pages load');

    control.addSession(session.defaultSession);
    browserFetch.onProxyLogin((info) => bridge.proxy.authenticate({ ...info, url: 'browser' }));
    const fetched = await Promise.all([1, 2, 3, 4, 5].map((page) => browserFetch.appFetch(`${SITE}browser-${page}`)));
    assert.deepEqual(
      fetched.map(({ status }) => status),
      [200, 200, 200, 200, 200],
      'requests of the browser itself get through too',
    );

    await vpn(set({ mode: 'fixed_servers', rules: { singleProxy: { scheme: 'http', host: '127.0.0.1', port: 9 } } }));
    const early = browserFetch.appFetch(`${SITE}early`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await vpn(set(fixed));
    assert.equal((await early).status, 200, 'also one made while the VPN points nowhere for a moment');

    bridge.proxy.failed('ERR_PROXY_CONNECTION_FAILED');
    await eventually(async () => (await vpn('chrome.runtime.sendMessage({ errors: true })')).length > 0);
    assert.deepEqual(await vpn('chrome.runtime.sendMessage({ errors: true })'), [
      { fatal: true, error: 'net::ERR_PROXY_CONNECTION_FAILED', details: '' },
    ]);
    assert.equal(await vpn('chrome.extension.isAllowedIncognitoAccess()'), true);
    assert.equal(await plain('chrome.extension.isAllowedIncognitoAccess()'), false);

    const data = `function FindProxyForURL(url, host) { return host === 'direct.invalid' ? 'DIRECT' : 'PROXY 127.0.0.1:${port}'; }`;
    await vpn(set({ mode: 'pac_script', pacScript: { data } }));
    assert.equal(await browsing.resolveProxy('http://direct.invalid/'), 'DIRECT');
    assert.equal(await load('pac'), 'through the proxy');

    assert.match(await vpn(set({ mode: 'fixed_servers', rules: { singleProxy: { host: 'a;b' } } })), /^error: /);
    assert.equal(await level(vpn), 'controlled_by_this_extension', 'a wrong value leaves the route in place');

    control.apply({ ...off, enabled: true });
    assert.equal(await level(vpn), 'not_controllable', 'the setting of the user comes first');
    assert.match(await vpn(set(fixed)), /^error: /);
    control.apply(off);

    const [{ extensionId }] = saved().holders;
    assert.equal(saved().config.mode, 'pac_script', 'the route is kept for the next start');
    await vpn('chrome.proxy.settings.clear({})');
    assert.deepEqual(saved().holders, []);
    assert.equal(await level(vpn), 'controllable_by_this_extension');
    assert.match(await browsing.resolveProxy(SITE), /^PROXY/, 'the route stays until a next one could have been set');
    await vpn(set(fixed));
    await new Promise((resolve) => setTimeout(resolve, 2500));
    assert.match(await browsing.resolveProxy(SITE), /^PROXY/, 'a next one in time leaves no gap');
    await vpn('chrome.proxy.settings.clear({})');
    await eventually(async () => (await browsing.resolveProxy(SITE)) === 'DIRECT');
    assert.equal(await load('after'), 'ERR_NAME_NOT_RESOLVED');
    assert.equal(tab.webContents.getWebRTCIPHandlingPolicy(), 'default');

    await vpn(set(fixed));
    browsing.extensions.removeExtension(extensionId);
    assert.match(await browsing.resolveProxy(SITE), /^PROXY/, 'an extension that reloads keeps its route');
    bridge.proxy.releaseUnloaded();
    await eventually(async () => (await browsing.resolveProxy(SITE)) === 'DIRECT');
    assert.deepEqual(saved().holders, []);

    console.log('PASS: extension proxy');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  server.close();
  for (const w of windows) if (!w.isDestroyed()) w.destroy();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
