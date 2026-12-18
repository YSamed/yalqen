import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import tabs from '../../../dist/main/tabs/tabs.js';
import closing from '../../../dist/main/window/close-windows.js';

const { TabManager } = tabs;
const { confirmWindowsClose } = closing;

function fixture() {
  const changes = [];
  const removed = [];
  const manager = new TabManager({
    window: { contentView: { removeChildView: (view) => removed.push(view) } },
    onHtmlFullScreenChange: () => {},
    onChange: (persist) => changes.push(persist),
    onVisitTitle: () => {},
    agentScope: () => false,
    freezeBackground: () => false,
    closed: [],
    confirmUnload: () => false,
  });
  // Only a page the user acted on can hold a close, so these pages count as used.
  const create = manager.createRecord.bind(manager);
  manager.createRecord = (...args) => Object.assign(create(...args), { interacted: true });
  const tab = manager.createRecord({ id: 'background', url: 'https://example.com/' });
  manager.tabs.push(tab);
  const view = createView();
  tab.view = view;
  manager.attachListeners(tab, view);
  return { manager, tab, view, changes, removed };
}

function createView() {
  const contents = new EventEmitter();
  let destroyed = false;
  contents.debugger = new EventEmitter();
  contents.setWindowOpenHandler = () => {};
  contents.pinchLimits = [];
  contents.setVisualZoomLevelLimits = async (min, max) => {
    contents.pinchLimits.push([min, max]);
  };
  contents.getURL = () => 'https://example.com/';
  contents.getUserAgent = () => '';
  contents.session = { getUserAgent: () => '' };
  contents.navigationHistory = {
    getAllEntries: () => [{ url: 'https://example.com/', title: 'Example' }],
    getActiveIndex: () => 0,
    length: () => 1,
    getEntryAtIndex: () => ({ url: 'https://example.com/', title: 'Example' }),
  };
  contents.isLoadingMainFrame = () => false;
  contents.executeJavaScriptInIsolatedWorld = async () => true;
  contents.mainFrame = { framesInSubtree: [] };
  contents.allowUnload = false;
  contents.isDestroyed = () => destroyed;
  contents.close = (options) => {
    if (options?.waitForBeforeUnload) {
      const event = {
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      contents.emit('-before-unload-fired', event, contents.allowUnload);
      if (event.defaultPrevented) return;
    }
    destroyed = true;
    contents.emit('page-title-updated', {}, 'Late title');
  };
  return { webContents: contents };
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));
const reload = ({ tab, view }) => {
  view.webContents.emit('did-start-navigation', { url: tab.url, isMainFrame: true, isSameDocument: false });
};

function closingWindow(tabs) {
  return {
    tabs,
    approval: null,
    setCloseApproval(approval) {
      this.approval = approval;
    },
  };
}

test('cancelling tab close preserves its view, listeners and closed-tab history', async () => {
  const f = fixture();
  f.manager.close(f.tab.id);
  f.manager.close(f.tab.id);
  await nextTurn();
  assert.equal(f.manager.count, 1);
  assert.equal(f.tab.view, f.view);
  assert.equal(f.view.webContents.isDestroyed(), false);
  assert.ok(f.view.webContents.listenerCount('page-title-updated') > 0);
  assert.deepEqual(f.manager.options.closed, []);
  assert.deepEqual(f.removed, []);
  f.view.webContents.allowUnload = true;
  f.manager.close(f.tab.id);
  await nextTurn();
  assert.equal(f.manager.count, 0);
  assert.equal(f.view.webContents.isDestroyed(), true);
  assert.equal(f.manager.options.closed.length, 1);
});

test('cancelling window close preserves previously approved tabs too', async () => {
  const f = fixture();
  f.view.webContents.allowUnload = true;
  const second = f.manager.createRecord({ id: 'second', url: 'https://example.com/' });
  second.view = createView();
  f.manager.tabs.push(second);
  assert.equal(await f.manager.confirmCloseAll(), null);
  assert.equal(f.manager.count, 2);
  assert.equal(f.tab.view, f.view);
  assert.equal(f.view.webContents.isDestroyed(), false);
  assert.equal(second.view.webContents.isDestroyed(), false);
  second.view.webContents.allowUnload = true;
  const approved = await f.manager.confirmCloseAll();
  assert.equal(approved(), true);
  assert.equal(f.manager.count, 2);
  assert.deepEqual(f.manager.options.closed, []);
  f.manager.destroyAll();
});

