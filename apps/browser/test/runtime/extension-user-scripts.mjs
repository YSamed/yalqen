import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../dist/main/extensions/extension-bridge.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-user-scripts-')));
app.setPath('userData', path.join(profile, 'profile'));
const windows = [];
const deadline = setTimeout(() => app.exit(1), 30000);
// The page's CSP forbids eval and foreign scripts; Chrome's user scripts run anyway.
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Content-Security-Policy', "script-src 'self' 'unsafe-inline'");
  if (req.url.startsWith('/child')) {
    res.end(
      '<script>parent.postMessage({ main: window.mainMark, iso: document.documentElement.dataset.iso, limited: window.limitedMark }, "*")</script>',
    );
    return;
  }
  res.end(`<title>User scripts test page</title>
<script>window.atParse = { main: window.mainMark, iso: document.documentElement.dataset.iso, limited: window.limitedMark };
addEventListener('message', (event) => (window.child = event.data));</script>
<iframe src="http://localhost:${server.address().port}/child"></iframe>`);
});
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});
async function eventually(predicate) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 5000) throw Error('Extension user scripts test timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const WORKER = `chrome.scripting.registerContentScripts([
  { id: 'own', js: ['own.js'], matches: ['<all_urls>'], runAt: 'document_end' },
]).catch(() => {});`;

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/`;
    const source = path.join(profile, 'source');
    fs.mkdirSync(source);
    fs.writeFileSync(
      path.join(source, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'User scripts test',
        version: '1.0',
        permissions: ['userScripts', 'scripting', 'storage'],
        host_permissions: ['<all_urls>'],
        background: { service_worker: 'worker.js' },
      }),
    );
    fs.writeFileSync(path.join(source, 'worker.js'), WORKER);
    fs.writeFileSync(path.join(source, 'own.js'), 'document.documentElement.dataset.own = "yes";');
    fs.writeFileSync(path.join(source, 'page.html'), '<title>Extension page</title>');

    const browsing = session.fromPartition('persist:extension-user-scripts');
    let tab = null;
    new extensionBridge.ExtensionBridge(
      browsing,
      {
        isTab: (contents) => contents === tab?.webContents,
        viewType: (contents) => (contents === tab?.webContents ? 'TAB' : null),
        windowId: () => 1,
        isActive: () => true,
        windows: () => [{ id: 1, focused: true }],
      },
      path.resolve(import.meta.dirname, '../../dist/preload/extension-apis.js'),
    );
    const extension = await browsing.extensions.loadExtension(source);
    const limitedSource = path.join(profile, 'limited');
    fs.mkdirSync(limitedSource);
    fs.writeFileSync(
      path.join(limitedSource, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Limited user scripts test',
        version: '1.0',
        permissions: ['userScripts', 'scripting'],
        host_permissions: ['http://127.0.0.1/*'],
      }),
    );
    fs.writeFileSync(path.join(limitedSource, 'page.html'), '<title>Limited page</title>');
    const limited = await browsing.extensions.loadExtension(limitedSource);
    const limitedPage = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(limitedPage);
    await limitedPage.loadURL(`chrome-extension://${limited.id}/page.html`);
    await limitedPage.webContents.executeJavaScript(`chrome.userScripts.register([
      { id: 'everywhere', world: 'MAIN', allFrames: true, runAt: 'document_start', matches: ['<all_urls>'],
        js: [{ code: 'window.limitedMark = location.hostname;' }] },
    ])`);
    const page = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(page);
    await page.loadURL(`chrome-extension://${extension.id}/page.html`);
    const inWorker = (code) =>
      page.webContents.executeJavaScript(code).catch((error) => ({ error: String(error.message ?? error) }));
    const ok = async (code) => {
      const result = await inWorker(code);
      if (result && result.error) throw new Error(result.error);
      return result;
    };

    assert.equal(await ok(`typeof (self.browser || chrome).userScripts.register`), 'function');
    await ok(`chrome.userScripts.configureWorld({ csp: "script-src 'self' 'unsafe-eval'", messaging: true })`);
    assert.deepEqual(await ok('chrome.userScripts.getWorldConfigurations()'), [
      { csp: "script-src 'self' 'unsafe-eval'", messaging: true },
    ]);
    await ok(`chrome.userScripts.register([
      { id: 'inject', world: 'MAIN', allFrames: true, runAt: 'document_start', matches: ['<all_urls>'], js: [{ code: 'window.mainMark = location.pathname;' }] },
      { id: 'content', world: 'USER_SCRIPT', allFrames: true, runAt: 'document_start', matches: ['<all_urls>'],
        includeGlobs: ['*/page*', '*/child*'], js: [{ code: "document.documentElement.dataset.iso = 'yes';" }] },
    ])`);
    const duplicate = await inWorker(
      `chrome.userScripts.register([{ id: 'inject', matches: ['<all_urls>'], js: [{ code: '' }] }])`,
    );
    assert.match(duplicate.error, /Duplicate script ID 'inject'/);

    const scripts = await ok('chrome.userScripts.getScripts()');
    assert.deepEqual(
      scripts.map(({ id }) => id),
      ['inject', 'content'],
    );
    assert.deepEqual(
      (await ok(`chrome.userScripts.getScripts({ ids: ['content'] })`)).map(({ id }) => id),
      ['content'],
    );
    assert.deepEqual(
      (await ok('chrome.scripting.getRegisteredContentScripts()')).map(({ id }) => id),
      ['own'],
      'the extension saw the content scripts behind its user scripts',
    );

    tab = new BrowserWindow({
      show: false,
      webPreferences: { session: browsing, sandbox: true, contextIsolation: true },
    });
    windows.push(tab);
    const visit = async (url) => {
      await tab.loadURL(url);
      await eventually(() => tab.webContents.executeJavaScript('!!window.child'));
      return JSON.parse(
        await tab.webContents.executeJavaScript(
          'JSON.stringify({ atParse: window.atParse, child: window.child, own: document.documentElement.dataset.own })',
        ),
      );
    };
    assert.deepEqual(await visit(`${base}page`), {
      atParse: { main: '/page', iso: 'yes', limited: '127.0.0.1' },
      child: { main: '/child', iso: 'yes' },
      own: 'yes',
    });
    assert.deepEqual(
      (await visit(`${base}other`)).atParse,
      { main: '/other', limited: '127.0.0.1' },
      'includeGlobs did not hold back the script',
    );

    await ok('chrome.scripting.unregisterContentScripts()');
    assert.deepEqual((await ok('chrome.userScripts.getScripts()')).length, 2);
    assert.equal(
      (await visit(`${base}page`)).atParse.main,
      '/page',
      'scripting.unregisterContentScripts() dropped a user script',
    );

    await ok(`chrome.userScripts.update([{ id: 'inject', js: [{ code: 'window.mainMark = "updated";' }] }])`);
    assert.equal((await visit(`${base}page`)).atParse.main, 'updated');
    const missing = await inWorker(`chrome.userScripts.update([{ id: 'nope', runAt: 'document_end' }])`);
    assert.match(missing.error, /does not exist/);

    const executed = await ok(
      `chrome.userScripts.execute({ target: { tabId: ${tab.webContents.id} }, world: 'MAIN', js: [{ code: 'document.title = "ran"; 41 + 1' }] })`,
    );
    assert.equal(executed[0].result, 42);
    assert.equal(tab.webContents.getTitle(), 'ran');

    await ok(`chrome.userScripts.unregister({ ids: ['inject'] })`);
    assert.deepEqual((await visit(`${base}page`)).atParse, { iso: 'yes', limited: '127.0.0.1' });
    await ok('chrome.userScripts.unregister()');
    assert.deepEqual(await ok('chrome.userScripts.getScripts()'), []);
    assert.deepEqual((await visit(`${base}page`)).atParse, { limited: '127.0.0.1' });
    assert.deepEqual(fs.readdirSync(path.join(source, 'yalqen-user-scripts')), [], 'stale script files were kept');

    console.log('PASS: chrome.userScripts registers MAIN and USER_SCRIPT scripts at document_start in all frames');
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
