import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { finish, waitUntil } from '../helpers/interface-harness.mjs';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import tabs from '../../dist/main/tabs/tabs.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-background-media-')));
app.setPath('userData', profile);

// One second of silence, looped, so the page has media that keeps playing.
function silence() {
  const rate = 8000;
  const data = Buffer.alloc(rate * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
const sound = silence();
const server = http.createServer((request, response) => {
  if (request.url === '/silence.wav') {
    response.setHeader('Content-Type', 'audio/wav');
    response.end(sound);
    return;
  }
  response.setHeader('Content-Type', 'text/html');
  response.end(
    request.url.startsWith('/video')
      ? `<title>Video</title><audio id="media" src="/silence.wav" loop></audio>
         <script>media.play().catch(() => {});</script>`
      : `<title>Home</title><body style="margin:0"><a href="/video" style="display:block;height:200px">Video</a>`,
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
    manager = new tabs.TabManager({
      window: new BaseWindow({ show: true, width: 800, height: 600 }),
      session: session.fromPartition('background-media'),
      privateSession: session.fromPartition('private-background-media'),
      pagePreload: path.resolve('dist/preload/page-preload.js'),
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
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      onPeek() {},
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
      popupsAllowed: () => false,
      openLinksInBackground: () => true,
    });
    manager.setPageLayout({ x: 0, y: 0, width: 800, height: 600 });
    const homeId = manager.open(`${origin}/home`);
    const id = manager.open(`${origin}/video`, { activate: false });
    const page = manager.find(id).view.webContents;
    await waitUntil(() => page.getURL() === `${origin}/video` && !page.isLoading(), 'the background page to load');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.equal(await page.executeJavaScript('document.visibilityState'), 'hidden');
    assert.equal(await page.executeJavaScript('media.paused'), true, 'media waits while the tab was never shown');
    console.log('PASS: a page opened in a background tab keeps its media paused');

    manager.activate(id);
    await waitUntil(() => page.executeJavaScript('!media.paused'), 'the media to start once the tab is shown');
    console.log('PASS: the held media starts when the tab is first shown');

    // A middle click is the usual way here; Chromium would create that page from the visible one.
    manager.activate(homeId);
    const home = manager.active().view.webContents;
    await waitUntil(() => !home.isLoading(), 'the home page to load');
    await home.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => resolve(true)))');
    const count = manager.tabs.length;
    for (const type of ['mouseDown', 'mouseUp'])
      home.sendInputEvent({ type, button: 'middle', clickCount: 1, x: 100, y: 100 });
    await waitUntil(() => manager.tabs.length === count + 1, 'the link to open in a background tab');
    const behind = manager.tabs.at(-1);
    assert.equal(manager.active().id, homeId);
    const linked = behind.view.webContents;
    await waitUntil(() => linked.getURL() === `${origin}/video` && !linked.isLoading(), 'the linked page to load');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    // A page that believes it is on screen waits for frames that never come, and is built only once it is shown.
    assert.equal(await linked.executeJavaScript('document.visibilityState'), 'hidden');
    assert.equal(await linked.executeJavaScript('document.referrer'), `${origin}/home`);
    assert.equal(
      await linked.executeJavaScript('media.paused'),
      true,
      'media waits in a middle-clicked background tab',
    );
    console.log('PASS: a middle-clicked link in a background tab keeps its media paused');

    manager.activate(behind.id);
    await waitUntil(() => linked.executeJavaScript('!media.paused'), 'the media to start once that tab is shown');
    await linked.executeJavaScript('media.pause(); location.reload()');
    await waitUntil(() => !linked.isLoading(), 'the page to load again');
    await waitUntil(() => linked.executeJavaScript('!media.paused'), 'a later page in the shown tab to play at once');
    console.log('PASS: once shown, the tab plays its media, and so do later pages in it');

    manager.activate(homeId);
    await linked.executeJavaScript(`location.href = '/video?next'`);
    await waitUntil(
      () => linked.getURL() === `${origin}/video?next` && !linked.isLoading(),
      'the next page to load behind',
    );
    await waitUntil(() => linked.executeJavaScript('!media.paused'), 'a tab that played before to go on behind');
    console.log('PASS: a tab that was shown before plays its next page behind the current tab');
  }),
);
