import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../../dist/main/extensions/extension-bridge.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-tabs-control-')));
app.setPath('userData', path.join(profile, 'profile'));
const windows = [];
const deadline = setTimeout(() => app.exit(1), 30000);
const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>Tab controls test page</title>');
});
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});
async function eventually(predicate) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 5000) throw Error('Extension tabs control test timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const WORKER = `const seen = [];
chrome.tabs.onCreated.addListener((tab) => seen.push('created:' + tab.id));
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => seen.push('activated:' + tabId + ':' + windowId));
chrome.runtime.onMessage.addListener((_message, _sender, reply) => reply(seen));`;

function writeExtension(name, permissions) {
  const source = path.join(profile, name);
  fs.mkdirSync(source);
  fs.writeFileSync(
    path.join(source, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name,
      version: '1.0',
      permissions,
      background: { service_worker: 'worker.js' },
      options_ui: { page: 'options.html' },
    }),
  );
  fs.writeFileSync(path.join(source, 'worker.js'), WORKER);
  fs.writeFileSync(path.join(source, 'page.html'), '<title>Extension page</title>');
  fs.writeFileSync(path.join(source, 'options.html'), '<title>Options</title>');
  return source;
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/`;
    const browsing = session.fromPartition('persist:extension-tabs-control');
    const strip = [];
    const state = new Map();
    let active = null;
    const newTab = async (url) => {
      const window = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
      windows.push(window);
      strip.push(window.webContents);
      state.set(window.webContents, { pinned: false, muted: false });
      if (url) await window.loadURL(url);
      return window.webContents;
    };
    const bridge = new extensionBridge.ExtensionBridge(
      browsing,
      {
        open: (url, makeActive) => {
          const window = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
          windows.push(window);
          strip.push(window.webContents);
          state.set(window.webContents, { pinned: false, muted: false });
          if (makeActive) active = window.webContents;
          if (url) window.loadURL(url).catch(() => {});
          return window.webContents;
        },
        close: () => false,
        isTab: (contents) => strip.includes(contents),
        viewType: (contents) => (strip.includes(contents) ? 'TAB' : null),
        windowId: (contents) => (strip.includes(contents) ? 1 : -1),
        isActive: (contents) => contents === active,
        windows: () => [{ id: 1, focused: true }],
        tabControl: (contents) => {
          if (!strip.includes(contents)) return null;
          const tab = state.get(contents);
          return {
            index: strip.indexOf(contents),
            pinned: tab.pinned,
            muted: tab.muted,
            activate: () => (active = contents),
            move: (index) => {
              strip.splice(strip.indexOf(contents), 1);
              strip.splice(Math.min(index, strip.length), 0, contents);
            },
            duplicate: () => null,
            discard: () => false,
            setPinned: (pinned) => (tab.pinned = pinned),
            setMuted: (muted) => (tab.muted = muted),
          };
        },
      },
      path.resolve(import.meta.dirname, '../../../dist/preload/extension-apis.js'),
    );
    const capturing = await browsing.extensions.loadExtension(writeExtension('capturing', ['tabs', 'activeTab']));
    const plain = await browsing.extensions.loadExtension(writeExtension('plain', ['tabs']));

    const first = await newTab(`${base}first`);
    const second = await newTab(`${base}second`);
    active = first;

    const page = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(page);
    await page.loadURL(`chrome-extension://${capturing.id}/page.html`);
    const run = (code) => page.webContents.executeJavaScript(code);
    const ask = () => run('chrome.runtime.sendMessage({})');
    await ask();

    const got = await run(`chrome.tabs.get(${second.id})`);
    assert.equal(got.index, 1);
    assert.equal(got.url, `${base}second`);
    await assert.rejects(run('chrome.tabs.get(999999)'), /No tab with id: 999999/);

    const updated = await run(`chrome.tabs.update(${second.id}, { active: true, pinned: true, muted: true })`);
    assert.equal(active, second);
    assert.deepEqual([updated.active, updated.pinned, updated.mutedInfo.muted], [true, true, true]);
    await run(`chrome.tabs.update(${first.id}, { url: '${base}moved-to' })`);
    await eventually(() => first.getURL() === `${base}moved-to`);
    await assert.rejects(run(`chrome.tabs.update(${first.id}, { url: 'file:///etc/hosts' })`), /Cannot open file/);

    const moved = await run(`chrome.tabs.move([${second.id}, ${first.id}], { index: 0 })`);
    assert.deepEqual(
      moved.map((tab) => tab.id),
      [second.id, first.id],
    );
    assert.deepEqual(
      strip.map((contents) => contents.id),
      [second.id, first.id],
    );

    await run(`chrome.tabs.highlight({ tabs: 1 })`);
    assert.equal(active, first);
    await assert.rejects(run(`chrome.tabs.duplicate(${first.id})`), /Cannot duplicate/);

    await run(`chrome.tabs.update(${first.id}, { url: '${base}back' })`);
    await eventually(() => first.getURL() === `${base}back`);
    await run(`chrome.tabs.goBack(${first.id})`);
    await eventually(() => first.getURL() === `${base}moved-to`);

    const shot = await run(`chrome.tabs.captureVisibleTab({ format: 'png' })`);
    assert.match(shot, /^data:image\/png;base64,/);
    const plainPage = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(plainPage);
    await plainPage.loadURL(`chrome-extension://${plain.id}/page.html`);
    await assert.rejects(
      plainPage.webContents.executeJavaScript('chrome.tabs.captureVisibleTab()'),
      /'<all_urls>' or 'activeTab' permission is required/,
    );

    const before = strip.length;
    await run('chrome.runtime.openOptionsPage()');
    assert.equal(strip.length, before + 1);
    const options = strip.at(-1);
    assert.equal(active, options);
    await eventually(() => options.getURL() === `chrome-extension://${capturing.id}/options.html`);
    active = first;
    await run('chrome.runtime.openOptionsPage()');
    assert.equal(strip.length, before + 1, 'a second openOptionsPage opened another tab');
    assert.equal(active, options);

    const third = await newTab(`${base}third`);
    await eventually(async () => (await ask()).includes(`created:${third.id}`));
    bridge.tabsChanged(1, third);
    bridge.tabsChanged(1, third);
    await eventually(async () => (await ask()).includes(`activated:${third.id}:1`));
    assert.equal((await ask()).filter((item) => item === `activated:${third.id}:1`).length, 1);

    console.log(
      'PASS: extension tabs get/update/move/highlight/goBack/captureVisibleTab, openOptionsPage and tab events',
    );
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
