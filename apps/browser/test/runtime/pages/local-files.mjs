import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, protocol } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import sessions from '../../../dist/main/app/sessions.js';
import localFiles from '../../../dist/main/privacy/local-files.js';
import { localPageGate } from '../../../dist/main/pages/local-page-gate.js';
import { LOCAL_SCHEME } from '../../../dist/main/pages/local-page-store.js';

protocol.registerSchemesAsPrivileged([
  {
    scheme: LOCAL_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-local-files-'));
app.setPath('userData', path.join(root, 'profile'));
localFiles.isolateLocalPages();
const deadline = setTimeout(() => app.exit(1), 60_000);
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
const secretImage = write('private/secret.png', fs.readFileSync('resources/icon-512.png'));
const read = `fetch(${JSON.stringify(secret)}).then((response) => response.text())`;
write('page/style.css', 'body { color: rgb(1, 2, 3) }');
write('page/script.js', 'window.scriptRan = true');
write('page/module.mjs', 'window.moduleRan = "module";');
write('page/worker.js', `${read}.then(postMessage, () => postMessage('blocked'))`);
write(
  'page/child.html',
  `<script>${read}.then((text) => parent.postMessage(text, '*'), () => parent.postMessage('blocked', '*'))</script>`,
);
write('page/image.png', fs.readFileSync('resources/icon-512.png'));
const page = write(
  'page/index.html',
  '<!doctype html><link rel="stylesheet" href="style.css"><script src="script.js"></script><script type="module" src="module.mjs"></script><img src="image.png"><p>Local page</p>',
);
const siblingA = write('page/a.html', '<!doctype html><p>a</p>');
const siblingB = write('page/b.html', '<!doctype html><p>b</p>');
const readme = write('page/README', 'plain readme');
const notes = write('page/data.json', '{"ok":true}');
const mark = `document.documentElement.setAttribute('ran', location.protocol)`;
const xhtml = `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>x</p><script>${mark}</script></body></html>`;
const padding = `<!--${'x'.repeat(2000)}-->`;
write('page/framed.html', `<!doctype html><script>${mark}</script>`);
const isolatedDocuments = [
  write('page/ssi.shtml', `<!-- note --><script>${mark}</script>`),
  write('page/strict.xht', xhtml),
  write('page/root.xml', `<?xml version="1.0"?>${xhtml}`),
];
// Chromium renders these as documents, but no name or first bytes give them away.
const scriptlessDocuments = [
  write('page/comment.xml', `<!-- note -->${xhtml}`),
  write('page/padded.xml', `<?xml version="1.0"?>${padding}${xhtml}`),
  write('page/padded.rss', `<?xml version="1.0"?>${padding}${xhtml}`),
  write('page/nested.xml', `<?xml version="1.0"?><r><script xmlns="http://www.w3.org/1999/xhtml">${mark}</script></r>`),
  write(
    'page/frame.xml',
    '<?xml version="1.0"?><r><iframe xmlns="http://www.w3.org/1999/xhtml" src="framed.html"/></r>',
  ),
];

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
  const fileImage = (address) =>
    soon(new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve('loaded');
      image.onerror = () => resolve('blocked');
      image.src = address;
    }));
  return {
    fetch: await soon(${read}),
    ownResource: await soon(fetch(new URL('style.css', document.baseURI)).then((response) => response.text())),
    fileImage: await fileImage(${JSON.stringify(secretImage)}),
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
      // Mirror main.ts: one onBeforeRequest listener per session that answers the
      // local document redirect first and otherwise falls through to the threat guard.
      const threatBlocked = () => false;
      session.webRequest.onBeforeRequest((details, callback) =>
        callback(localPageGate(details, true, threatBlocked(details))),
      );
      await window.loadURL(page);
      const run = (script) => window.webContents.executeJavaScript(script, true);
      assert.ok(window.webContents.getURL().startsWith('yalqen-local://'));
      assert.match(new URL(window.webContents.getURL()).host, /^[0-9a-f-]{36}\.doc$/);
      assert.deepEqual(
        await run(
          '[getComputedStyle(document.body).color, window.scriptRan, window.moduleRan, document.images[0].naturalWidth]',
        ),
        ['rgb(1, 2, 3)', true, 'module', 512],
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
      // A CORS-mode image or stylesheet must fail to load, or it would come back
      // untainted and readable.
      assert.deepEqual(
        await run(`(async () => {
          const load = (element) =>
            new Promise((resolve) => {
              element.onload = () => resolve(element);
              element.onerror = () => resolve(null);
              setTimeout(resolve, 2000, null);
            });
          const image = new Image();
          image.crossOrigin = 'anonymous';
          image.src = 'image.png';
          let pixels = 'blocked';
          if (await load(image)) {
            const context = document.createElement('canvas').getContext('2d');
            context.drawImage(image, 0, 0);
            try { context.getImageData(0, 0, 1, 1); pixels = 'read'; } catch {}
          }
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.crossOrigin = 'anonymous';
          link.href = 'style.css';
          document.head.append(link);
          let rules = 'blocked';
          if (await load(link)) {
            try { link.sheet.cssRules; rules = 'read'; } catch {}
          }
          return [pixels, rules];
        })()`),
        ['blocked', 'blocked'],
      );
      // Fragment links and relative History API calls resolve against the document
      // origin, not the resource origin.
      assert.deepEqual(
        await run(`(() => {
          const link = document.createElement('a');
          link.href = '#part';
          link.textContent = 'part';
          document.body.append(link);
          link.click();
          const fragment = location.hash;
          const page = location.href;
          history.pushState({}, '', 'pushed-state');
          const pushed = location.pathname.endsWith('pushed-state');
          history.replaceState({}, '', page);
          return [fragment, pushed, page.includes('.doc/')];
        })()`),
        ['#part', true, true],
      );
      const found = await run(PROBE);
      for (const [way, result] of Object.entries(found)) assert.equal(result, 'blocked', way);

      // Another origin in the same session cannot read the document or its resources.
      const documentAddress = window.webContents.getURL();
      const foreign = new BrowserWindow({ show: false, webPreferences: { session, sandbox: true } });
      await foreign.loadURL('data:text/html,<p>foreign</p>');
      const resourceAddress = documentAddress.replace('.doc/index.html', '.res/image.png');
      assert.deepEqual(
        await foreign.webContents.executeJavaScript(
          `Promise.all(${JSON.stringify([documentAddress, resourceAddress])}.map((address) =>
            fetch(address).then((response) => (response.ok ? 'read' : 'blocked'), () => 'blocked')))`,
          true,
        ),
        ['blocked', 'blocked'],
      );
      foreign.destroy();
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

      // Two local documents in the same directory have different origins: storage is
      // not shared and a page cannot open a sibling and read it.
      await window.loadURL(siblingA);
      await run(`localStorage.setItem('shared', 'a')`);
      await window.loadURL(siblingB);
      assert.equal(await run(`localStorage.getItem('shared')`), null);
      const siblingRead = await run(`(async () => {
        const opened = open('a.html');
        await new Promise((resolve) => setTimeout(resolve, 500));
        try { return opened.document.body.innerText; } catch { return 'blocked'; }
      })()`);
      assert.equal(siblingRead, 'blocked');

      // Non-document local files keep the native file: viewer they had before.
      await window.loadURL(notes);
      assert.ok(window.webContents.getURL().startsWith('file:'));
      assert.equal(await run(`document.body.innerText.includes('"ok":true')`), true);
      await window.loadURL(readme);
      assert.ok(window.webContents.getURL().startsWith('file:'));
      assert.equal(await run(`document.body.innerText.includes('plain readme')`), true);

      // executeJavaScript ignores the page policy, so look for the mark the page's own script leaves.
      const marks = () =>
        Promise.all(
          window.webContents.mainFrame.framesInSubtree.map((frame) =>
            frame.executeJavaScript(`document.documentElement.getAttribute('ran')`),
          ),
        );
      for (const address of isolatedDocuments) {
        await window.loadURL(address);
        assert.deepEqual(await marks(), ['yalqen-local:'], address);
      }
      for (const address of scriptlessDocuments) {
        await window.loadURL(address);
        assert.ok(window.webContents.getURL().startsWith('file:'), address);
        assert.ok(
          (await marks()).every((ran) => ran === null),
          address,
        );
      }
      window.destroy();
    }
    console.log('PASS: local pages load their own images, styles and scripts but cannot read other local files');
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
