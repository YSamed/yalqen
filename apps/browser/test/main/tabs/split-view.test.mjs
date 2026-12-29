import assert from 'node:assert/strict';
import { test } from 'node:test';
import persistence from '../../../dist/main/tabs/persistence.js';
import placement from '../../../dist/main/tabs/page-placement.js';
import tabs from '../../../dist/main/tabs/tabs.js';
import menus from '../../../dist/main/window/window-menus.js';
import i18n from '../../../dist/shared/i18n.js';
import layout from '../../../dist/shared/split-layout.js';

const { slotRect, SPLIT_GAP } = placement;

function fixture(ids = ['a', 'b', 'c', 'd', 'e']) {
  const manager = new tabs.TabManager({
    window: { contentView: { removeChildView() {}, addChildView() {} } },
    freezeBackground: () => false,
    onHtmlFullScreenChange() {},
    onChange() {},
    onPrivateEnded() {},
    closed: [],
  });
  for (const id of ids) manager.tabs.push(manager.createRecord({ id, url: `https://${id}.example/` }));
  manager.activeId = 'a';
  manager.showVisible = () => {};
  manager.activate = (id) => {
    manager.activeId = id;
  };
  return manager;
}

test('panes share the page width with a gap and cover it edge to edge', () => {
  const bounds = { x: 10, y: 20, width: 1001, height: 500 };
  assert.deepEqual(slotRect(bounds, { index: 0, count: 1 }), bounds);
  const panes = [0, 1, 2].map((index) => slotRect(bounds, { index, count: 3 }));
  assert.equal(panes[0].x, 10);
  assert.equal(panes[2].x + panes[2].width, 1011);
  for (let i = 1; i < panes.length; i++) assert.equal(panes[i].x - (panes[i - 1].x + panes[i - 1].width), SPLIT_GAP);
  assert.ok(panes.every((pane) => pane.y === 20 && pane.height === 500));
});

test('a page finishes the glide it is on before the next change, which Electron would leave half clipped', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const moves = [];
  let drawn = { x: 0, y: 0, width: 1006, height: 500 };
  const view = {
    webContents: { isDestroyed: () => false },
    setBorderRadius() {},
    getBounds: () => drawn,
    setBounds(bounds, options) {
      drawn = bounds;
      moves.push([bounds.width, !!options?.animate]);
    },
  };
  const tab = { view };
  let slot = null;
  const pages = new placement.PagePlacement(() => slot);
  pages.bounds = drawn;
  const halves = { index: 0, count: 2 };
  const place = (next, glide) => {
    slot = next;
    pages.place(tab, view, true, glide);
  };

  place(null, true);
  place(halves, true);
  place(halves, false);
  assert.deepEqual(moves.splice(0), [
    [1006, false],
    [500, true],
  ]);
  place(null, true);
  assert.deepEqual(moves, []);
  t.mock.timers.tick(400);
  assert.deepEqual(moves.splice(0), [[1006, true]]);

  t.mock.timers.tick(400);

  // A page that also changes place shifts in a later frame, with one size.
  place({ index: 1, count: 2 }, true);
  assert.deepEqual(moves, []);
  t.mock.timers.tick(400);
  assert.deepEqual([moves.splice(0), drawn.x], [[[500, true]], 506]);
  place({ index: 1, count: 3 }, true);
  t.mock.timers.tick(400);
  assert.deepEqual([moves.splice(0), drawn.x], [[[332, true]], 337]);
  // It grows before the shift where there is room, and after it where the growth would leave the page area.
  place({ index: 1, count: 2 }, true);
  assert.deepEqual([moves.splice(0), drawn.x], [[[500, false]], 337]);
  t.mock.timers.tick(400);
  assert.deepEqual([moves.splice(0), drawn.x], [[[500, true]], 506]);
  place(null, true);
  assert.deepEqual(moves, []);
  t.mock.timers.tick(400);
  assert.deepEqual(moves.splice(0), [
    [500, true],
    [1006, false],
  ]);
  assert.equal(drawn.x, 0);

  place(halves, true);
  moves.length = 0;
  place(null, true);
  tab.view = null;
  t.mock.timers.tick(400);
  assert.deepEqual(moves, []);
});

