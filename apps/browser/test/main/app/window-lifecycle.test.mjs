import assert from 'node:assert/strict';
import { test } from 'node:test';
import lifecycleModule from '../../../dist/main/app/window-lifecycle.js';
import registryModule from '../../../dist/main/app/window-registry.js';

function setup() {
  const calls = [];
  const note =
    (name) =>
    (...args) =>
      void calls.push(args.length > 0 && typeof args[0] !== 'object' ? [name, args[0]] : name);
  const registry = registryModule.createWindowRegistry();
  const quit = { isQuitting: false, lastWindowClosing: note('last window') };
  const lifecycle = lifecycleModule.createWindowLifecycle({
    registry,
    sharedTabs: { changed: note('share'), activityOf: () => null },
    quit,
    store: { scheduleSave: (_snapshot, delay) => calls.push(['save', delay ?? 'soon']) },
    settingsWindow: { close: note('close settings') },
    developer: {
      clearStorageData: note('forget developer'),
      clearCache() {},
      clearAuthCache() {},
      closeAllConnections() {},
    },
    openWindow: (options) => calls.push(['open', options.isPrivate ? 'private' : 'other']),
    sessionSnapshot: () => ({ version: 2, windows: [] }),
    forgetPrivateData: note('forget private'),
    onSaved: note('sync'),
    onFocus: note('focus'),
  });
  const open = (options = {}) => {
    const { hasPrivateTabs = false, hasDeveloperTabs = false, ...rest } = options;
    const window = { profile: 'daily', isDeveloper: false, tabs: { hasPrivateTabs, hasDeveloperTabs }, ...rest };
    registry.add(window);
    return window;
  };
  return { calls, lifecycle, open, quit, registry };
}

test('private data goes with the last private tab, not before', () => {
  const { calls, lifecycle, open } = setup();
  const other = open({ hasPrivateTabs: true });
  lifecycle.onPrivateTabsClosed();
  assert.deepEqual(calls, []);
  other.tabs.hasPrivateTabs = false;
  lifecycle.onPrivateTabsClosed();
  assert.deepEqual(calls, ['forget private']);
});

test('a private tab in a developer window keeps the private data of the other private tabs', () => {
  const { calls, lifecycle, open } = setup();
  const developer = open({ isDeveloper: true, hasPrivateTabs: true });
  lifecycle.onPrivateTabsClosed();
  assert.deepEqual(calls, []);
  developer.tabs.hasPrivateTabs = false;
  lifecycle.onPrivateTabsClosed();
  assert.deepEqual(calls, ['forget private']);
});

test('developer data goes with the last developer window or tab', () => {
  const { calls, lifecycle, open } = setup();
  const regular = open({ hasDeveloperTabs: true });
  const developer = open({ isDeveloper: true });
  lifecycle.onWindowClosed(developer);
  assert.deepEqual(calls, []);
  regular.tabs.hasDeveloperTabs = false;
  lifecycle.onDeveloperTabsClosed();
  assert.deepEqual(calls, ['forget developer']);
});

test('the last window ends the session, and another one only leaves the saved list', () => {
  const { calls, lifecycle, open, registry } = setup();
  const first = open();
  const second = open();
  lifecycle.onWindowClosing(second);
  assert.deepEqual(registry.windows, [first]);
  assert.deepEqual(calls, [['save', 'soon']]);
  lifecycle.onWindowClosing(first);
  assert.deepEqual(calls.at(-1), 'last window');
  assert.deepEqual(registry.windows, [first]);
  lifecycle.onWindowClosed(first);
  assert.deepEqual(calls.at(-1), 'close settings');
});

test('nothing is saved while Yalqen quits, and a lazy change waits longer', () => {
  const { calls, lifecycle, open, quit } = setup();
  const window = open();
  lifecycle.onWindowChange('lazy', window);
  const [, delay] = calls.find(([name]) => name === 'save');
  assert.ok(delay > 0);
  assert.ok(calls.includes('sync'));
  calls.length = 0;
  quit.isQuitting = true;
  lifecycle.onWindowChange('now', window);
  assert.deepEqual(calls, ['share']);
  lifecycle.onWindowChange(false, window);
  assert.deepEqual(calls, ['share']);
});

test('switching to a profile focuses its newest window or opens one', () => {
  const { calls, lifecycle, open } = setup();
  const from = open();
  open({ profile: 'private', focus: () => calls.push('older') });
  open({ profile: 'private', focus: () => calls.push('newest') });
  lifecycle.switchProfile('private', from);
  assert.deepEqual(calls, ['newest']);
  lifecycle.switchProfile('developer', from);
  assert.deepEqual(calls.at(-1), ['open', 'other']);
});