test('a tab that finishes closing during window consent does not cancel the window close', async () => {
  const f = fixture();
  f.view.webContents.allowUnload = true;
  const second = f.manager.createRecord({ id: 'second', url: 'https://second.example/' });
  second.view = createView();
  second.view.webContents.allowUnload = true;
  f.manager.tabs.push(second);
  f.manager.close(second.id);
  const approved = await f.manager.confirmCloseAll();
  assert.equal(f.manager.count, 1);
  assert.notEqual(approved, null);
  assert.equal(approved(), true);
  f.manager.tabs.push(f.manager.createRecord({ id: 'added', url: 'https://added.example/' }));
  assert.equal(approved(), false);
  f.manager.destroyAll();
});

test('a pinned tab that unloads during window consent does not cancel the window close', async () => {
  const f = fixture();
  f.view.webContents.allowUnload = true;
  const pinned = f.manager.createRecord({ id: 'pinned', url: 'https://pinned.example/' });
  pinned.pinnedUrl = pinned.url;
  pinned.view = createView();
  pinned.view.webContents.allowUnload = true;
  f.manager.tabs.push(pinned);
  f.manager.close(pinned.id);
  const approved = await f.manager.confirmCloseAll();
  assert.equal(f.manager.count, 2);
  assert.equal(pinned.view, null);
  assert.equal(approved(), true);
  pinned.view = createView();
  assert.equal(approved(), false);
  f.manager.destroyAll();
});

test('a page that gives no answer during window consent closes only with consent', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  f.view.webContents.executeJavaScriptInIsolatedWorld = () => new Promise(() => {});
  const check = (unresponsive) => {
    const pending = f.manager.confirmCloseAll(unresponsive);
    t.mock.timers.tick(15_000);
    return pending;
  };
  const titles = [];
  assert.equal(await check(), null);
  assert.equal(await check(async (title) => titles.push(title) && false), null);
  const approved = await check(async (title) => titles.push(title) > 0);
  assert.equal(approved(), true);
  assert.deepEqual(titles, [f.tab.title || f.tab.url, f.tab.title || f.tab.url]);
  assert.equal(f.view.webContents.isDestroyed(), false);
  assert.equal(f.manager.count, 1);
  f.manager.destroyAll();
});

test('a page the user never acted on closes without a page check, even when it hangs', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  f.tab.interacted = false;
  let checked = 0;
  f.view.webContents.executeJavaScriptInIsolatedWorld = () => {
    checked++;
    return new Promise(() => {});
  };
  let asked = 0;
  const approved = await f.manager.confirmCloseAll(async () => ++asked > 0);
  assert.equal(approved(), true);
  assert.equal(checked, 0);
  assert.equal(asked, 0);
  f.manager.close(f.tab.id);
  await nextTurn();
  assert.equal(f.manager.count, 0);
});

test('a frozen page is active again before its close check runs', async () => {
  const f = fixture();
  f.view.webContents.allowUnload = true;
  const states = [];
  let resume;
  f.view.webContents.debugger.isAttached = () => true;
  f.view.webContents.debugger.detach = () => {};
  f.view.webContents.debugger.sendCommand = (_method, { state }) => {
    states.push(state);
    return state === 'active' ? new Promise((resolve) => (resume = resolve)) : Promise.resolve();
  };
  f.view.webContents.executeJavaScriptInIsolatedWorld = async () => {
    states.push('check');
    return true;
  };
  f.tab.frozen = true;
  const pending = f.manager.confirmCloseAll();
  await nextTurn();
  assert.deepEqual(states, ['active']);
  resume();
  const approved = await pending;
  assert.equal(approved(), true);
  assert.deepEqual(states.slice(0, 2), ['active', 'check']);
  f.manager.destroyAll();
});

const hang = (view) => {
  view.webContents.executeJavaScriptInIsolatedWorld = () => new Promise(() => {});
};

test('closing a tab whose page gives no answer asks before discarding it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  hang(f.view);
  const titles = [];
  let closeAnyway = false;
  f.manager.options.confirmUnresponsive = async (title) => titles.push(title) > 0 && closeAnyway;
  for (const answer of [false, true]) {
    closeAnyway = answer;
    f.manager.close(f.tab.id);
    t.mock.timers.tick(15_000);
    await nextTurn();
  }
  assert.equal(titles.length, 2);
  assert.equal(f.manager.count, 0);
  assert.equal(f.view.webContents.isDestroyed(), true);
});

test('window and group closes ask once for all pages that give no answer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const action of ['window', 'group']) {
    const f = fixture();
    const second = f.manager.createRecord({ id: 'second', url: 'https://second.example/' });
    second.view = createView();
    const source = f.manager.createRecord({ id: 'source', url: 'https://source.example/' });
    f.manager.tabs.push(second, source);
    f.manager.activeId = source.id;
    hang(f.view);
    hang(second.view);
    const titles = [];
    f.manager.options.confirmUnresponsive = async (title) => titles.push(title) > 0;
    const pending = action === 'window' ? f.manager.confirmCloseAll() : f.manager.closeRelated(source.id, 'others');
    t.mock.timers.tick(15_000);
    await nextTurn();
    t.mock.timers.tick(15_000);
    const result = await pending;
    assert.equal(titles.length, 1, action);
    if (action === 'window') assert.equal(result(), true);
    else
      assert.deepEqual(
        f.manager.tabs.map((tab) => tab.id),
        ['source'],
      );
    f.manager.destroyAll();
  }
});

