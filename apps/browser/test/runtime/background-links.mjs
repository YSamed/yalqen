import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { finish, waitUntil } from '../helpers/interface-harness.mjs';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import tabs from '../../dist/main/tabs/tabs.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-background-links-')));
app.setPath('userData', profile);
const pagePreload = path.join(profile, 'page-preload.js');
fs.writeFileSync(pagePreload, '');

const server = http.createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html');
  response.end(
    request.url === '/site'
      ? `<title>Site</title><body style="margin:0"><a href="/linked" style="display:block;height:200px">Link</a>`
      : '<title>Linked</title>',
  );
});
const deadline = setTimeout(() => app.exit(1), 40_000);
let manager;
registerBeforeQuit(() => {
  clearTimeout(deadline);
  manager?.destroyAll();
  server.close();
});
registerWillQuit(() => removeDirectory(profile));

finish(
  app.whenReady().then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    let background = false;
    manager = new tabs.TabManager({
      window: new BaseWindow({ show: true, width: 800, height: 600 }),
      session: session.fromPartition('background-links'),
      privateSession: session.fromPartition('private-background-links'),
      pagePreload,
      closed: [],
      isBookmarked: () => false,
      hasCertificateException: () => false,
      agentScope: () => false,
      upgradeHttp: () => null,
      onChange() {},
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => false,
      pinnedTabsStayHome: () => false,
      openLinksInBackground: () => background,
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      onPeek() {},
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
      popupsAllowed: () => false,
    });
    manager.setPageLayout({ x: 0, y: 0, width: 800, height: 600 });
    const siteId = manager.open(`${origin}/site`);
    const site = manager.active().view.webContents;
    site.setBackgroundThrottling(false);
    await waitUntil(() => site.getURL() === `${origin}/site` && !site.isLoading(), 'the site to load');

    // Input reaches the page only once it has drawn a frame, and a hidden window may never draw one.
    await site.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => resolve(true)))');

    const middleClick = async () => {
      const count = manager.tabs.length;
      for (const type of ['mouseDown', 'mouseUp']) {
        site.sendInputEvent({ type, button: 'middle', clickCount: 1, x: 100, y: 100 });
      }
      await waitUntil(() => manager.tabs.length === count + 1, 'the link to open in a new tab');
      return manager.tabs.at(-1);
    };

    const foreground = await middleClick();
    assert.equal(manager.active().id, foreground.id);

    manager.activate(siteId);
    background = true;
    const behind = await middleClick();
    assert.equal(manager.active().id, siteId);
    assert.notEqual(behind.id, siteId);
    const linked = behind.view.webContents;
    await waitUntil(() => linked.getURL() === `${origin}/linked`, 'the background tab to load its link');

    console.log(
      'PASS: a middle-clicked link opens in front by default and behind the current tab when the setting is on',
    );
  }),
);
