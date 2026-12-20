import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, nativeImage, nativeTheme, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-page-color-theme-')));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30000);

const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<style>
    html { background: #ffffff }
    @media (prefers-color-scheme: dark) { html { background: #101820 } }
  </style>`);
});

let tabManager;
async function eventually(predicate, label) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > 8000) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    nativeTheme.themeSource = 'dark';
    const window = new BaseWindow({ show: false, width: 800, height: 600 });
    tabManager = new tabs.TabManager({
      window,
      session: session.fromPartition('page-color-theme'),
      privateSession: session.fromPartition('private-page-color-theme'),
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
    const tone = (id) => {
      const color = tabManager.snapshotFor(id)?.pageColor;
      return color ? (parseInt(color.slice(1, 3), 16) > 128 ? 'light' : 'dark') : null;
    };

    // A hidden window has no surface to capture, so the page reports its own background as the screenshot.
    const open = (address) => {
      const id = tabManager.open(address);
      const contents = tabManager.find(id).view.webContents;
      contents.capturePage = async ({ width, height }) => {
        const color = await contents.executeJavaScript('getComputedStyle(document.documentElement).backgroundColor');
        const [red, green, blue] = color.match(/\d+/g).map(Number);
        const bitmap = Buffer.alloc(width * height * 4);
        for (let at = 0; at < bitmap.length; at += 4) bitmap.set([blue, green, red, 255], at);
        return nativeImage.createFromBitmap(bitmap, { width, height });
      };
      return id;
    };

    const background = open(`${url}/background`);
    await eventually(() => tone(background) === 'dark', 'the first tab reads a dark page');
    const active = open(`${url}/active`);
    await eventually(() => tone(active) === 'dark', 'the second tab reads a dark page');
    // Lets the samples scheduled by the page load finish, so only the theme change can update the color.
    await new Promise((resolve) => setTimeout(resolve, 1800));

    nativeTheme.themeSource = 'light';
    tabManager.refreshPageColors();
    await eventually(() => tone(active) === 'light', 'the active tab follows the light theme');
    assert.equal(tone(background), null);
    tabManager.activate(background);
    await eventually(() => tone(background) === 'light', 'the background tab follows once activated');

    console.log('PASS: the toolbar color follows a page that repaints for a new theme, without a reload');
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
