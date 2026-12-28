import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, nativeImage, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import { sendMouse } from '../helpers/interface-harness.mjs';
import tabs from '../../dist/main/tabs/tabs.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-page-color-recheck-')));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30000);

// The page has its own dark mode button, which neither navigates nor scrolls.
const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<style>html { background: #ffffff } button { position: fixed; inset: 0; width: 100% }</style>
    <button onclick="document.documentElement.style.background = '#101820'">Dark</button>`);
});

let tabManager;
async function eventually(predicate, label) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > 12000) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const window = new BaseWindow({ show: true, width: 800, height: 600 });
    tabManager = new tabs.TabManager({
      window,
      session: session.fromPartition('page-color-recheck'),
      privateSession: session.fromPartition('private-page-color-recheck'),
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
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
    });
    tabManager.setPageLayout({ x: 0, y: 0, width: 800, height: 600 });

    const id = tabManager.open(`http://127.0.0.1:${server.address().port}`);
    const contents = tabManager.find(id).view.webContents;
    contents.setBackgroundThrottling(false);
    // The page reports its own background as the screenshot, so the test does not depend on what the compositor drew.
    contents.capturePage = async ({ width, height }) => {
      const color = await contents.executeJavaScript('getComputedStyle(document.documentElement).backgroundColor');
      const [red, green, blue] = color.match(/\d+/g).map(Number);
      const bitmap = Buffer.alloc(width * height * 4);
      for (let at = 0; at < bitmap.length; at += 4) bitmap.set([blue, green, red, 255], at);
      return nativeImage.createFromBitmap(bitmap, { width, height });
    };
    const color = () => tabManager.snapshotFor(id)?.pageColor;

    await eventually(() => color() === '#ffffff', 'the load samples read the white page');
    // The load samples end before the click, so only the click can bring the new color.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    // Input reaches the page only once it has drawn a frame.
    await contents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => resolve(true)))');
    for (const type of ['mouseDown', 'mouseUp']) await sendMouse(contents, type, { x: 400, y: 300 });
    await eventually(() => color() === '#101820', 'the toolbar follows the page after a click repaints it');

    console.log('PASS: the toolbar color catches up with a page that a click repaints, without a scroll');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  tabManager?.destroyAll();
  server.close();
});

registerWillQuit(() => removeDirectory(profile));
