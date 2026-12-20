import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../../dist/main/extensions/extension-bridge.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-priority-two-')));
app.setPath('userData', path.join(profile, 'profile'));
const windows = [];
const deadline = setTimeout(() => app.exit(1), 30000);
const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>Extension test page</title>');
});
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});
async function eventually(predicate) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 5000) throw Error('Extension priority two test timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const WORKER = `const seen = [];
chrome.debugger.onEvent.addListener((source, method) => {
  if (method === 'Page.frameNavigated') seen.push('event:' + source.tabId);
});
chrome.debugger.onDetach.addListener((source, reason) => seen.push('detach:' + source.tabId + ':' + reason));
chrome.tabGroups.onCreated.addListener((group) => seen.push('group-created:' + group.title));
chrome.tabGroups.onRemoved.addListener((group) => seen.push('group-removed:' + group.title));
chrome.omnibox.setDefaultSuggestion({ description: 'Search notes for <match>%s</match>' });
chrome.omnibox.onInputStarted.addListener(() => seen.push('started'));
chrome.omnibox.onInputChanged.addListener((text, suggest) => {
  seen.push('changed:' + text);
  suggest([{ content: text + ' one', description: 'First <dim>&amp; best</dim>' }, { content: 'two', description: 'Second' }]);
});
chrome.omnibox.onInputEntered.addListener((text, disposition) => seen.push('entered:' + text + ':' + disposition));
chrome.omnibox.onInputCancelled.addListener(() => seen.push('cancelled'));
chrome.runtime.onMessage.addListener((_message, _sender, reply) => reply(seen));`;

function writeExtension(name, manifest, worker = WORKER) {
  const source = path.join(profile, name);
  fs.mkdirSync(source);
  fs.writeFileSync(
    path.join(source, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name,
      version: '1.0',
      background: { service_worker: 'worker.js' },
      ...manifest,
    }),
  );
  fs.writeFileSync(path.join(source, 'worker.js'), worker);
  fs.writeFileSync(path.join(source, 'page.html'), '<title>Extension page</title>');
  fs.writeFileSync(path.join(source, 'newtab.html'), '<title>Custom new tab</title>');
  return source;
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/`;
    const browsing = session.fromPartition('persist:extension-priority-two');
    const strip = [];
    const state = new Map();
    const collapsed = new Set();
    const groupList = () =>
      [...new Set(strip.map((contents) => state.get(contents).group).filter(Boolean))].map((name) => ({
        name,
        collapsed: collapsed.has(name),
      }));
    let bridge;
    const changed = () => bridge.tabsChanged(1, strip[0] ?? null);
    bridge = new extensionBridge.ExtensionBridge(
      browsing,
      {
        open: () => null,
        close: () => false,
        isTab: (contents) => strip.includes(contents),
        viewType: (contents) => (strip.includes(contents) ? 'TAB' : null),
        windowId: (contents) => (strip.includes(contents) ? 1 : -1),
        isActive: (contents) => contents === strip[0],
        windows: () => [{ id: 1, focused: true }],
        tabControl: (contents) => {
          if (!strip.includes(contents)) return null;
          const tab = state.get(contents);
          return {
            index: strip.indexOf(contents),
            pinned: false,
            muted: false,
            group: tab.group,
            setGroup: (name) => {
              tab.group = name;
              changed();
              return true;
            },
            activate() {},
            move() {},
            duplicate: () => null,
            discard: () => false,
            setPinned() {},
            setMuted() {},
          };
        },
        groupControl: (windowId) =>
          windowId !== 1
            ? null
            : {
                list: groupList,
                newName: (base) => {
                  const taken = new Set(groupList().map(({ name }) => name));
                  for (let n = 1; ; n++)
                    if (!taken.has(n === 1 ? base : `${base} ${n}`)) return n === 1 ? base : `${base} ${n}`;
                },
                rename: (name, next) => {
                  for (const tab of state.values()) if (tab.group === name) tab.group = next;
                  changed();
                  return true;
                },
                setCollapsed: (name, value) => {
                  if (value) collapsed.add(name);
                  else collapsed.delete(name);
                  changed();
                },
              },
      },
      path.resolve(import.meta.dirname, '../../../dist/preload/extension-apis.js'),
    );
    // Yalqen's pages carry a preload in Electron's isolated world, which a debugger session must not reach.
    const pagePreload = path.join(profile, 'page-preload.js');
    fs.writeFileSync(pagePreload, "globalThis.preloadSecret = require('electron').ipcRenderer;");
    const newTab = async (url) => {
      const window = new BrowserWindow({
        show: false,
        webPreferences: { session: browsing, preload: pagePreload, sandbox: true, contextIsolation: true },
      });
      windows.push(window);
      strip.push(window.webContents);
      state.set(window.webContents, { group: null });
      await window.loadURL(url);
      return window.webContents;
    };
    const first = await newTab(`${base}first`);
    const second = await newTab(`${base}second`);
    changed();

    assert.equal(bridge.newTabOverride(), null);
    const extension = await browsing.extensions.loadExtension(
      writeExtension('main', {
        permissions: ['debugger', 'tabGroups', 'tabs'],
        omnibox: { keyword: 'notes' },
        chrome_url_overrides: { newtab: 'newtab.html' },
      }),
    );
    const other = await browsing.extensions.loadExtension(writeExtension('other', { permissions: ['debugger'] }, ''));
    assert.equal(bridge.newTabOverride(), `chrome-extension://${extension.id}/newtab.html`);

    const page = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(page);
    await page.loadURL(`chrome-extension://${extension.id}/page.html`);
    const run = (code) => page.webContents.executeJavaScript(code);
    const seen = () => run('chrome.runtime.sendMessage({})');
    await seen();

    // debugger
    const target = `{ tabId: ${first.id} }`;
    await run(`chrome.debugger.attach(${target}, '1.3')`);
    const evaluated = await run(
      `chrome.debugger.sendCommand(${target}, 'Runtime.evaluate', { expression: '6 * 7', returnByValue: true })`,
    );
    assert.equal(evaluated.result.value, 42);
    await run(`chrome.debugger.sendCommand(${target}, 'Page.enable')`);
    await first.loadURL(`${base}navigated`);
    await eventually(async () => (await seen()).includes(`event:${first.id}`));
    const targets = await run('chrome.debugger.getTargets()');
    assert.equal(targets.find(({ tabId }) => tabId === first.id).attached, true);
    await assert.rejects(run(`chrome.debugger.attach(${target}, '1.3')`), /Another debugger is already attached/);
    const otherPage = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(otherPage);
    await otherPage.loadURL(`chrome-extension://${other.id}/page.html`);
    await assert.rejects(
      otherPage.webContents.executeJavaScript(`chrome.debugger.sendCommand(${target}, 'Runtime.enable')`),
      /not attached/,
    );
    await assert.rejects(run(`chrome.debugger.sendCommand(${target}, 'Target.getTargets')`), /not available/);
    await assert.rejects(
      run(`chrome.debugger.sendCommand(${target}, 'Page.navigate', { url: 'yalqen://settings/' })`),
      /Cannot navigate/,
    );
    const contexts = await run(`new Promise((resolve) => {
      const found = [];
      const listen = (source, method, params) => {
        if (method === 'Runtime.executionContextCreated') found.push(params.context);
      };
      chrome.debugger.onEvent.addListener(listen);
      chrome.debugger.sendCommand(${target}, 'Runtime.enable').then(() =>
        setTimeout(() => { chrome.debugger.onEvent.removeListener(listen); resolve(found); }, 300));
    })`);
    const isolated = contexts.find((context) => context.auxData?.isDefault === false);
    const main = contexts.find((context) => context.auxData?.isDefault === true);
    assert.ok(isolated, 'the page has no isolated preload world to guard');
    await assert.rejects(
      run(
        `chrome.debugger.sendCommand(${target}, 'Runtime.evaluate', { expression: 'typeof preloadSecret', contextId: ${isolated.id} })`,
      ),
      /Only the page/,
    );
    const mainResult = await run(
      `chrome.debugger.sendCommand(${target}, 'Runtime.evaluate', { expression: 'typeof preloadSecret', contextId: ${main.id}, returnByValue: true })`,
    );
    assert.equal(mainResult.result.value, 'undefined');
    await run(`chrome.debugger.detach(${target})`);
    assert.equal(first.debugger.isAttached(), false);
    await run(`chrome.debugger.attach(${target}, '1.3')`);
    await first.loadURL(`chrome-extension://${extension.id}/page.html`);
    await eventually(async () => (await seen()).includes(`detach:${first.id}:target_closed`));
    await assert.rejects(run(`chrome.debugger.sendCommand(${target}, 'Runtime.enable')`), /not attached/);
    await assert.rejects(run(`chrome.debugger.attach(${target}, '1.3')`), /Cannot attach/);
    await first.loadURL(`${base}back-on-the-web`);
    await run(`chrome.debugger.attach({ tabId: ${second.id} }, '1.3')`);
    second.debugger.detach();
    await eventually(async () => (await seen()).includes(`detach:${second.id}:canceled_by_user`));

    // tabGroups
    const groupId = await run(`chrome.tabs.group({ tabIds: [${first.id}, ${second.id}] })`);
    assert.equal(typeof groupId, 'number');
    assert.equal((await run(`chrome.tabs.get(${first.id})`)).groupId, groupId);
    await eventually(async () => (await seen()).some((item) => item.startsWith('group-created:')));
    const updated = await run(
      `chrome.tabGroups.update(${groupId}, { title: 'Research', color: 'blue', collapsed: true })`,
    );
    assert.deepEqual(
      { id: updated.id, title: updated.title, color: updated.color, collapsed: updated.collapsed },
      { id: groupId, title: 'Research', color: 'blue', collapsed: true },
    );
    assert.deepEqual(
      (await run(`chrome.tabGroups.query({ title: 'Res*' })`)).map(({ id }) => id),
      [groupId],
    );
    assert.equal((await run(`chrome.tabGroups.get(${groupId})`)).color, 'blue');
    await assert.rejects(run(`chrome.tabGroups.update(${groupId}, { color: 'teal' })`), /Invalid color/);
    await run(`chrome.tabs.ungroup([${first.id}, ${second.id}])`);
    await eventually(async () => (await seen()).includes('group-removed:Research'));
    assert.equal((await run(`chrome.tabs.get(${first.id})`)).groupId, -1);
    await assert.rejects(run(`chrome.tabGroups.get(${groupId})`), /No group with id/);

    // omnibox
    const shown = [];
    assert.equal(
      bridge.omniboxInput('github.com', () => {}),
      false,
    );
    assert.equal(
      bridge.omniboxInput('notes cat', (list) => shown.push(list)),
      true,
    );
    await eventually(() => shown.length >= 2);
    assert.deepEqual(
      shown.at(-1).map(({ title, url, kind }) => [kind, title, url]),
      [
        ['extension', 'Search notes for cat', 'notes cat'],
        ['extension', 'First & best', 'notes cat one'],
        ['extension', 'Second', 'notes two'],
      ],
    );
    assert.equal(bridge.omniboxSubmit('notes cat one', true), true);
    assert.equal(bridge.omniboxSubmit('plain search', false), false);
    bridge.omniboxInput('notes dog', () => {});
    bridge.omniboxCancel();
    await eventually(async () => (await seen()).includes('cancelled'));
    const omnibox = (await seen()).filter((item) => /^(started|changed|entered|cancelled)/.test(item));
    assert.deepEqual(omnibox, [
      'started',
      'changed:cat',
      'entered:cat one:newForegroundTab',
      'started',
      'changed:dog',
      'cancelled',
    ]);

    console.log('PASS: extension debugger, tabGroups, omnibox and new tab override');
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
