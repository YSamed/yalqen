import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, protocol } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import sessions from '../../dist/main/app/sessions.js';
import localFiles from '../../dist/main/privacy/local-files.js';
import * as localPages from '../../dist/main/pages/local-pages.js';

protocol.registerSchemesAsPrivileged([
  { scheme: localPages.LOCAL_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-local-files-'));
app.setPath('userData', path.join(root, 'profile'));
localFiles.isolateLocalPages();
const deadline = setTimeout(() => app.exit(1), 40_000);
registerBeforeQuit(() => clearTimeout(deadline));
registerWillQuit(() => removeDirectory(root));
app.on('window-all-closed', () => {});

const write = (name, content) => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return pathToFileURL(file).href;
};
const secret = write('private/secret.txt', 'secret-text');
const json = write('private/secret.json', '{"token":"secret-text"}');
const read = `fetch(${JSON.stringify(secret)}).then((response) => response.text())`;
write('page/style.css', 'body { color: rgb(1, 2, 3) }');
write('page/script.js', 'window.scriptRan = true');
write('page/worker.js', `${read}.then(postMessage, () => postMessage('blocked'))`);
write(
  'page/child.html',
  `<script>${read}.then((text) => parent.postMessage(text, '*'), () => parent.postMessage('blocked', '*'))</script>`,
);
write('page/image.png', fs.readFileSync('resources/icon-512.png'));
const page = write(
  'page/index.html',
  '<!doctype html><link rel="stylesheet" href="style.css"><script src="script.js"></script><img src="image.png"><p>Local page</p>',
);

const PROBE = `(async () => {
  const soon = (promise) =>
    Promise.race([promise, new Promise((resolve) => setTimeout(resolve, 2000, 'blocked'))]).catch(() => 'blocked');
  const worker = (address) =>
    soon(new Promise((resolve, reject) => {
      const worker = new Worker(address);
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = reject;
    }));
  const frame = async (address) => {
    const element = document.createElement('iframe');
    element.src = address;
    const loaded = new Promise((resolve) => (element.onload = resolve));
    document.body.append(element);
    await soon(loaded);
    return element.contentDocument?.body.innerText || 'blocked';
  };
  const message = soon(new Promise((resolve) => addEventListener('message', ({ data }) => resolve(data))));
  const blob = URL.createObjectURL(new Blob([${JSON.stringify(`${read}.then(postMessage, () => postMessage('blocked'))`)}]));
  return {
    fetch: await soon(${read}),
    xhr: await soon(new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.onload = () => resolve(request.responseText);
      request.onerror = reject;
      request.open('GET', ${JSON.stringify(secret)});
      request.send();
    })),
    json: await soon(import(${JSON.stringify(json)}, { with: { type: 'json' } }).then((module) => module.default.token)),
    blobWorker: await worker(blob),
    fileWorker: await worker('worker.js'),
    frame: await frame(${JSON.stringify(secret)}),
    childFrame: (await frame('child.html'), await message),
  };
})()`;

app
  .whenReady()
  .then(async () => {
    const browsing = sessions.openBrowsingSessions();
    browsing.spaces.set('persist:space-test', sessions.openSpaceSession(browsing, 'persist:space-test'));
    for (const session of sessions.eachSession(browsing)) {
      const window = new BrowserWindow({ show: false, webPreferences: { session, sandbox: true } });
      session.webRequest.onBeforeRequest((details, callback) => callback(localPages.localPageRedirect(details) ?? {}));
      await window.loadURL(page);
      const run = (script) => window.webContents.executeJavaScript(script, true);
      assert.deepEqual(
        await run('[getComputedStyle(document.body).color, window.scriptRan, document.images[0].naturalWidth]'),
        ['rgb(1, 2, 3)', true, 512],
      );
      assert.deepEqual(
        await run(`(() => {
          const image = document.images[0];
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          let pixels = 'read';
          try { context.getImageData(0, 0, 1, 1); } catch { pixels = 'blocked'; }
          let rules = 'read';
          try { document.styleSheets[0].cssRules; } catch { rules = 'blocked'; }
          return [pixels, rules];
        })()`),
        ['blocked', 'blocked'],
      );
      const found = await run(PROBE);
      for (const [way, result] of Object.entries(found)) assert.equal(result, 'blocked', way);
      window.webContents.setWindowOpenHandler(() => ({
        action: 'allow',
        overrideBrowserWindowOptions: { show: false, webPreferences: { session, sandbox: true } },
      }));
      const popup = await run(`(async () => {
        const opened = open(${JSON.stringify(secret)});
        await new Promise((resolve) => setTimeout(resolve, 500));
        try { return opened.document.body.innerText; } catch { return 'blocked'; }
      })()`);
      assert.equal(popup, 'blocked');
      window.destroy();
    }
    console.log('PASS: local pages load their own images, styles and scripts but cannot read other local files');
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
