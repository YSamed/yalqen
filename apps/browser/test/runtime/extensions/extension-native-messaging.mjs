import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../../dist/main/extensions/extension-bridge.js';

// Skipped before Electron starts: quitting a few milliseconds after ready crashed Electron on Windows CI (0xC0000005).
if (process.platform === 'win32') {
  console.log('SKIP: native messaging runtime test uses a shebang host');
  process.exit(0);
}
const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-native-messaging-')));
const userData = path.join(profile, 'profile');
app.setPath('userData', userData);
const windows = [];
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

// Talks like KeePassXC's proxy: length-prefixed JSON on stdio, origin as the first argument.
const HOST = `#!/usr/bin/env node
let pending = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= 4 && pending.length >= 4 + pending.readUInt32LE(0)) {
    const length = pending.readUInt32LE(0);
    const message = JSON.parse(pending.subarray(4, 4 + length).toString());
    pending = pending.subarray(4 + length);
    if (message.quit) process.exit(0);
    const body = Buffer.from(JSON.stringify({ echo: message, origin: process.argv[2] }));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([header, body]));
  }
});
`;

// KeePassXC-Browser reads the browser namespace, which Electron defines next to chrome.
const WORKER = `const webext = self.browser || self.chrome;
chrome.runtime.onMessage.addListener((_message, _sender, reply) => {
  const port = webext.runtime.connectNative('test.keepass');
  port.onMessage.addListener((message) => {
    reply({ message });
    port.disconnect();
  });
  port.postMessage({ action: 'get-databasehash' });
  return true;
});`;

const PAGE_CHECK = `new Promise((resolve) => {
  const port = chrome.runtime.connectNative('test.keepass');
  const messages = [];
  port.onMessage.addListener((message) => {
    messages.push(message);
    if (messages.length === 1) port.postMessage({ quit: true });
  });
  port.onDisconnect.addListener(() => resolve({ messages, error: chrome.runtime.lastError?.message ?? null }));
  port.postMessage({ action: 'change-public-keys' });
})`;

app
  .whenReady()
  .then(async () => {
    const source = path.join(profile, 'source');
    fs.mkdirSync(source);
    fs.writeFileSync(
      path.join(source, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Native messaging test',
        version: '1.0',
        permissions: ['nativeMessaging'],
        background: { service_worker: 'worker.js' },
      }),
    );
    fs.writeFileSync(path.join(source, 'worker.js'), WORKER);
    fs.writeFileSync(path.join(source, 'page.html'), '<title>Extension page</title>');

    const browsing = session.fromPartition('persist:extension-native-messaging');
    new extensionBridge.ExtensionBridge(
      browsing,
      { isTab: () => false, viewType: () => null, windows: () => [] },
      path.resolve(import.meta.dirname, '../../../dist/preload/extension-apis.js'),
    );
    const extension = await browsing.extensions.loadExtension(source);

    const hostScript = path.join(profile, 'host.mjs');
    fs.writeFileSync(hostScript, HOST, { mode: 0o755 });
    const hosts = path.join(userData, 'NativeMessagingHosts');
    fs.mkdirSync(hosts, { recursive: true });
    fs.writeFileSync(
      path.join(hosts, 'test.keepass.json'),
      JSON.stringify({
        name: 'test.keepass',
        type: 'stdio',
        path: hostScript,
        allowed_origins: [`chrome-extension://${extension.id}/`],
      }),
    );

    const page = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(page);
    await page.loadURL(`chrome-extension://${extension.id}/page.html`);
    const origin = `chrome-extension://${extension.id}/`;

    const fromPage = await page.webContents.executeJavaScript(PAGE_CHECK);
    assert.deepEqual(fromPage, {
      messages: [{ echo: { action: 'change-public-keys' }, origin }],
      error: 'Native host has exited.',
    });

    const once = await page.webContents.executeJavaScript(`chrome.runtime.sendNativeMessage('test.keepass', { n: 1 })`);
    assert.deepEqual(once, { echo: { n: 1 }, origin });

    const missing = await page.webContents.executeJavaScript(`new Promise((resolve) => {
      const port = chrome.runtime.connectNative('test.missing');
      port.onDisconnect.addListener(() => resolve(chrome.runtime.lastError?.message ?? null));
    })`);
    assert.equal(missing, 'Specified native messaging host not found.');

    const fromWorker = await page.webContents.executeJavaScript('chrome.runtime.sendMessage({})');
    assert.deepEqual(fromWorker, { message: { echo: { action: 'get-databasehash' }, origin } });

    console.log('PASS: extension pages and workers reach a native messaging host');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  for (const w of windows) if (!w.isDestroyed()) w.destroy();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
