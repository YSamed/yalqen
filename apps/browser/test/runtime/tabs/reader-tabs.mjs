import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';
import readerStore from '../../../dist/main/pages/reader-store.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-reader-tabs-')));
app.setPath('userData', path.join(profile, 'profile'));
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const article = `<article><h1>Story</h1>${'<p>A long and calm paragraph tells the story of a careful journey, with observations, measurements and useful conclusions for everyone who reads it.</p>'.repeat(12)}</article>`;
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  if (req.url === '/late') {
    res.end(
      `<title>Late</title><main></main><img src=/slow><script>fetch('/article').then((r)=>r.text()).then((html)=>document.querySelector('main').innerHTML=html)</script>`,
    );
  } else if (req.url === '/article') res.end(article);
  else if (req.url === '/slow') setTimeout(() => res.end(), 600);
  else res.end(req.url === '/form' ? '<title>Form</title><input>' : `<title>Story</title>${article}`);
});
// The real voices would speak through the speakers of whoever runs this test.
const FAKE_SPEECH = `(() => {
  globalThis.said = [];
  globalThis.cancelled = 0;
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  const speech = Object.assign(new EventTarget(), {
    getVoices: () => [{ name: 'Local', lang: 'en-US', localService: true, default: true }],
    speak: (utterance) => said.push(utterance),
    cancel: () => { cancelled++; },
  });
  Object.defineProperty(globalThis, 'speechSynthesis', { value: speech, configurable: true });
})()`;

let tabManager;
async function eventually(predicate, label) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 5000) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
const contentsOf = (id) => tabManager.find(id).view.webContents;
const isReading = (id) => contentsOf(id).executeJavaScript("!!document.querySelector('[data-yalqen-reader]')");
const inReader = (id, code) => contentsOf(id).executeJavaScriptInIsolatedWorld(1020, [{ code }]);

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const wanted = `http://localhost:${port}`;
    const other = `http://127.0.0.1:${port}`;
    const store = new readerStore.ReaderStore(profile);
    const privateStore = new readerStore.ReaderStore(null);
    const always = { size: 24, easy: true, color: 'sepia', always: true };
    store.set(wanted, always);
    const window = new BaseWindow({ show: false, width: 1200, height: 800 });
    tabManager = new tabs.TabManager({
      window,
      pagePreload: path.resolve(import.meta.dirname, '../../../dist/preload/page-preload.js'),
      session: session.fromPartition('reader-tabs'),
      privateSession: session.fromPartition('private-reader-tabs'),
      closed: [],
      isBookmarked: () => false,
      hasCertificateException: () => false,
      agentScope: () => false,
      upgradeHttp: () => null,
      onChange() {},
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => true,
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      zoomFor: () => 1,
      readerStore: (isPrivate) => (isPrivate ? privateStore : store),
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
    });
    tabManager.setPageLayout({ x: 0, y: 0, width: 1000, height: 700 }, 0);
    const opened = async (url, options) => {
      const id = tabManager.open(url, options);
      await eventually(() => tabManager.snapshotFor(id)?.url === url && !tabManager.snapshotFor(id).loading, url);
      return id;
    };
    const settled = () => new Promise((resolve) => setTimeout(resolve, 200));

    const story = await opened(`${wanted}/story`);
    await eventually(() => isReading(story), 'an article opens in the reader by itself');
    const late = await opened(`${wanted}/late`);
    await eventually(() => isReading(late), 'an article added by a script opens too');
    const quiet = [await opened(`${wanted}/`), await opened(`${wanted}/form`), await opened(`${other}/story`)];
    const hidden = await opened(`${wanted}/story`, { isPrivate: true });
    await settled();
    for (const id of [...quiet, hidden]) assert.equal(await isReading(id), false);

    tabManager.activate(story);
    assert.equal(await tabManager.toggleReader(), true);
    assert.equal(await isReading(story), false);
    await settled();
    assert.equal(await isReading(story), false, 'a closed reader stays closed on this page');

    await inReader(story, FAKE_SPEECH);
    assert.equal(await tabManager.toggleReader(), true);
    // A view in a hidden window gets no real key events, so they go in through the debugger.
    const contents = contentsOf(story);
    const keys = async (...names) => {
      const codes = { Tab: 9, Enter: 13 };
      const attached = contents.debugger.isAttached();
      if (!attached) contents.debugger.attach('1.3');
      await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      // Chromium drops input until the page has painted.
      await contents.executeJavaScript("window.awake=false;addEventListener('keydown',()=>{window.awake=true});0");
      await eventually(async () => {
        await contents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: 'F24' });
        await contents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F24' });
        return contents.executeJavaScript('window.awake');
      }, 'the page takes keys');
      for (const key of names)
        for (const type of ['keyDown', 'keyUp'])
          await contents.debugger.sendCommand('Input.dispatchKeyEvent', {
            type,
            key,
            code: key,
            windowsVirtualKeyCode: codes[key],
            modifiers: key === 'Tab' ? 8 : 0,
            ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}),
          });
      if (!attached) contents.debugger.detach();
    };
    // Backwards from the last button of the bar to the voice.
    await keys('Tab', 'Tab', 'Enter');
    const tab = tabManager.find(story);
    await eventually(() => tab.readingAloud, 'the keyboard starts the voice');

    tabManager.activate(late);
    tab.inactiveSince = Date.now() - 60 * 60_000;
    tabManager.applyFreezeSetting();
    assert.equal(tab.frozen, false);
    assert.equal(tabManager.discardInactive(Date.now(), 30), 0);
    for (let i = 0; i < 40 && tab.readingAloud; i++) {
      await inReader(story, 'said.at(-1).onend?.();0');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await eventually(() => tab.frozen, 'the tab freezes once the voice has read everything');
    assert.equal(tab.readingAloud, false);

    tabManager.activate(story);
    await eventually(() => !tab.frozen, 'the tab wakes up');
    await keys('Enter');
    await eventually(() => tab.readingAloud, 'the voice reads again');
    await contents.loadURL(`${wanted}/form`);
    await eventually(() => !tab.readingAloud, 'leaving the page ends the reading');

    tabManager.activate(hidden);
    assert.equal(await tabManager.toggleReader(), true);
    privateStore.set(wanted, { ...always, size: 32 });
    store.saveNow();
    const saved = fs.readFileSync(path.join(profile, 'reader.json'), 'utf8');
    assert.deepEqual(JSON.parse(saved).sites, { [wanted]: always });
    console.log(
      'PASS: articles open in the reader on the chosen sites only, a tab that reads aloud is neither frozen nor emptied until it ends or leaves the page, and private tabs save nothing',
    );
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
