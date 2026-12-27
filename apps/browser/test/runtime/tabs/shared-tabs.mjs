import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BaseWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import shared from '../../../dist/main/tabs/shared-tabs.js';
import tabs from '../../../dist/main/tabs/tabs.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-shared-tabs-'));
app.setPath('userData', path.join(profile, 'data'));
const deadline = setTimeout(() => app.exit(1), 30_000);
const windows = [];
registerBeforeQuit(() => {
  clearTimeout(deadline);
  for (const window of windows) window.destroy();
});
registerWillQuit(() => removeDirectory(profile));
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const noop = new Proxy(() => undefined, { get: (_target, key) => (key === 'then' ? undefined : noop) });

function page(name) {
  const file = path.join(profile, `${name}.html`);
  fs.writeFileSync(file, `<title>${name}</title><p>${name}</p>`);
  return pathToFileURL(file).href;
}

function settled(manager, window) {
  const active = manager.tabs.find((tab) => tab.id === manager.activeId);
  assert.ok(active, 'the window keeps an active tab');
  assert.equal(active.space, manager.space, 'the active tab is in the shown Space');
  assert.ok(active.view, 'the active tab is loaded');
  assert.ok(window.contentView.children.includes(active.view), 'the active page is on screen');
  for (const tab of manager.shown) assert.ok(manager.tabs.includes(tab), 'no removed page stays on screen');
  return active;
}

app
  .whenReady()
  .then(async () => {
    const managers = [];
    const sync = new shared.SharedTabs(
      () => managers,
      () => true,
    );
    for (let index = 0; index < 2; index++) {
      const window = new BaseWindow({ show: false, width: 800, height: 600 });
      windows.push(window);
      const options = {
        window,
        session: session.defaultSession,
        privateSession: session.fromPartition('shared-tabs-private'),
        pagePreload: path.resolve('dist/preload/page-preload.js'),
        pageTheme: '',
        privateWindow: false,
        developerWindow: false,
        webAppScope: undefined,
        readerStore: undefined,
        zoomFor: () => 1,
        defaultZoom: () => 1,
        requestRules: () => [],
        translation: () => ({ enabled: false, language: 'en' }),
        closed: [],
        spaceIds: () => ['work'],
        onChange: (persist) => persist && sync.changed(manager),
        sharedActivity: (link) => sync.activityOf(manager, link),
        onPrivateEnded() {},
        onHtmlFullScreenChange() {},
        freezeBackground: () => false,
      };
      // Callbacks the page wiring calls but this test does not check answer nothing.
      const manager = new tabs.TabManager(
        new Proxy(options, { get: (target, key) => (key in target ? target[key] : noop) }),
      );
      manager.setPageLayout({ x: 0, y: 0, width: 800, height: 600 });
      managers.push(manager);
    }
    const [first, second] = managers;
    const [one, two] = windows;
    for (const name of ['a', 'b', 'c', 'd']) {
      const url = page(name);
      first.tabs.push(first.createRecord({ id: name, url, pinnedUrl: name === 'd' ? null : url }));
    }
    first.activate('a');
    second.tabs.push(second.createRecord({ id: 's', url: page('s') }));
    second.activate('s');
    sync.join();
    const copyOf = (link) => second.tabs.find((tab) => tab.link === link);
    assert.ok(copyOf('a') && !copyOf('d'));
    console.log('PASS: a window gets the pinned tabs of another and none of its other tabs');

    const shownCopy = copyOf('b');
    second.activate(shownCopy.id);
    first.togglePin('b');
    sync.flush();
    assert.equal(settled(second, two), shownCopy);
    assert.equal(shownCopy.pinnedUrl, null);
    console.log('PASS: unpinning elsewhere keeps the page this window shows, as an ordinary tab');

    second.activate(copyOf('a').id);
    second.splitWithActive(copyOf('c').id);
    first.togglePin('c');
    sync.flush();
    assert.equal(second.splitOf(copyOf('a').id).length, 2);
    assert.equal(second.shown.length, 2);
    second.unsplit(copyOf('a').id);
    second.activate(copyOf('a').id);
    sync.flush();
    console.log('PASS: unpinning a split partner elsewhere leaves both panes on screen');

    first.tabs.find((tab) => tab.id === 'a').space = 'work';
    first.changed(true);
    sync.flush();
    assert.equal(copyOf('a').space, 'work');
    assert.notEqual(settled(second, two).link, 'a');
    console.log('PASS: moving the shown tab to another Space elsewhere picks a tab in the Space still shown');

    first.activate('d');
    const moved = first.detach('d');
    second.adopt(moved);
    sync.flush();
    assert.ok(second.tabs.includes(moved), 'the moved tab stays in its new window');
    assert.ok(moved.view, 'the moved page keeps running');
    assert.equal(settled(second, two), moved);
    assert.ok(!first.tabs.some((tab) => tab.link === moved.link || tab.link === 'd'));
    settled(first, one);
    console.log('PASS: a tab dragged to another window keeps its page and shows only there');
  })
  .then(
    () => app.quit(),
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
