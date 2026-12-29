import assert from 'node:assert/strict';
import { test } from 'node:test';
import command from '../../../dist/main/window/window-command-bar.js';

test('sidebar menus read the current space and anchor and isolate private history', async () => {
  const actions = [];
  const reads = [];
  const owner = {
    window: {},
    extensionActions: {
      menuRows: () => [{ id: 'ext', title: 'Reader', icon: null, enabled: true }],
      pinExtension: (...pin) => actions.push(pin),
    },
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
    settings: { get: () => ({ sidebarFooterItems: [] }) },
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
  const footer = { ...anchor, y: 90 };
  await bar.openSidebarMenu('tabs', next, footer);
  assert.equal(opened.menu.history[0].title, 'home');
  opened.host.onSidebarMenu({ type: 'sidebar-command', command: 'extensions' });
  assert.equal(opened.menu.kind, 'extensions');
  assert.deepEqual([opened.menu.anchor, opened.menu.footer.rect], [next, footer]);
  assert.equal(opened.menu.extensions[0].id, 'ext');
  opened.host.onSidebarMenu({ type: 'pin-extension', id: 'ext' });
  assert.deepEqual(actions, [['ext']]);
  owner.isPrivate = true;
  await bar.openSidebarMenu('extensions', next, footer);
  assert.equal(opened.menu.footer, null);
  owner.profile = 'private';
  await bar.openSidebarMenu('tabs', anchor, null);
  assert.deepEqual(opened.menu.history, []);
  assert.ok(!opened.menu.commands.includes('import-space'));
  assert.deepEqual(reads, ['work', 'home']);
});

function commandWindow({ isPrivate = false, closedTabs = [{}], webApp = null } = {}) {
  const calls = [];
  const spaces = isPrivate
    ? []
    : [
        { id: '', name: 'Main', icon: null },
        { id: 'work', name: 'Work', icon: null },
      ];
  const owner = {
    window: {},
    isPrivate,
    webApp,
    uiContents: { focus: () => calls.push('focus interface') },
    tabs: {
      activeUrl: 'https://a.test/',
      activeIsPrivate: true,
      activeSession: () => ({ preconnect: () => {} }),
      activeTabId: 'a',
      activeSpaceId: '',
      splitOf: () => undefined,
      focusActive: () => calls.push('focus page') > 0,
      reopenClosed: () => calls.push('reopen'),
      openArchive: () => calls.push('archive'),
      openDownloads: () => calls.push('downloads'),
    },
    state: () => ({ spaces, activeSpaceId: '' }),
    accent: () => '#fff',
    menuTint: () => null,
    pageBounds: {},
    handleAction: (action) => calls.push(action),
    runDevCommand: (id) => calls.push(`dev ${id}`),
    showLinkHints: () => calls.push('hints'),
  };
  let host;
  let shown;
  const app = {
    closedTabs,
    settings: { get: () => ({ shortcuts: { newTab: 'CmdOrCtrl+E' } }) },
    searchEngine: () => ({ placeholder: '', template: 'https://search.test/?q=%s' }),
    extensionBridge: { newTabOverride: () => null, omniboxInput: () => false, omniboxSubmit: () => false },
    commandBar: {
      open: (opened) => (host = opened),
      showSuggestions: (_window, _input, list) => (shown = list),
    },
  };
  const bar = new command.WindowCommandBar(owner, app, () => 'opaque');
  bar.openAddress();
  const list = (input) => {
    host.onInput(input);
    return shown;
  };
  return { calls, host, list, ids: () => list('>').map((item) => item.commandId) };
}

test('> lists the everyday commands first, with the shortcut the person chose', () => {
  const { list, ids } = commandWindow();
  assert.deepEqual(ids().slice(0, 13), [
    'new-tab',
    'close-tab',
    'reopen-closed-tab',
    'split-new-tab',
    'link-hints',
    'toggle-sidebar',
    'clean-tabs',
    'open-history',
    'open-downloads',
    'open-bookmarks',
    'open-archive',
    'open-settings',
    'switch-space:work',
  ]);
  assert.equal(list('>')[0].hint, process.platform === 'darwin' ? '⌘E' : 'Ctrl+E');
  assert.ok(ids().includes('hard-reload'));
  assert.equal(list('>work')[0].commandId, 'switch-space:work');
});

test('a window leaves out the commands that do not apply to it', () => {
  const absent = ['reopen-closed-tab', 'open-archive', 'switch-space:work'];
  assert.ok(
    !commandWindow({ isPrivate: true })
      .ids()
      .some((id) => absent.includes(id)),
  );
  assert.ok(!commandWindow({ closedTabs: [] }).ids().includes('reopen-closed-tab'));
  assert.deepEqual(commandWindow({ webApp: {} }).ids().slice(0, 2), ['link-hints', 'hard-reload']);
});

test('only a command the window offers runs, so an unknown space id does nothing', () => {
  const { host, calls } = commandWindow();
  host.onRunCommand('switch-space:work');
  assert.deepEqual(calls.splice(0), ['focus page', { type: 'switch-space', id: 'work' }]);
  for (const id of ['switch-space:gone', 'switch-space:', 'constructor', 'rm -rf']) host.onRunCommand(id);
  assert.deepEqual(new Set(calls.splice(0)), new Set(['focus page']));
  host.onRunCommand('devtools');
  assert.deepEqual(calls.splice(0), ['dev devtools']);
  host.onSubmit('>reopen', 'navigate');
  assert.deepEqual(calls.splice(0), ['focus page', 'reopen']);
  const hidden = commandWindow({ isPrivate: true });
  hidden.host.onRunCommand('reopen-closed-tab');
  assert.deepEqual(hidden.calls, ['focus page']);
});