test('a same-address reload during group consent cancels closing even without a URL change', async () => {
  const f = fixture();
  f.view.webContents.allowUnload = true;
  const source = f.manager.createRecord({ id: 'source', url: 'https://source.example/' });
  const last = f.manager.createRecord({ id: 'last', url: 'https://last.example/' });
  f.manager.tabs.push(source, last);
  f.manager.activeId = source.id;
  const confirm = f.manager.confirmClose.bind(f.manager);
  f.manager.confirmClose = async (tab) => {
    if (tab === last) reload(f);
    return confirm(tab);
  };
  assert.equal(await f.manager.closeRelated(source.id, 'others'), false);
  assert.equal(f.manager.count, 3);
  assert.equal(f.view.webContents.isDestroyed(), false);
  assert.deepEqual(f.manager.options.closed, []);
  assert.equal(f.manager.closing.size, 0);
  f.manager.destroyAll();
});

test('window close rejects an earlier tab approval after a same-address reload', async () => {
  const f = fixture();
  f.view.webContents.allowUnload = true;
  const second = f.manager.createRecord({ id: 'second', url: 'https://second.example/' });
  f.manager.tabs.push(second);
  const confirm = f.manager.confirmClose.bind(f.manager);
  f.manager.confirmClose = async (tab) => {
    if (tab === second) reload(f);
    return confirm(tab);
  };
  assert.equal((await f.manager.confirmCloseAll())(), false);
  assert.equal(f.manager.count, 2);
  assert.equal(f.view.webContents.isDestroyed(), false);
  f.manager.destroyAll();
});

test('application quit rechecks earlier windows after later consent and after preparation', async () => {
  const first = fixture();
  const second = fixture();
  first.view.webContents.allowUnload = true;
  second.view.webContents.allowUnload = true;
  const windows = [closingWindow(first.manager), closingWindow(second.manager)];
  const confirm = second.manager.confirmClose.bind(second.manager);
  second.manager.confirmClose = (tab) => {
    reload(first);
    return confirm(tab);
  };
  const unexpected = () => assert.fail('quit should be cancelled before any window can close');
  assert.equal(await confirmWindowsClose(windows, unexpected, unexpected), 'changed');
  second.manager.confirmClose = confirm;
  assert.equal(await confirmWindowsClose(windows, async () => reload(first), unexpected), 'changed');
  assert.deepEqual(
    windows.map((window) => window.approval),
    [null, null],
  );
  assert.equal(first.view.webContents.isDestroyed(), false);
  assert.equal(second.view.webContents.isDestroyed(), false);
  first.manager.destroyAll();
  second.manager.destroyAll();
});

test('application quit rejects stale approvals at the first close and can be retried', async () => {
  const first = fixture();
  const second = fixture();
  first.view.webContents.allowUnload = true;
  second.view.webContents.allowUnload = true;
  const windows = [closingWindow(first.manager), closingWindow(second.manager)];
  let invalidated = 0;
  const prepare = () =>
    confirmWindowsClose(
      windows,
      async () => {},
      () => invalidated++,
    );
  assert.equal(await prepare(), 'approved');
  reload(second);
  assert.equal(windows[0].approval(), false);
  assert.equal(invalidated, 1);
  assert.deepEqual(
    windows.map((window) => window.approval),
    [null, null],
  );

  assert.equal(await prepare(), 'approved');
  assert.equal(windows[0].approval(), true);
  windows.shift();
  assert.equal(windows[0].approval(), true);
  assert.equal(invalidated, 1);
  first.manager.destroyAll();
  second.manager.destroyAll();
});

test('pinch zoom is allowed when a page is attached and released with its listeners', () => {
  const f = fixture();
  assert.deepEqual(f.view.webContents.pinchLimits, [[1, 3]]);
  assert.ok(f.view.webContents.listenerCount('did-navigate') > 0);
  f.manager.discard(f.tab.id);
  assert.equal(f.view.webContents.listenerCount('did-navigate'), 0);
});

