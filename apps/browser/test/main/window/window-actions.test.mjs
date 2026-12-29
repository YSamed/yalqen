import assert from 'node:assert/strict';
import { test } from 'node:test';
import actions from '../../../dist/main/window/window-actions.js';

const { runWindowAction } = actions;

function fakeContext({ isPrivate = false } = {}) {
  const calls = [];
  const record =
    (name, result) =>
    (...args) => {
      calls.push([name, ...args]);
      return result;
    };
  const tabs = new Proxy(
    { activeTabId: 'tab-1' },
    { get: (target, key) => (key in target ? target[key] : record(`tabs.${String(key)}`)) },
  );
  const context = {
    owner: { isPrivate, webApp: null, window: { isDestroyed: () => false } },
    app: { favorites: { has: (url) => url === 'https://saved.test/' } },
    tabs,
    notice: { show: record('notice') },
    tooltip: { show: record('tooltip.show'), hide: record('tooltip.hide') },
    preview: { hide: record('preview.hide'), release: record('preview.release') },
    popup: record('popup'),
    createSpace: record('createSpace'),
    goInHistory: record('goInHistory'),
    openInput: record('openInput'),
    toggleFavorite: record('toggleFavorite'),
    setTitleBarTone: record('setTitleBarTone'),
  };
  return { context, calls };
}

test('actions reach the same tab and window calls the switch made', () => {
  const { context, calls } = fakeContext();
  runWindowAction(context, { type: 'new-tab', url: 'https://a.test/' });
  runWindowAction(context, { type: 'activate-tab', id: 'tab-2', animate: true });
  runWindowAction(context, { type: 'activate-tab', id: 'tab-3' });
  runWindowAction(context, { type: 'go-back' });
  runWindowAction(context, { type: 'navigate', input: 'yalqen' });
  runWindowAction(context, { type: 'stop' });
  runWindowAction(context, { type: 'hide-tooltip' });
  runWindowAction(context, { type: 'create-space' });
  assert.deepEqual(calls, [
    ['tabs.openInActiveMode', 'https://a.test/'],
    ['tabs.activate', 'tab-2', true],
    ['tabs.activate', 'tab-3', false],
    ['goInHistory', 'back'],
    ['openInput', 'yalqen'],
    ['tabs.stop'],
    ['tooltip.hide'],
    ['createSpace'],
  ]);
});

test('actions keep their own checks on what the renderer sent', () => {
  const { context, calls } = fakeContext();
  runWindowAction(context, { type: 'set-titlebar-tone', tone: 'dark' });
  runWindowAction(context, { type: 'set-titlebar-tone', tone: 'blue' });
  runWindowAction(context, { type: 'open-favorite', url: 'https://saved.test/' });
  runWindowAction(context, { type: 'open-favorite', url: 'https://other.test/' });
  runWindowAction(context, { type: 'set-tab-mode', mode: 'not-a-mode' });
  runWindowAction(context, { type: 'resize-device', width: '390', height: '844' });
  assert.deepEqual(calls, [
    ['setTitleBarTone', 'dark'],
    ['setTitleBarTone', null],
    ['tabs.openOrActivate', 'https://saved.test/'],
    ['tabs.resizeDevice', { width: 390, height: 844 }],
  ]);
});

test('a private window skips the actions it skipped before', () => {
  const { context, calls } = fakeContext({ isPrivate: true });
  runWindowAction(context, { type: 'open-favorite-menu', url: 'https://saved.test/' });
  runWindowAction(context, { type: 'export-spaces' });
  runWindowAction(context, { type: 'import-space' });
  assert.deepEqual(calls, []);
});

test('a type that no handler names is ignored, including inherited object keys', () => {
  const { context, calls } = fakeContext();
  for (const type of ['unknown-action', 'constructor', 'toString', '__proto__', 'hasOwnProperty'])
    assert.doesNotThrow(() => runWindowAction(context, { type }));
  assert.deepEqual(calls, []);
});

test('organizing lists each new folder with its site icons in the notice', async () => {
  const { context, calls } = fakeContext();
  const groups = [
    { name: 'Roma otel', reason: 'opener', tabIds: ['a', 'b'] },
    { name: 'Svelte', reason: 'words', tabIds: ['c', 'd'] },
  ];
  const motions = [];
  context.tabs = {
    organizeSuggestions: () => groups,
    applyOrganize: (applied, announce) => {
      announce({ undo: false, groups: applied.slice(0, 1) });
      return 1;
    },
    faviconsOf: (ids) => ids.map((id) => `https://${id}.test/favicon.ico`),
    activeContents: () => null,
  };
  context.app.confirmDialog = { confirm: async () => true };
  context.announceOrganize = (motion) => motions.push(motion);
  runWindowAction(context, { type: 'organize-tabs' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(motions.length, 1);
  const [[, lines]] = calls.filter(([name]) => name === 'notice');
  assert.deepEqual(lines[1], {
    text: 'Roma otel',
    icons: ['https://a.test/favicon.ico', 'https://b.test/favicon.ico'],
  });
  assert.equal(lines.length, 3);
});

test('a tab dragged out of the window opens in a new window at the drop point', () => {
  const { context, calls } = fakeContext();
  context.owner.moveTabToNewWindow = (...args) => calls.push(['moveTabToNewWindow', ...args]);
  runWindowAction(context, { type: 'move-tab-to-new-window', id: 'tab-2', x: 300, y: 200 });
  runWindowAction(context, { type: 'move-tab-to-new-window', id: 'tab-3', x: 'bad', y: 1 });
  assert.deepEqual(calls, [
    ['moveTabToNewWindow', 'tab-2', { x: 300, y: 200 }],
    ['moveTabToNewWindow', 'tab-3', undefined],
  ]);
});

test('the separate button ends the split', () => {
  const { context, calls } = fakeContext();
  runWindowAction(context, { type: 'unsplit-tab', id: 'tab-2' });
  assert.deepEqual(calls, [['tabs.unsplit', 'tab-2']]);
});
