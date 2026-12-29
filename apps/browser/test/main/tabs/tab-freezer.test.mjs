import assert from 'node:assert/strict';
import { test } from 'node:test';
import freezerModule from '../../../dist/main/tabs/tab-freezer.js';
import tabModule from '../../../dist/main/tabs/tab.js';

const { TabFreezer, FREEZE_IDLE_MS, keepsPlaying } = freezerModule;
const { createTab } = tabModule;

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const commands = [];
  let attached = false;
  let active = false;
  let awake = false;
  const tab = createTab({ url: 'https://example.com/' });
  tab.view = {
    webContents: {
      isDestroyed: () => false,
      isCurrentlyAudible: () => false,
      isDevToolsOpened: () => false,
      debugger: {
        isAttached: () => attached,
        attach: () => {
          attached = true;
        },
        detach: () => {
          attached = false;
        },
        sendCommand: async (method, params) => {
          commands.push({ method, ...params });
        },
      },
    },
  };
  const freezer = new TabFreezer({
    enabled: () => true,
    isActive: () => active,
    keepsAwake: () => awake,
    hasLiveChild: () => false,
    needsDebugger: () => false,
    changed() {},
  });
  return {
    tab,
    freezer,
    commands,
    activate: () => {
      active = true;
    },
    keepAwake: () => {
      awake = true;
    },
  };
}

test('rapid return to a tab avoids freeze and resume protocol work', async (t) => {
  const f = fixture(t);
  f.freezer.maybeFreeze(f.tab);
  t.mock.timers.tick(FREEZE_IDLE_MS - 1);
  assert.equal(f.tab.frozen, false);
  assert.deepEqual(f.commands, []);
  f.activate();
  await f.freezer.unfreeze(f.tab);
  t.mock.timers.tick(FREEZE_IDLE_MS);
  assert.deepEqual(f.commands, []);
});

test('an idle background tab still freezes and resumes', async (t) => {
  const f = fixture(t);
  f.freezer.maybeFreeze(f.tab);
  f.freezer.maybeFreeze(f.tab);
  t.mock.timers.tick(FREEZE_IDLE_MS);
  assert.equal(f.tab.frozen, true);
  await new Promise((resolve) => setImmediate(resolve));
  await f.freezer.unfreeze(f.tab);
  assert.equal(f.tab.frozen, false);
  assert.deepEqual(
    f.commands.map((command) => command.state ?? command.method),
    ['frozen', 'HeapProfiler.collectGarbage', 'active'],
  );
});

test('a tab that resumes before its freeze settles is not swept for garbage', async (t) => {
  const f = fixture(t);
  f.freezer.maybeFreeze(f.tab);
  t.mock.timers.tick(FREEZE_IDLE_MS);
  await f.freezer.unfreeze(f.tab);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    f.commands.map((command) => command.state ?? command.method),
    ['frozen', 'active'],
  );
});

test('a delayed freeze rechecks loading and media protection', (t) => {
  const f = fixture(t);
  f.freezer.maybeFreeze(f.tab);
  f.tab.loading = true;
  t.mock.timers.tick(FREEZE_IDLE_MS);
  assert.deepEqual(f.commands, []);
  f.tab.loading = false;
  f.tab.playingMedia = 1;
  f.tab.soundAt = Date.now();
  f.freezer.maybeFreeze(f.tab);
  assert.deepEqual(f.commands, []);
  f.tab.playingMedia = 0;
  f.tab.soundAt = 0;
  f.freezer.maybeFreeze(f.tab);
  assert.equal(f.tab.frozen, true);
});

test('disposing a view cancels its pending freeze', (t) => {
  const f = fixture(t);
  f.freezer.maybeFreeze(f.tab);
  f.freezer.cancel(f.tab);
  t.mock.timers.tick(FREEZE_IDLE_MS);
  assert.deepEqual(f.commands, []);
});

test('a floating video keeps its muted tab awake', () => {
  const tab = createTab({ url: 'https://example.com/' });
  assert.equal(keepsPlaying(tab), false);
  tab.pip = true;
  assert.equal(keepsPlaying(tab), true);
});

test('a site the user keeps awake is never frozen, even when the idle timer fires', (t) => {
  const f = fixture(t);
  f.freezer.maybeFreeze(f.tab);
  f.keepAwake();
  t.mock.timers.tick(FREEZE_IDLE_MS);
  assert.equal(f.tab.frozen, false);
  f.freezer.maybeFreeze(f.tab);
  t.mock.timers.tick(FREEZE_IDLE_MS);
  assert.equal(f.tab.frozen, false);
  assert.deepEqual(f.commands, []);
});

test('a tab that reads aloud stays awake although its page counts as silent', (t) => {
  const f = fixture(t);
  f.tab.readingAloud = true;
  f.freezer.maybeFreeze(f.tab);
  t.mock.timers.tick(FREEZE_IDLE_MS * 2);
  assert.equal(f.tab.frozen, false);
  f.tab.readingAloud = false;
  f.freezer.maybeFreeze(f.tab);
  assert.equal(f.tab.frozen, true);
});

test('a woken background tab runs for the given time and then freezes again', async (t) => {
  const f = fixture(t);
  f.tab.inactiveSince = 0;
  f.freezer.maybeFreeze(f.tab);
  assert.equal(f.tab.frozen, true);
  await f.freezer.wakeFor(f.tab, 60_000);
  f.freezer.maybeFreeze(f.tab);
  t.mock.timers.tick(59_999);
  assert.equal(f.tab.frozen, false);
  t.mock.timers.tick(1);
  assert.equal(f.tab.frozen, true);
});
