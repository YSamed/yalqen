import assert from 'node:assert/strict';
import { test } from 'node:test';
import tabs from '../../../dist/main/tabs/tabs.js';

// `*` marks a pinned tab and `+` a pinned tab with a row of its own; only the tile of the others is there.
function fixture(names, { closes = false } = {}) {
  const asked = [];
  const manager = new tabs.TabManager({
    window: { contentView: { removeChildView() {}, children: [] } },
    closed: [],
    spaceIds: () => ['work'],
    freezeBackground: () => false,
    onChange() {},
    onHtmlFullScreenChange() {},
    closeWhenEmpty: () => {
      asked.push('close');
      return closes;
    },
  });
  manager.activate = (id) => {
    manager.activeId = id;
  };
  manager.showVisible = () => {};
  for (const name of names) {
    const id = name.replace(/^[*+]/, '');
    const url = `https://${id}.example/`;
    manager.tabs.push(manager.createRecord({ id, url, pinnedUrl: id === name ? null : url }));
    if (name.startsWith('+')) manager.openedPinned.set(id, null);
  }
  manager.activeId = manager.tabs[0]?.id ?? null;
  return { asked, manager };
}

const rows = (manager) => manager.listOrder().map(({ id }) => id);

test('closing the last open tab leaves a search page without a row', () => {
  const { asked, manager } = fixture(['a', '*pin']);
  manager.close('a');
  assert.deepEqual(asked, ['close']);
  assert.equal(manager.showsSearchPage, true);
  assert.equal(manager.activeUrl, 'yalqen://newtab/');
  assert.deepEqual(rows(manager), []);
  assert.deepEqual(
    manager.options.closed.map(({ id }) => id),
    ['a'],
  );
});

test('a window that closes with its last tab gets no page', () => {
  const { manager } = fixture(['a', '*pin'], { closes: true });
  manager.close('a');
  assert.equal(manager.activeTabId, null);
  assert.deepEqual(
    manager.tabs.map(({ id }) => id),
    ['pin'],
  );
});

test('closing every selected tab counts as closing the last one', async () => {
  const { asked, manager } = fixture(['a', 'b', '*pin'], { closes: true });
  manager.selectTab('b', 'range');
  assert.equal(await manager.closeSelected(), true);
  assert.deepEqual(asked, ['close']);
  assert.equal(manager.activeTabId, null);
});

test('an open pinned tab takes over, and closing it too leaves the window empty', () => {
  const { asked, manager } = fixture(['a', '*tile', '+open']);
  manager.close('a');
  assert.equal(manager.activeTabId, 'open');
  assert.deepEqual(asked, []);
  manager.close('open');
  assert.deepEqual(asked, ['close']);
  assert.equal(manager.showsSearchPage, true);
});

test('tabs left in another space keep the window open', () => {
  const { asked, manager } = fixture(['a', 'b'], { closes: true });
  manager.tabs[1].space = 'work';
  manager.close('a');
  assert.deepEqual(asked, []);
  assert.equal(manager.showsSearchPage, true);
});

test('the only temporary tab can move out, and its neighbor is never a closed pinned tab', () => {
  const { asked, manager } = fixture(['a', '*tile'], { closes: true });
  assert.equal(manager.opensMoreThan('a'), false);
  assert.equal(manager.detach('a').id, 'a');
  assert.deepEqual(asked, ['close']);
  assert.equal(manager.activeTabId, null);

  const other = fixture(['a', '*tile', 'b']).manager;
  assert.equal(other.opensMoreThan('a'), true);
  other.detach('a');
  assert.equal(other.activeTabId, 'b');
});

test('the search page cannot move out, is not remembered as closed and comes back after a restart', () => {
  const { manager } = fixture(['a']);
  manager.close('a');
  const page = manager.activeTabId;
  assert.equal(manager.detach(page), null);
  const saved = manager.toSavedWindow();
  assert.equal(saved.activeTabId, page);
  assert.equal(saved.tabs[0].unlisted, true);
  manager.close(page);
  assert.deepEqual(
    manager.options.closed.map(({ id }) => id),
    ['a'],
  );
  const restored = fixture([]).manager;
  restored.restore(saved);
  assert.equal(restored.showsSearchPage, true);
  assert.deepEqual(rows(restored), []);
});
