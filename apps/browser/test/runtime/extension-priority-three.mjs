import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../dist/main/extensions/extension-bridge.js';
import readingListModule from '../../dist/main/library/reading-list.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-priority-three-')));
app.setPath('userData', path.join(profile, 'profile'));
const windows = [];
const deadline = setTimeout(() => app.exit(1), 40000);
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(
    req.url === '/second' ? '<title>Second page</title><h1>page /second</h1>' : '<title>Extension test page</title>',
  );
});
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});
async function eventually(predicate) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 8000) throw Error('Extension priority three test timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const WORKER = `const seen = [];
chrome.sessions.onChanged.addListener(() => seen.push('sessions-changed'));
chrome.readingList.onEntryAdded.addListener((entry) => seen.push('added:' + entry.url));
chrome.readingList.onEntryUpdated.addListener((entry) => seen.push('updated:' + entry.hasBeenRead));
chrome.readingList.onEntryRemoved.addListener((entry) => seen.push('removed:' + entry.url));
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.streamId) return;
  if (message.speak) {
    chrome.tts.speak('hi', { volume: 0, onEvent: (event) => seen.push('tts:' + event.type) });
    reply('ok');
    return;
  }
  if (message.capture) {
    (async () => {
      try {
        await chrome.offscreen
          .createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'test' })
          .catch(() => {});
        const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: message.capture });
        reply(await chrome.runtime.sendMessage({ streamId }));
      } catch (error) {
        reply('error:' + error.message);
      }
    })();
    return true;
  }
  reply(seen);
});`;

const OFFSCREEN = `chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (!message.streamId) return;
  navigator.mediaDevices
    .getUserMedia({ video: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: message.streamId } } })
    .then(
      (stream) => {
        const count = stream.getVideoTracks().length;
        for (const track of stream.getTracks()) track.stop();
        reply('tracks:' + count);
      },
      (error) => reply('error:' + error.message),
    );
  return true;
});`;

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
  fs.writeFileSync(path.join(source, 'offscreen.html'), '<script src="offscreen.js"></script>');
  fs.writeFileSync(path.join(source, 'offscreen.js'), OFFSCREEN);
  return source;
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/`;
    const browsing = session.fromPartition('persist:extension-priority-three');
    // Yalqen allows a capture whose requesting page is the captured tab itself.
    browsing.setPermissionRequestHandler((contents, permission, callback, details) =>
      callback(permission === 'display-capture' && details.requestingUrl === contents.getURL()),
    );
    const strip = [];
    const closed = [];
    const calls = [];
    const readingList = new readingListModule.ReadingListStore(path.join(profile, 'profile'));
    let bridge;
    const newTab = async (url) => {
      const window = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
      windows.push(window);
      strip.push(window.webContents);
      await window.loadURL(url);
      return window.webContents;
    };
    bridge = new extensionBridge.ExtensionBridge(
      browsing,
      {
        open: (url) => {
          calls.push(['open', url]);
          return strip[0];
        },
        close: () => false,
        isTab: (contents) => strip.includes(contents),
        viewType: (contents) => (strip.includes(contents) ? 'TAB' : null),
        windowId: (contents) => (strip.includes(contents) ? 1 : -1),
        isActive: (contents) => contents === strip[0],
        windows: () => [{ id: 1, focused: true }],
      },
      path.resolve(import.meta.dirname, '../../dist/preload/extension-apis.js'),
    );
    bridge.attachBrowserApis({
      closedTabs: () => closed,
      reopenClosed: (id) => {
        const index = closed.findIndex((tab) => tab.id === id);
        if (index < 0) return null;
        closed.splice(index, 1);
        bridge.sessionsChanged();
        return strip[1];
      },
      history: () => [
        { id: '1', url: `${base}b`, title: 'B', visitedAt: 1 },
        { id: '2', url: `${base}a`, title: 'A', visitedAt: 2 },
        { id: '3', url: `${base}a`, title: 'A', visitedAt: 3 },
      ],
      readingList,
      readingListChanged: () => bridge.readingListChanged(),
      searchUrl: (text) => `${base}search?q=${encodeURIComponent(text)}`,
      clearLibrary: (since, kinds) => calls.push(['library', since, kinds]),
      clearCache: async () => void calls.push(['cache']),
      clearStorage: async (storages, origins) => void calls.push(['storage', storages, origins]),
    });

    const first = await newTab(`${base}first`);
    const second = await newTab(`${base}second`);
    const extension = await browsing.extensions.loadExtension(
      writeExtension('main', {
        permissions: [
          'sessions',
          'tabs',
          'topSites',
          'readingList',
          'search',
          'browsingData',
          'pageCapture',
          'tabCapture',
          'tts',
          'offscreen',
        ],
        host_permissions: ['http://127.0.0.1/*'],
      }),
    );
    const other = await browsing.extensions.loadExtension(
      writeExtension('other', { permissions: ['pageCapture'] }, ''),
    );

    const page = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(page);
    await page.loadURL(`chrome-extension://${extension.id}/page.html`);
    const run = (code) =>
      page.webContents.executeJavaScript(code).catch((error) => ({ error: String(error.message ?? error) }));
    const seen = () => run('chrome.runtime.sendMessage({})');
    await seen();

    // topSites
    assert.deepEqual(await run('chrome.topSites.get()'), [
      { url: `${base}a`, title: 'A' },
      { url: `${base}b`, title: 'B' },
    ]);

    // sessions
    closed.push({ id: 'old', url: `${base}old`, title: 'Old', faviconUrl: null, closedAt: 2000, history: null });
    bridge.sessionsChanged();
    const sessions = await run('chrome.sessions.getRecentlyClosed()');
    assert.deepEqual(
      sessions.map(({ lastModified, tab }) => [lastModified, tab.sessionId, tab.url]),
      [[2, 'old', `${base}old`]],
    );
    assert.match((await run("chrome.sessions.restore('missing')")).error, /Invalid session id/);
    const restored = await run("chrome.sessions.restore('old')");
    assert.equal(restored.tab.id, second.id);
    assert.deepEqual(await run('chrome.sessions.getDevices()'), []);

    // readingList
    await run(`chrome.readingList.addEntry({ url: '${base}read', title: 'Read me', hasBeenRead: false })`);
    assert.match(
      (await run(`chrome.readingList.addEntry({ url: '${base}read', title: 'Again', hasBeenRead: false })`)).error,
      /Duplicate URL/,
    );
    await run(`chrome.readingList.updateEntry({ url: '${base}read', hasBeenRead: true, title: 'Renamed' })`);
    assert.deepEqual(
      (await run('chrome.readingList.query({ hasBeenRead: true })')).map(({ url, title }) => [url, title]),
      [[`${base}read`, 'Renamed']],
    );
    assert.match((await run("chrome.readingList.addEntry({ url: 'yalqen://x', title: 'x' })")).error, /not valid/);
    await run(`chrome.readingList.removeEntry({ url: '${base}read' })`);
    assert.deepEqual(readingList.list(), []);
    await eventually(async () => (await seen()).includes(`removed:${base}read`));
    assert.deepEqual(await seen(), [
      'sessions-changed',
      'sessions-changed',
      `added:${base}read`,
      'updated:true',
      `removed:${base}read`,
    ]);

    // search
    await run(`chrome.search.query({ text: 'cats & dogs', tabId: ${first.id} })`);
    await eventually(() => first.getURL() === `${base}search?q=cats%20%26%20dogs`);
    await run(`chrome.search.query({ text: 'owls', disposition: 'NEW_TAB' })`);
    assert.deepEqual(calls.pop(), ['open', `${base}search?q=owls`]);

    // browsingData
    await run('chrome.browsingData.remove({ since: 5 }, { history: true, downloads: true })');
    assert.deepEqual(calls.pop(), ['library', 5, { history: true, downloads: true }]);
    assert.match((await run('chrome.browsingData.removeCookies({ since: 5 })')).error, /only for all time/);
    await run(`chrome.browsingData.removeLocalStorage({ origins: ['${base}'] })`);
    assert.deepEqual(calls.pop(), ['storage', ['localstorage'], [base.slice(0, -1)]]);
    await run('chrome.browsingData.removeCache({})');
    assert.deepEqual(calls.pop(), ['cache']);
    assert.match((await run('chrome.browsingData.removePasswords({})')).error, /cannot remove passwords/);
    await run('chrome.browsingData.remove({}, { appcache: true, pluginData: true })');
    assert.equal(calls.length, 0, 'obsolete data types cleared something');
    assert.equal((await run('chrome.browsingData.settings()')).dataToRemove.history, false);

    // pageCapture
    const mhtml = await run(
      `chrome.pageCapture.saveAsMHTML({ tabId: ${second.id} }).then(async (blob) => [blob.type, await blob.text()])`,
    );
    assert.equal(mhtml[0], 'multipart/related');
    assert.match(mhtml[1], /page \/second/);
    const otherPage = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(otherPage);
    await otherPage.loadURL(`chrome-extension://${other.id}/page.html`);
    const refused = await otherPage.webContents
      .executeJavaScript(`chrome.pageCapture.saveAsMHTML({ tabId: ${second.id} })`)
      .catch((error) => String(error.message));
    assert.match(refused, /Cannot access contents of the page/);

    // tabCapture
    const streamId = `chrome.tabCapture.getMediaStreamId({ targetTabId: ${second.id} })`;
    assert.match((await run(streamId)).error, /has not been invoked/);
    bridge.invoked(extension.id, second);
    const tracks = await run(`${streamId}.then((id) => navigator.mediaDevices.getUserMedia({
      video: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: id } } }))
      .then((stream) => { const count = stream.getVideoTracks().length; stream.getTracks().forEach((t) => t.stop()); return count; })`);
    assert.equal(tracks, 1);
    assert.equal(await run(`chrome.runtime.sendMessage({ capture: ${second.id} })`), 'tracks:1');
    await second.loadURL(`http://localhost:${server.address().port}/elsewhere`);
    assert.match((await run(streamId)).error, /has not been invoked/);

    // Some CI runners enumerate voices even when their audio environment cannot play speech.
    const voices = await run('chrome.tts.getVoices()');
    assert.ok(Array.isArray(voices));
    for (const voice of voices) assert.ok(voice.voiceName && voice.eventTypes.includes('end'));
    if (process.platform === 'darwin' && voices.length > 0) {
      assert.equal(await run('chrome.runtime.sendMessage({ speak: true })'), 'ok');
      await eventually(async () => (await seen()).includes('tts:end'));
      assert.deepEqual(
        (await seen()).filter((item) => item.startsWith('tts:') && item !== 'tts:word'),
        ['tts:start', 'tts:end'],
      );
    } else console.log('SKIP: real speech playback requires a macOS runner with an installed voice');
    assert.equal(await run('chrome.tts.isSpeaking()'), false);

    console.log('PASS: extension sessions, topSites, readingList, search, browsingData, pageCapture, tabCapture, tts');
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
