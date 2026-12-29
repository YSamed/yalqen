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
    for (const name of ['a', 'b', 'c', 'd']) first.tabs.push(first.createRecord({ id: name, url: page(name) }));
    first.activate('a');
    second.tabs.push(second.createRecord({ id: 's', url: page('s') }));
    second.activate('s');
    sync.join();
    const copyOf = (link) => second.tabs.find((tab) => tab.link === link);

    second.activate(copyOf('b').id);
    first.close('b');
    sync.flush();
    assert.ok(!copyOf('b'));
    settled(second, two);
    console.log('PASS: closing the tab another window shows moves that window to a loaded neighbor');

    second.activate(copyOf('a').id);
    second.split([copyOf('a').id, copyOf('c').id]);
    assert.equal(second.splitOf(copyOf('a').id).length, 2);
    first.close('c');
    sync.flush();
    assert.equal(second.splitOf(copyOf('a').id), undefined);
    assert.equal(settled(second, two).link, 'a');
    assert.equal(second.shown.length, 1);
    console.log('PASS: closing a split partner elsewhere leaves the other pane alone on screen');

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
    assert.ok(first.tabs.some((tab) => tab.link === moved.link));
    assert.ok(!first.tabs.some((tab) => tab.link === 'd'));
    assert.ok(!second.tabs.some((tab) => tab.link === 'd'));
    settled(first, one);
    console.log('PASS: a tab dragged to another window keeps its page there and shows in both windows');

    const pinnedUrl = page('pinned');
    first.tabs.push(first.createRecord({ id: 'p', url: pinnedUrl, pinnedUrl, title: 'pinned', group: 'Mail' }));
    first.activate('p');
    sync.flush();
    const slot = first.tabs.findIndex((tab) => tab.id === 'p');
    const torn = first.detach('p');
    const pin = first.tabs[slot];
    assert.equal(pin.pinnedUrl, pinnedUrl, 'the pin stays in its place');
    assert.deepEqual([pin.link, pin.title, pin.group, pin.view], ['p', 'pinned', 'Mail', null]);
    assert.notEqual(pin.id, torn.id);
    assert.notEqual(settled(first, one), pin, 'the pin left behind does not load its page again');
    second.adopt(torn);
    sync.flush();
    assert.equal(settled(second, two), torn);
    assert.deepEqual([torn.pinnedUrl, torn.group], [null, null]);
    for (const manager of managers)
      assert.equal(manager.tabs.filter((tab) => tab.pinnedUrl === pinnedUrl).length, 1, 'each window has one pin');
    second.activate(second.tabs.find((tab) => tab !== torn).id);
    second.tabClosing.closeApproved(torn.id);
    sync.flush();
    assert.ok(!second.tabs.includes(torn));
    for (const manager of managers) assert.ok(manager.tabs.some((tab) => tab.link === 'p' && tab.pinnedUrl));
    console.log('PASS: a pinned tab dragged out of its window stays pinned there and opens as a plain tab');
  })
  .then(
    () => app.quit(),
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
