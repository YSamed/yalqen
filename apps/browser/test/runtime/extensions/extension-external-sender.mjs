import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../../dist/main/extensions/extension-bridge.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-external-')));
app.setPath('userData', path.join(profile, 'profile'));
const windows = [];
const server = http.createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end('<title>site</title>');
});
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const WORKER = `chrome.runtime.onMessageExternal.addListener((_message, sender, reply) => {
  setTimeout(() => reply({ url: sender.url, origin: sender.origin, tabUrl: sender.tab ? sender.tab.url : null }), 10);
  return true;
});`;

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, resolve));
    const site = `http://localhost:${server.address().port}`;
    const source = path.join(profile, 'source');
    fs.mkdirSync(source);
    fs.writeFileSync(
      path.join(source, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'External sender test',
        version: '1.0',
        background: { service_worker: 'worker.js' },
        externally_connectable: { matches: ['http://localhost/*'] },
      }),
    );
    fs.writeFileSync(path.join(source, 'worker.js'), WORKER);
    fs.writeFileSync(path.join(source, 'panel.html'), `<title>Panel</title><iframe src="${site}/framed"></iframe>`);

    const browsing = session.fromPartition('persist:extension-external-sender');
    new extensionBridge.ExtensionBridge(
      browsing,
      {
        open: () => null,
        close: () => false,
        isTab: () => false,
        viewType: () => null,
        windowId: () => 1,
        isActive: () => false,
        windows: () => [],
        openAction() {},
        openActionPopup: () => 'no-window',
        openSidePanel: () => null,
        closeSidePanel() {},
        sidePanelOpen: () => false,
      },
      path.resolve(import.meta.dirname, '../../../dist/preload/extension-apis.js'),
    );
    const extension = await browsing.extensions.loadExtension(source);
    const ask = (frame) => frame.executeJavaScript(`chrome.runtime.sendMessage('${extension.id}', {})`);

    const page = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(page);
    await page.loadURL(`${site}/page`);
    assert.deepEqual(await ask(page.webContents.mainFrame), {
      url: `${site}/page`,
      origin: site,
      tabUrl: `${site}/page`,
    });

    const panel = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(panel);
    await panel.loadURL(`chrome-extension://${extension.id}/panel.html`);
    const start = Date.now();
    while (panel.webContents.mainFrame.frames[0]?.url !== `${site}/framed`) {
      if (Date.now() - start > 5000) throw Error('Panel frame did not load');
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.deepEqual(await ask(panel.webContents.mainFrame.frames[0]), {
      url: `${site}/framed`,
      origin: site,
      tabUrl: null,
    });
    console.log('PASS: external messages keep the tab of a page and drop the extension page around a panel frame');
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
