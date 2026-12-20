import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-page-drag-')));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<title>Drag region test</title>
    <style>header { -webkit-app-region: drag; } .forced { -webkit-app-region: drag !important; }</style>
    <header><button id="home">home</button><span id="forced" class="forced">forced</span></header>`);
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
    const url = `http://127.0.0.1:${server.address().port}/`;
    const window = new BaseWindow({ show: false });
    tabManager = new tabs.TabManager({
      window,
      session: session.fromPartition('page-drag'),
      privateSession: session.fromPartition('private-page-drag'),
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
    const id = tabManager.open(url);
    const contents = tabManager.find(id).view.webContents;
    const regions = () =>
      contents.executeJavaScript(
        `['home', 'forced'].map((id) => getComputedStyle(document.getElementById(id)).getPropertyValue('-webkit-app-region')).concat(getComputedStyle(document.querySelector('header')).getPropertyValue('-webkit-app-region'))`,
      );
    await eventually(
      async () => !contents.isLoading() && (await regions()).every((region) => region === 'no-drag'),
      'page drag regions turned off',
    );
    assert.deepEqual(await regions(), ['no-drag', 'no-drag', 'no-drag']);

    console.log('PASS: page styles cannot turn tab content into a window drag area, even with !important');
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
