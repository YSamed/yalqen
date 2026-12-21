import assert from 'node:assert/strict';
import { test } from 'node:test';
import command from '../../../dist/main/window/window-command-bar.js';

test('sidebar menus read the current space and anchor and isolate private history', async () => {
  const actions = [];
  const reads = [];
  const owner = {
    window: {},
    profile: 'personal',
    tabs: { activeSpaceId: 'work' },
    state: () => ({ tabs: [], spaces: [], downloads: { active: 0 }, zoom: 1 }),
    accent: () => '#fff',
    menuTint: () => null,
    handleAction: (action) => actions.push(action),
  };
  let opened;
  const app = {
    library: (space) => ({
      history: {
        recentPages() {
          reads.push(space);
          return [{ title: space, url: 'https://' + space + '.example/' }];
        },
      },
      bookmarks: { bookmarks: () => [] },
    }),
    commandBar: {
      open: (host, { menu }) => {
        opened = { host, menu };
      },
    },
  };
  const bar = new command.WindowCommandBar(owner, app, () => 'opaque');
  const anchor = { x: 1, y: 2, width: 30, height: 20 };
  await bar.openSidebarMenu('tabs', anchor, null);
  assert.equal(opened.menu.history[0].title, 'work');
  assert.ok(opened.menu.commands.includes('import-space'));
  owner.tabs.activeSpaceId = 'home';
  const next = { ...anchor, x: 50 };
  await bar.openSidebarMenu('tabs', next, null);
  assert.equal(opened.menu.history[0].title, 'home');
  opened.host.onSidebarMenu({ type: 'sidebar-command', command: 'extensions' });
  assert.deepEqual(actions, [{ type: 'open-extensions-menu', anchor: next }]);
  owner.profile = 'private';
  await bar.openSidebarMenu('tabs', anchor, null);
  assert.deepEqual(opened.menu.history, []);
  assert.ok(!opened.menu.commands.includes('import-space'));
  assert.deepEqual(reads, ['work', 'home']);
});
