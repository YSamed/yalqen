import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import devRenderer from '../../../dist/main/app/dev-renderer.js';
import interfacePages from '../../../dist/main/pages/interface-pages.js';
import internalPages from '../../../dist/main/pages/internal-pages.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-interface-scheme-'));
app.setPath('userData', profile);
internalPages.registerInternalScheme();
// A loopback address counts as secure, so the icon needs an ordinary host name to be mixed content.
app.commandLine.appendSwitch('host-resolver-rules', 'MAP icons.example 127.0.0.1');
const deadline = setTimeout(() => app.exit(1), 40_000);
const icon = fs.readFileSync('resources/icon-512.png');
const icons = http.createServer((_request, response) => response.end(icon));
registerBeforeQuit(() => {
  clearTimeout(deadline);
  icons.close();
});
registerWillQuit(() => removeDirectory(profile));

app.on('window-all-closed', () => {});

const PAGES = {
  index: 'preload',
  chat: 'preload',
  command: 'command-preload',
  find: 'find-preload',
  confirm: 'confirm-preload',
  'autofill-picker': 'autofill-picker-preload',
  import: 'import-preload',
  peek: 'peek-preload',
};

app
  .whenReady()
  .then(async () => {
    const renderer = path.resolve('dist/renderer');
    interfacePages.serveInterface(session.defaultSession, renderer);
    await new Promise((resolve) => icons.listen(0, '127.0.0.1', resolve));
    let window;
    for (const [name, preload] of Object.entries(PAGES)) {
      window?.destroy();
      window = new BrowserWindow({
        show: false,
        webPreferences: { preload: path.resolve(`dist/preload/${preload}.js`), sandbox: true, contextIsolation: true },
      });
      const blocked = [];
      window.webContents.on('console-message', ({ message }) => {
        if (/CORS|MIME|Content Security Policy|Failed to load|Mixed Content/i.test(message)) blocked.push(message);
      });
      await devRenderer.loadRenderer(window.webContents, path.join(renderer, `${name}.html`), { lang: 'en' });
      const loaded = await window.webContents.executeJavaScript(`(async () => ({
        origin: location.origin,
        styled: document.styleSheets.length > 0 && [...document.styleSheets].every((sheet) => sheet.cssRules.length > 0),
        script: await import(document.querySelector('script[type=module]').src).then(() => true, String),
      }))()`);
      assert.deepEqual(blocked, [], name);
      assert.equal(loaded.origin, 'yalqen://interface', name);
      assert.ok(loaded.styled, `${name} has its styles`);
      assert.equal(loaded.script, true, name);
    }

    // Site icons of http pages are loaded by the interface itself.
    await devRenderer.loadRenderer(window.webContents, path.join(renderer, 'command.html'), { lang: 'en' });
    const iconWidth = await window.webContents.executeJavaScript(`new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(image.naturalWidth);
      image.onerror = () => resolve(0);
      image.src = 'http://icons.example:${icons.address().port}/favicon.png';
    })`);
    assert.equal(iconWidth, 512);
    window.destroy();

    const page = new BrowserWindow({ show: false, webPreferences: { partition: 'browsing', sandbox: true } });
    await assert.rejects(page.loadURL(`${interfacePages.INTERFACE_URL}index.html`));
    page.destroy();
    console.log('Interface scheme passed');
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