test('dragging a divider resizes its two neighbours and stops at the minimum width', () => {
  const bounds = { x: 0, y: 0, width: 1006, height: 500 };
  const weights = layout.resizeWeights(bounds, undefined, 2, 0, 303);
  const [left, right] = [0, 1].map((index) => slotRect(bounds, { index, count: 2, weights }));
  assert.equal(left.width, 300);
  assert.equal(right.x + right.width, 1006);
  const squeezed = layout.resizeWeights(bounds, weights, 2, 0, 5);
  assert.equal(slotRect(bounds, { index: 0, count: 2, weights: squeezed }).width, layout.MIN_PANE_WIDTH);
});

test('splitting follows list order, caps the pane count and keeps the focused tab', () => {
  const manager = fixture();
  manager.split(['c', 'a']);
  assert.deepEqual(manager.splitTabIds, ['a', 'c']);
  assert.equal(manager.activeTabId, 'a');
  assert.deepEqual(manager.visibleIds(), ['a', 'c']);
  assert.deepEqual(manager.slotOf(manager.find('c')), { index: 1, count: 2 });

  manager.split(['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(manager.splitTabIds, ['a', 'c']);

  manager.splitWithActive('b');
  assert.deepEqual(manager.splitTabIds, ['a', 'c', 'b']);
  assert.equal(manager.canSplitWithActive('b'), false);
  manager.splitWithActive('d');
  assert.equal(manager.canSplitWithActive('e'), false);
});

test('split with a new tab opens a blank tab beside the active one and toggles off', () => {
  const manager = fixture(['a', 'b']);
  manager.open = () => {
    manager.tabs.push(manager.createRecord({ id: 'n', url: 'yalqen://newtab/' }));
    return 'n';
  };
  manager.splitWithNewTab();
  assert.deepEqual(manager.splitTabIds, ['a', 'n']);
  assert.equal(manager.activeTabId, 'n');
  manager.splitWithNewTab();
  assert.deepEqual(manager.splitTabIds, []);
});

test('a tab opened from a favorite goes to the end of the list, not under the favorites', () => {
  const manager = fixture(['fav', 'a', 'b']);
  manager.find('fav').pinnedUrl = 'https://fav.example/';
  manager.activeId = 'fav';
  manager.insertAfterActive(manager.createRecord({ id: 'child', url: 'https://child.example/' }));
  assert.deepEqual(
    manager.tabs.map((tab) => tab.id),
    ['fav', 'a', 'b', 'child'],
  );
  manager.activeId = 'a';
  manager.insertAfterActive(manager.createRecord({ id: 'next', url: 'https://next.example/' }));
  assert.deepEqual(
    manager.tabs.map((tab) => tab.id),
    ['fav', 'a', 'next', 'b', 'child'],
  );
});

test('dropping a tab on another opens them side by side and joins an existing split', () => {
  const manager = fixture();
  manager.splitInto('c', 'b');
  assert.deepEqual(manager.splitTabIds, ['b', 'c']);
  manager.splitInto('d', 'c');
  assert.deepEqual(manager.splitTabIds, ['b', 'c', 'd']);
  manager.splitInto('b', 'd');
  assert.deepEqual(manager.splitTabIds, ['b', 'c', 'd']);
  manager.splitInto('a', 'b');
  manager.splitInto('e', 'b');
  assert.deepEqual(manager.splitTabIds, ['b', 'c', 'd', 'a']);
});

test('sidebar rows reorder across plain tabs and opened favorites', () => {
  const manager = fixture(['fav', 'a', 'b']);
  manager.find('fav').pinnedUrl = 'https://fav.example/';
  manager.openedPinned.set('fav', null);
  const rows = () => manager.listOrder().map((tab) => tab.id);
  assert.deepEqual(rows(), ['fav', 'a', 'b']);
  manager.moveRow('fav', 'b', true);
  assert.deepEqual(rows(), ['a', 'b', 'fav']);
  manager.moveRow('b', 'a', false);
  assert.deepEqual(rows(), ['b', 'a', 'fav']);
  manager.moveRow('fav', 'a', false);
  assert.deepEqual(rows(), ['b', 'fav', 'a']);
  manager.moveRow('a', 'a', true);
  assert.deepEqual(rows(), ['b', 'fav', 'a']);
});

test('a split opened from outside its members focuses the first member', () => {
  const manager = fixture();
  manager.split(['d', 'c']);
  assert.equal(manager.activeTabId, 'c');
  assert.equal(manager.slotOf(manager.find('a')), null);
});

test('closing the focused pane hands focus to the remaining member and collapses the split', () => {
  const manager = fixture();
  manager.split(['a', 'c']);
  manager.closeApproved('a');
  assert.equal(manager.activeTabId, 'c');
  assert.deepEqual(manager.splitTabIds, []);
});

test('a tab joins only one split and exiting removes the whole split', () => {
  const manager = fixture();
  manager.split(['a', 'b']);
  manager.split(['b', 'c']);
  assert.deepEqual(manager.splits, [['b', 'c']]);
  manager.unsplit('c');
  assert.deepEqual(manager.splitTabIds, []);
});

test('splits and their pane sizes come back after a restart', () => {
  const manager = fixture();
  const changes = [];
  manager.options.onChange = (persist) => changes.push(persist);
  manager.split(['c', 'a'], true);
  manager.split(['d', 'e']);
  manager.activeId = 'a';
  manager.placement.bounds = { x: 0, y: 0, width: 1006, height: 500 };
  manager.resizeSplit(0, 303);
  assert.equal(changes.at(-1), 'lazy');

  const saved = JSON.parse(JSON.stringify(manager.toSavedWindow()));
  const restored = fixture([]);
  restored.restore(saved);
  assert.deepEqual(restored.splits, [
    ['c', 'a'],
    ['d', 'e'],
  ]);
  assert.equal(restored.activeTabId, 'a');
  assert.deepEqual(restored.slotOf(restored.find('a')), manager.slotOf(manager.find('a')));
  assert.ok(Math.abs(restored.slotOf(restored.find('a')).weights[0] - 0.3) < 1e-9);
  assert.deepEqual(restored.toSavedWindow().splits, saved.splits);

  assert.equal(manager.toSavedWindow('').splits, undefined);
  assert.equal(persistence.pinnedOnly(saved).splits, undefined);
});

test('a private pane is left out of the saved split', () => {
  const manager = fixture();
  manager.split(['a', 'b', 'c']);
  manager.splitWeights.set(manager.splits[0], [0.2, 0.3, 0.5]);
  manager.find('b').isPrivate = true;
  assert.deepEqual(manager.toSavedWindow().splits, [{ tabs: ['a', 'c'] }]);
  manager.find('c').isPrivate = true;
  assert.equal(manager.toSavedWindow().splits, undefined);
});

test('damaged saved splits are skipped and bad sizes fall back to equal panes', () => {
  const { tabs: saved } = fixture().toSavedWindow();
  const restored = (splits) => {
    const manager = fixture([]);
    manager.restore({ activeTabId: 'a', tabs: saved, splits });
    return manager;
  };
  for (const splits of [undefined, 'x', [null, 1, {}, { tabs: 'ab' }]]) assert.deepEqual(restored(splits).splits, []);
  assert.deepEqual(
    restored([
      { tabs: ['a', 'a'] },
      { tabs: ['a', 'gone'] },
      { tabs: ['a', 'b', 'c', 'd', 'e'] },
      { tabs: ['a', 'b'] },
      { tabs: ['b', 'c'] },
    ]).splits,
    [['a', 'b']],
  );
  for (const weights of [[1], [0, 1], [2, 2], [-1, 2], ['0.5', 0.5], [null, 1]])
    assert.deepEqual(restored([{ tabs: ['a', 'b'], weights }]).slotOf({ id: 'a' }), { index: 0, count: 2 });
});

test('a full-screen pane takes the whole page while the split stays', () => {
  const manager = fixture();
  manager.split(['a', 'b']);
  manager.find('a').fullScreen = true;
  assert.deepEqual(manager.visibleIds(), ['a']);
  assert.equal(manager.slotOf(manager.find('a')), null);
  assert.deepEqual(manager.splitTabIds, ['a', 'b']);
});

test('tab menu offers to join or leave a split', () => {
  i18n.setLocale('en');
  const called = [];
  const actions = {
    togglePin() {},
    toggleMute() {},
    discard() {},
    close() {},
    duplicate() {},
    closeOthers() {},
    closeRight() {},
    splitWithActive: () => called.push('join'),
    unsplit: () => called.push('leave'),
  };
  const tab = { pinned: false, isPrivate: false, url: 'https://example.com/', live: true };
  const labels = (availability) =>
    menus
      .tabMenuTemplate(tab, false, actions, { others: true, right: true, ...availability })
      .map(({ label }) => label);
  assert.ok(labels({ splitWithActive: true }).includes('Open in Split View'));
  assert.ok(labels({ inSplit: true, splitWithActive: true }).includes('Exit Split View'));
  assert.ok(!labels({ inSplit: true }).includes('Open in Split View'));
  assert.ok(labels({ selected: 3, splitSelected: true }).includes('Open 3 Tabs in Split View'));
  assert.ok(!labels({ selected: 5 }).some((label) => label?.includes('Split View')));
});

function liveFixture(ids = ['a', 'b', 'c']) {
  const children = [];
  const contentView = {
    children,
    addChildView(view) {
      const index = children.indexOf(view);
      if (index >= 0) children.splice(index, 1);
      children.push(view);
    },
    removeChildView(view) {
      const index = children.indexOf(view);
      if (index >= 0) children.splice(index, 1);
    },
  };
  const manager = new tabs.TabManager({
    window: { contentView },
    freezeBackground: () => false,
    reducedMotion: () => true,
    onHtmlFullScreenChange() {},
    onChange() {},
    onPrivateEnded() {},
    closed: [],
  });
  for (const id of ids) {
    const tab = manager.createRecord({ id, url: `https://${id}.example/` });
    tab.view = {
      id,
      bounds: null,
      webContents: { send() {}, focus() {}, getZoomFactor: () => 1, isDestroyed: () => true },
      setBounds(bounds) {
        this.bounds = bounds;
      },
      setBorderRadius() {},
    };
    manager.tabs.push(tab);
  }
  manager.setPageLayout({ x: 0, y: 0, width: 1006, height: 600 }, 0);
  manager.activate('a');
  const attached = () => children.map(({ id }) => id);
  const width = (id) => manager.find(id).view.bounds.width;
  return { manager, attached, width };
}

test('views attach and detach as focus moves into, within and out of a split', () => {
  const { manager, attached, width } = liveFixture();
  assert.deepEqual(attached(), ['a']);
  assert.equal(width('a'), 1006);

  manager.split(['a', 'b']);
  assert.deepEqual(attached(), ['a', 'b']);
  assert.equal(width('a'), 500);
  assert.equal(manager.find('b').view.bounds.x, 506);

  manager.activate('b');
  assert.equal(manager.activeTabId, 'b');
  assert.deepEqual(attached(), ['a', 'b']);

  manager.activate('c');
  assert.deepEqual(attached(), ['c']);
  assert.equal(width('c'), 1006);

  manager.activate('a');
  assert.deepEqual(attached(), ['a', 'b']);
});

test('closing the focused pane leaves its partner at full width', () => {
  const { manager, attached, width } = liveFixture();
  manager.split(['a', 'b']);
  manager.closeApproved('a');
  assert.equal(manager.activeTabId, 'b');
  assert.deepEqual(attached(), ['b']);
  assert.equal(width('b'), 1006);
});

test('closing a background pane widens the focused one', () => {
  const { manager, attached, width } = liveFixture();
  manager.split(['a', 'b']);
  manager.closeApproved('b');
  assert.equal(manager.activeTabId, 'a');
  assert.deepEqual(attached(), ['a']);
  assert.equal(width('a'), 1006);
});

test('full screen hides the partner, and switching to it then shows it again', () => {
  const { manager, attached, width } = liveFixture();
  manager.split(['a', 'b']);
  manager.find('a').fullScreen = true;
  manager.showVisible();
  assert.deepEqual(attached(), ['a']);
  assert.equal(width('a'), 1006);

  manager.activate('b');
  assert.deepEqual(attached(), ['a', 'b']);
  assert.equal(width('b'), 500);

  manager.find('a').fullScreen = false;
  manager.showVisible();
  assert.deepEqual(attached(), ['a', 'b']);
});

test('a dropped tab joins on the side it was released over', () => {
  const manager = fixture();
  manager.splitWithActive('c', 'left');
  assert.deepEqual(manager.splitTabIds, ['c', 'a']);
  manager.splitWithActive('d', 'right');
  assert.deepEqual(manager.splitTabIds, ['c', 'a', 'd']);
  manager.splitWithActive('e', 'anything');
  assert.deepEqual(manager.splitTabIds, ['c', 'a', 'd', 'e']);
});

test('dragging over the page makes room on the hovered side and clears on drop', () => {
  const { manager, attached, width } = liveFixture();
  manager.previewSplit('b', 'left');
  assert.deepEqual(attached(), ['a']);
  assert.equal(width('a'), 500);
  assert.equal(manager.find('a').view.bounds.x, 506);

  manager.previewSplit('a', 'right');
  assert.equal(width('a'), 1006);

  manager.previewSplit('b', 'right');
  assert.equal(manager.find('a').view.bounds.x, 0);
  manager.previewSplit(null, 'right');
  assert.equal(width('a'), 1006);

  manager.previewSplit('b', 'left');
  manager.splitWithActive('b', 'left');
  assert.deepEqual(manager.splitTabIds, ['b', 'a']);
  assert.deepEqual(attached(), ['a', 'b']);
  assert.equal(manager.find('b').view.bounds.x, 0);
  assert.equal(manager.find('a').view.bounds.x, 506);
});

test('closing a restored pane keeps its partner active and drops obsolete widths from the next session', () => {
  const original = fixture(['a', 'b', 'c']);
  original.split(['a', 'b', 'c']);
  original.placement.bounds = { x: 0, y: 0, width: 1006, height: 500 };
  original.resizeSplit(0, 250);
  const saved = original.toSavedWindow();
  assert.equal(saved.splits[0].weights.length, 3);

  const restored = fixture([]);
  restored.restore(saved);
  restored.close('a');
  assert.equal(restored.activeTabId, 'b');
  assert.deepEqual(restored.toSavedWindow().splits, [{ tabs: ['b', 'c'] }]);
  assert.deepEqual(
    restored.options.closed.map((tab) => tab.id),
    ['a'],
  );
  restored.reopenClosed('a');
  assert.equal(restored.activeUrl, 'https://a.example/');
  assert.deepEqual(restored.splitTabIds, ['b', 'c']);
  assert.equal(restored.options.closed.length, 0);
});

test('a workspace import invalidates a pending window close without changing existing panes', async () => {
  const manager = fixture(['a', 'b']);
  manager.split(['a', 'b']);
  const approval = await manager.confirmCloseAll();
  assert.equal(approval(), true);
  manager.importIntoSpace(fixture(['c']).toSavedWindow(), manager.activeSpaceId);
  assert.equal(approval(), false);
  assert.deepEqual(manager.splitTabIds, ['a', 'b']);
  assert.deepEqual(
    manager.toSavedWindow().tabs.map((tab) => tab.id),
    ['a', 'b', 'c'],
  );
});
