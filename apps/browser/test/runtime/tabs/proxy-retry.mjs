import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-proxy-retry-')));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

// .invalid never resolves, so only the proxy can answer for it.
const SITE = 'http://yalqen-proxy-retry.invalid/';
const requests = [];
const proxy = http.createServer((request, response) => {
  requests.push(`${request.method} ${request.url}`);
  response.setHeader('Content-Type', 'text/html');
  response.end('<title>loaded</title><form method="post" action="/sent"><input name="text" value="typed"></form>');
});
// Takes connections and never says a word, like a VPN server that is out of order.
const held = new Set();
let refusing = false;
const silent = net.createServer((socket) => {
  socket.on('error', () => {});
  if (refusing) return void socket.destroy();
  held.add(socket);
  socket.on('close', () => held.delete(socket));
});
const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

let tabManager;
async function eventually(predicate, label) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 5000) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

app
  .whenReady()
  .then(async () => {
    const working = `http://127.0.0.1:${await listen(proxy)}`;
    const hanging = `https://127.0.0.1:${await listen(silent)}`;
    const blocking = 'https://localhost:9';
    const browsing = session.fromPartition('proxy-retry');
    let source = 'extension';
    // A new session can still load directly for a moment after setProxy() resolves.
    const route = async (proxyRules) => {
      await browsing.setProxy({ mode: 'fixed_servers', proxyRules });
      const port = new URL(proxyRules).port;
      await eventually(async () => (await browsing.resolveProxy(SITE)).endsWith(`:${port}`), `the route to ${port}`);
    };
    tabManager = new tabs.TabManager({
      window: new BaseWindow({ show: false }),
      session: browsing,
      privateSession: session.fromPartition('private-proxy-retry'),
      closed: [],
      pageTheme: '',
      proxySource: () => source,
      certificateToken: () => null,
      isBookmarked: () => false,
      hasCertificateException: () => false,
      agentScope: () => false,
      upgradeHttp: () => null,
      onChange() {},
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => false,
      pinnedTabsStayHome: () => false,
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
    });
    const open = (page) => {
      const tab = tabManager.find(tabManager.open(`${SITE}${page}`));
      return { tab, contents: tab.view.webContents };
    };
    // Asked from the outside: a script sent to a page that is being replaced never answers.
    const loaded = ({ tab, contents }) => !tab.failed && !contents.isLoading() && contents.getTitle() === 'loaded';
    const shown = async (page, text) =>
      (await page.contents.executeJavaScript('document.body.textContent')).includes(text);
    const settled = ({ tab, contents }) => tab.failed && !contents.isLoading();

    await route(blocking);
    const failed = open('failed');
    await eventually(() => settled(failed), 'the page fails on the dead proxy');
    await route(working);
    tabManager.retryAfterProxyChange();
    await eventually(() => loaded(failed), 'the failed page loads');
    assert.equal(failed.tab.proxyFailures, 0);

    await route(blocking);
    await failed.contents.executeJavaScript('document.forms[0].submit()', true);
    await eventually(() => settled(failed), 'the form fails on the dead proxy');
    await route(working);
    tabManager.retryAfterProxyChange();
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(
      requests.filter((request) => request.includes('/sent')),
      [],
      'a form is never sent again without the user',
    );

    await route(hanging);
    const dropped = open('dropped');
    await eventually(() => held.size > 0, 'the page is connecting');
    await route(working);
    await browsing.closeAllConnections();
    tabManager.retryAfterProxyChange();
    await eventually(() => loaded(dropped), 'a page dropped while connecting loads');

    await route(blocking);
    const stuck = open('stuck');
    for (let failures = 1; failures <= 4; failures++) {
      await eventually(() => settled(stuck) && stuck.tab.proxyFailures === failures, `failure ${failures}`);
      tabManager.retryAfterProxyChange();
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(stuck.tab.proxyFailures, 4, 'a page that keeps failing waits for the user');

    await route(hanging);
    held.clear();
    const slow = open('slow');
    await eventually(() => held.size > 0, 'the slow page is connecting');
    source = 'system';
    refusing = true;
    for (const socket of held) socket.destroy();
    await eventually(() => settled(slow), 'the slow page fails');
    await eventually(() => shown(slow, 'VPN'), 'a late error still names the extension whose proxy failed');

    console.log('PASS: pages that a proxy kept from loading come back with the next route');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  tabManager?.destroyAll();
  for (const socket of held) socket.destroy();
  silent.close();
  proxy.close();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