test('discarding a tab releases native and debugger listeners before closing its view', () => {
  const f = fixture();
  assert.ok(f.view.webContents.listenerCount('page-title-updated') > 0);
  assert.ok(f.view.webContents.debugger.listenerCount('message') > 0);
  assert.equal(f.manager.discard(f.tab.id), true);
  assert.equal(f.tab.view, null);
  assert.equal(f.tab.detachListeners, null);
  assert.deepEqual(f.view.webContents.eventNames(), []);
  assert.deepEqual(f.view.webContents.debugger.eventNames(), []);
  assert.equal(f.view.webContents.isDestroyed(), true);
  assert.equal(f.tab.title, 'New tab');
  assert.deepEqual(f.changes, [true]);
  assert.deepEqual(f.tab.history, {
    entries: [{ url: 'https://example.com/', title: 'Example' }],
    index: 0,
  });
});

test('a crashed renderer is unloaded after its event finishes', async () => {
  const f = fixture();
  f.view.webContents.emit('render-process-gone');
  assert.equal(f.tab.view, f.view);
  await nextTurn();
  assert.equal(f.tab.view, null);
  assert.deepEqual(f.removed, [f.view]);
  assert.deepEqual(f.changes, [true]);
});

test('a queued renderer crash does not destroy a replacement view', async () => {
  const f = fixture();
  f.view.webContents.emit('render-process-gone');
  f.manager.destroyView(f.tab);
  const replacement = createView();
  f.tab.view = replacement;
  f.manager.attachListeners(f.tab, replacement);
  await nextTurn();
  assert.equal(f.tab.view, replacement);
  assert.equal(replacement.webContents.isDestroyed(), false);
  assert.deepEqual(f.removed, [f.view]);
  assert.deepEqual(f.changes, []);
  f.manager.destroyAll();
});

test('a queued renderer crash does not unload a tab that moved to another manager', async () => {
  const f = fixture();
  f.view.webContents.emit('render-process-gone');
  f.tab.detachListeners();
  f.tab.detachListeners = null;
  f.manager.tabs.splice(0, 1);
  const recipient = new TabManager({
    window: { contentView: { removeChildView: () => {} } },
    onHtmlFullScreenChange: () => {},
    onChange: () => {},
    onVisitTitle: () => {},
  });
  recipient.tabs.push(f.tab);
  recipient.attachListeners(f.tab, f.view);
  await nextTurn();
  assert.equal(f.tab.view, f.view);
  assert.equal(f.view.webContents.isDestroyed(), false);
  assert.deepEqual(f.removed, []);
  assert.deepEqual(f.changes, []);
  recipient.destroyAll();
});

function freezable(f) {
  f.manager.options.freezeBackground = () => true;
  const contents = f.view.webContents;
  let audible = false;
  contents.isCurrentlyAudible = () => audible;
  contents.isDevToolsOpened = () => false;
  contents.debugger.isAttached = () => true;
  contents.debugger.sendCommand = async () => {};
  contents.debugger.detach = () => {};
  return (value) => {
    audible = value;
    contents.emit('audio-state-changed', { audible: value });
  };
}

test('a background tab that made sound keeps playing through silence and freezes once its media stops', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const f = fixture();
  const sound = freezable(f);
  f.view.webContents.emit('media-started-playing');
  sound(true);
  sound(false);
  await nextTurn();
  t.mock.timers.tick(5 * 60_000);
  assert.equal(f.tab.frozen, false);
  assert.equal(f.manager.discardCandidates()[0].audible, true);

  f.view.webContents.emit('media-paused');
  t.mock.timers.tick(10_000);
  assert.equal(f.tab.frozen, false);
  t.mock.timers.tick(30_000);
  assert.equal(f.tab.frozen, true);
  assert.equal(f.manager.discardCandidates()[0].audible, false);
});

test('a muted autoplay that never made sound still freezes in the background', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const f = fixture();
  freezable(f);
  f.view.webContents.emit('media-started-playing');
  assert.equal(f.manager.discardCandidates()[0].audible, false);
  f.manager.freezer.maybeFreeze(f.tab);
  assert.equal(f.tab.frozen, false);
  t.mock.timers.tick(10_000);
  assert.equal(f.tab.frozen, true);
});

test('a silence event left over from the previous page does not protect a page that never made sound', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const f = fixture();
  const sound = freezable(f);
  f.view.webContents.emit('media-started-playing');
  sound(false);
  assert.equal(f.manager.discardCandidates()[0].audible, false);
  await nextTurn();
  t.mock.timers.runAll();
  assert.equal(f.tab.frozen, true);
});

test('selecting the active tab focuses it without remounting its page', () => {
  const f = fixture();
  f.manager.activeId = f.tab.id;
  let focused = 0;
  f.view.webContents.focus = () => focused++;
  f.manager.activate(f.tab.id);
  assert.equal(focused, 1);
  assert.deepEqual(f.removed, []);
  assert.deepEqual(f.changes, [false]);
});
