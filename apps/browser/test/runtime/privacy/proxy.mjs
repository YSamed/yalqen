import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session, webContents } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import answers from '../../../dist/main/address-bar/answers.js';
import browserFetchModule from '../../../dist/main/app/browser-fetch.js';
import adblock from '../../../dist/main/privacy/adblock.js';
import proxyModule from '../../../dist/main/privacy/proxy.js';
import lists from '../../../dist/main/privacy/threat-lists.js';

const { ProxyControl, ProxySwitch } = proxyModule;
const { browserFetch } = browserFetchModule;
const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-proxy-')));
app.setPath('userData', path.join(profile, 'profile'));
const deadline = setTimeout(() => app.exit(1), 40000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

// .invalid never resolves, so a page that loads proves the proxy looked the name up, not this computer.
const SITE_HOST = 'yalqen-proxy-test.invalid';
const SITE = `http://${SITE_HOST}/`;

const httpRequests = [];
// Only the test page's requests: Chromium may send its own background requests through the proxy as well.
const siteRequests = () => httpRequests.filter((url) => url.startsWith(SITE));
const httpProxy = http.createServer((request, response) => {
  httpRequests.push(request.url);
  response.setHeader('Content-Type', 'text/html');
  response.end('<p>via http proxy</p>');
});
// Refuses every tunnel, so the browser's own downloads need no network here, and one that works went around the proxy.
let tunnels = [];
httpProxy.on('connect', (request, socket) => {
  tunnels.push(request.url);
  socket.on('error', () => {});
  socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
});
async function assertProxied(name, hosts, download) {
  tunnels = [];
  await download();
  for (const host of hosts) assert.ok(tunnels.includes(`${host}:443`), `${name}: ${host} is reached through the proxy`);
}

// A SOCKS5 proxy that records the address it was asked for, then answers as the site itself.
const socksTargets = [];
const socksProxy = net.createServer((socket) => {
  let stage = 'greeting';
  let buffer = Buffer.alloc(0);
  socket.on('error', () => {});
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (stage === 'greeting' && buffer.length >= 2 && buffer.length >= 2 + buffer[1]) {
      buffer = buffer.subarray(2 + buffer[1]);
      socket.write(Buffer.from([5, 0]));
      stage = 'request';
    }
    if (stage === 'request' && buffer.length >= 5) {
      const type = buffer[3];
      const size = type === 3 ? 5 + buffer[4] + 2 : type === 1 ? 10 : 22;
      if (buffer.length < size) return;
      socksTargets.push(type === 3 ? buffer.subarray(5, 5 + buffer[4]).toString() : `address type ${type}`);
      buffer = buffer.subarray(size);
      socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
      stage = 'http';
    }
    if (stage === 'http' && buffer.includes('\r\n\r\n')) {
      stage = 'done';
      const body = '<p>via socks proxy</p>';
      socket.end(
        `HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
      );
    }
  });
});

const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function closedPort() {
  const server = net.createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function eventually(predicate, label) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 8000) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

function iceCandidates(contents) {
  return contents.executeJavaScript(`new Promise(async (resolve) => {
    const peer = new RTCPeerConnection({ iceServers: [] });
    const found = [];
    const done = () => { peer.close(); resolve(found); };
    peer.onicecandidate = (event) => (event.candidate ? found.push(event.candidate.candidate) : done());
    peer.createDataChannel('leak-test');
    await peer.setLocalDescription(await peer.createOffer());
    setTimeout(done, 5000);
  })`);
}

const pageText = (contents) => contents.executeJavaScript('document.body.textContent');
let window;

app
  .whenReady()
  .then(async () => {
    const httpPort = await listen(httpProxy);
    const socksPort = await listen(socksProxy);
    const deadPort = await closedPort();
    const socks = { enabled: true, scheme: 'socks5', host: '127.0.0.1', port: socksPort };
    const control = new ProxyControl(
      { ...socks, enabled: false },
      { contents: () => webContents.getAllWebContents(), proxySwitch: new ProxySwitch(app.commandLine) },
    );
    control.addSession(session.defaultSession);
    app.on('session-created', (created) => control.addSession(created));
    app.on('web-contents-created', (_event, contents) => control.addContents(contents));
    const before = session.fromPartition('proxy-before');
    assert.equal(await before.resolveProxy(SITE), 'DIRECT', 'nothing changes while the setting is off');

    // Turned on while running, then a new space opens its session and loads at once: no moment without the proxy.
    control.apply(socks);
    const browsing = session.fromPartition('proxy-test');
    assert.equal(await browsing.resolveProxy(SITE), `SOCKS5 127.0.0.1:${socksPort}`);
    window = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    const contents = window.webContents;
    await eventually(
      async () => (await before.resolveProxy(SITE)) === `SOCKS5 127.0.0.1:${socksPort}`,
      'the session that was already open follows',
    );

    assert.equal(contents.getWebRTCIPHandlingPolicy(), 'disable_non_proxied_udp');
    await contents.loadURL(SITE);
    assert.equal(await pageText(contents), 'via socks proxy');
    // Chromium's own background requests, such as a component update check, go through the proxy too, so the
    // proxy can see other site names. What matters is that the page's host arrives by name and nothing by address.
    assert.deepEqual(
      socksTargets.filter((target) => target === SITE_HOST),
      [SITE_HOST],
      'the SOCKS5 proxy gets the site name',
    );
    assert.deepEqual(
      socksTargets.filter((target) => target.startsWith('address type')),
      [],
      'the SOCKS5 proxy never gets an address in place of a name',
    );
    assert.deepEqual(await iceCandidates(contents), [], 'WebRTC finds no address to share');

    control.apply({ ...socks, scheme: 'http', port: httpPort });
    await eventually(
      async () => (await browsing.resolveProxy(SITE)) === `PROXY 127.0.0.1:${httpPort}`,
      'the HTTP proxy is used',
    );
    await contents.loadURL(SITE);
    assert.equal(await pageText(contents), 'via http proxy');
    assert.deepEqual(siteRequests(), [SITE]);

    await eventually(
      async () => (await session.defaultSession.resolveProxy(SITE)) === `PROXY 127.0.0.1:${httpPort}`,
      "the session for the browser's own downloads follows",
    );
    await assertProxied('threat lists', ['hole.cert.pl', 'raw.githubusercontent.com'], async () => {
      const threatLists = new lists.LocalThreatLists(
        profile,
        () => true,
        () => {},
        browserFetch,
      );
      await threatLists.update(true);
      assert.equal(threatLists.view().failed, true);
    });
    await assertProxied('exchange rates', ['api.frankfurter.dev'], async () => {
      const rates = new answers.ExchangeRates({ endpoint: answers.RATES_ENDPOINT, send: browserFetch });
      rates.refresh(() => {});
      await eventually(() => tunnels.length > 0, 'the exchange rates are asked for');
    });
    await assertProxied('ad blocker lists', ['raw.githubusercontent.com', 'filters.adtidy.org'], async () => {
      const blocker = new adblock.AdBlocker([], path.join(profile, 'filters.bin'));
      blocker.setEnabled(true);
      await blocker.whenReady();
      blocker.destroy();
    });

    control.apply({ ...socks, scheme: 'http', port: deadPort });
    await eventually(
      async () => (await browsing.resolveProxy(SITE)) === `PROXY 127.0.0.1:${deadPort}`,
      'the dead proxy is used',
    );
    const failed = await contents.loadURL(SITE).then(
      () => null,
      (error) => error,
    );
    assert.equal(failed?.errno, -130, 'ERR_PROXY_CONNECTION_FAILED, not a direct attempt');
    assert.deepEqual(siteRequests(), [SITE]);

    control.apply({ ...socks, enabled: false });
    await eventually(
      async () => !(await browsing.resolveProxy(SITE)).includes('127.0.0.1'),
      'the system settings are back',
    );
    assert.equal(contents.getWebRTCIPHandlingPolicy(), 'default');
    await contents.loadURL('data:text/html,<p>off</p>');
    assert.ok((await iceCandidates(contents)).length > 0, 'WebRTC finds addresses again once the proxy is off');
    console.log('PASS: tabs and downloads use only the proxy, names are looked up by it, and WebRTC stays inside it');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  window?.destroy();
  httpProxy.close();
  socksProxy.close();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
