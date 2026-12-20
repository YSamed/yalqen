import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-page-full-screen-')));
app.setPath('userData', path.join(profile, 'profile'));
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>Full screen</title><p>Video</p>');
});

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
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const page = `http://127.0.0.1:${server.address().port}/`;
    const window = new BaseWindow({ show: false, width: 1200, height: 800 });
    tabManager = new tabs.TabManager({
      window,
      session: session.fromPartition('page-full-screen'),
      privateSession: session.fromPartition('private-page-full-screen'),
      closed: [],
      isBookmarked: () => false,
      hasCertificateException: () => false,
      agentScope: () => false,
      upgradeHttp: () => null,
      onChange() {},
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => false,
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
    });
    tabManager.setPageLayout({ x: 100, y: 50, width: 1000, height: 700 }, 0);
    tabManager.setPageRadius(12);
    const open = async (name) => {
      const id = tabManager.open(page + name);
      await eventually(
        () => tabManager.snapshotFor(id)?.url === page + name && !tabManager.snapshotFor(id).loading,
        name,
      );
      return id;
    };
    const video = await open('video');
    const other = await open('other');
    // The event alone, so the test does not take over the screen.
    const emit = (id, event) => tabManager.find(id).view.webContents.emit(event, {});

    tabManager.activate(video);
    emit(video, 'enter-html-full-screen');
    assert.equal(tabManager.activePageFullScreen, true);
    tabManager.activate(other);
    assert.equal(tabManager.activePageFullScreen, false, 'another tab shows the sidebar');
    tabManager.activate(video);
    assert.equal(tabManager.activePageFullScreen, true, 'the video still fills the window after coming back');

    tabManager.activate(other);
    emit(other, 'enter-html-full-screen');
    tabManager.activate(video);
    emit(video, 'leave-html-full-screen');
    assert.equal(tabManager.activePageFullScreen, false);
    tabManager.activate(other);
    assert.equal(tabManager.activePageFullScreen, true, 'each tab keeps its own full screen state');
    tabManager.close(other);
    await eventually(() => !tabManager.activePageFullScreen, 'the closed page gives the window back');
    console.log('PASS: a full screen page fills the window again after a visit to another tab');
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

registerWillQuit(async () => {
  await removeDirectory(profile);
});
