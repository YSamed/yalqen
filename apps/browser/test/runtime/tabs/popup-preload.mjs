import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-popup-preload-')));
app.setPath('userData', path.join(root, 'profile'));
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const pagePreload = path.join(root, 'page-preload.js');
fs.writeFileSync(
  pagePreload,
  `console.log('preload ' + location.href + ' dark=' + process.argv.includes(${JSON.stringify(tabs.DARK_START_ARG)}));`,
);

const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>Popup</title>');
});

const preloadRuns = [];
app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', ({ message }) => {
    if (message.startsWith('preload ')) preloadRuns.push(message);
  });
});

let tabManager;
async function eventually(predicate, label, limit = 8000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > limit) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const peeks = [];
    tabManager = new tabs.TabManager({
      window: new BaseWindow({ show: false }),
      session: session.fromPartition('popup-preload'),
      privateSession: session.fromPartition('private-popup-preload'),
      pagePreload,
      darkStart: () => true,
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
      onPeek: (url) => peeks.push(url),
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
      popupsAllowed: () => true,
    });
    const opener = `http://127.0.0.1:${port}/opener`;
    const id = tabManager.open(opener);
    await eventually(() => tabManager.snapshotFor(id)?.loading === false, 'the opener page', 20_000);
    await eventually(() => preloadRuns.includes(`preload ${opener} dark=true`), 'the preload in the opener tab');
    const contents = tabManager.find(id).view.webContents;

    for (const target of [`http://127.0.0.1:${port}/same-site`, `http://localhost:${port}/cross-site`]) {
      const count = tabManager.tabs.length;
      // window.open returns null when the handler denies it and opens a plain tab instead.
      assert.equal(await contents.executeJavaScript(`!!window.open(${JSON.stringify(target)})`, true), true);
      assert.equal(tabManager.tabs.length, count + 1);
      await eventually(
        () => preloadRuns.includes(`preload ${target} dark=true`),
        `the preload in a popup to ${target}`,
      );
    }
    assert.deepEqual(peeks, []);

    console.log('PASS: pages opened with window.open run the tab preload with its dark start argument');
  })
  .then(() => app.quit())
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
registerBeforeQuit(() => {
  clearTimeout(deadline);
  tabManager?.destroyAll();
  server.close();
});
registerWillQuit(() => removeDirectory(root));
