import assert from 'node:assert/strict';
import { test } from 'node:test';
import registryModule from '../../../dist/main/app/window-registry.js';

const page = (name) => ({ name });
const open = (registry, name, options = {}) => {
  const contents = page(name);
  const window = {
    name,
    isPrivate: false,
    isDeveloper: false,
    webApp: null,
    tabs: { hasContents: (candidate) => candidate === contents },
    contents,
    ...options,
  };
  registry.add(window);
  return window;
};

test('the window used last comes first, and the main window is the first regular one', () => {
  const registry = registryModule.createWindowRegistry();
  assert.equal(registry.mainWindow(), null);
  const first = open(registry, 'first');
  const second = open(registry, 'second');
  const hidden = open(registry, 'private', { isPrivate: true });
  open(registry, 'app', { webApp: { id: 'app' } });
  registry.setCurrent(hidden);
  assert.deepEqual(
    registry.focusedFirst().map(({ name }) => name),
    ['private', 'first', 'second', 'app'],
  );
  assert.equal(registry.mainWindow(), first);
  registry.setCurrent(second);
  assert.equal(registry.mainWindow(), second);
});

test('a page belongs to its own window, and an unknown page falls back to the window used last', () => {
  const registry = registryModule.createWindowRegistry();
  const regular = open(registry, 'regular');
  const developer = open(registry, 'developer', { isDeveloper: true });
  assert.equal(registry.ownerOf(regular.contents), regular);
  assert.equal(registry.ownerOf(page('elsewhere')), undefined);
  assert.equal(registry.windowOf(page('elsewhere')), developer);
  assert.equal(registry.owned(page('elsewhere')), false);
  assert.equal(registry.inRegularWindow(regular.contents), true);
  assert.equal(registry.inRegularWindow(developer.contents), false);
});

test('closing the window used last hands over to the newest one left', () => {
  const registry = registryModule.createWindowRegistry();
  const first = open(registry, 'first');
  const second = open(registry, 'second');
  const third = open(registry, 'third');
  registry.closed(first);
  assert.equal(registry.current(), third);
  registry.closed(third);
  assert.equal(registry.current(), second);
  registry.closed(second);
  assert.equal(registry.current(), null);
  assert.deepEqual(registry.windows, []);
});

test('a tab dropped on the screen finds the window used last there, without the one it comes from', () => {
  const registry = registryModule.createWindowRegistry();
  const at = (x, options = {}) => ({
    window: {
      getBounds: () => ({ x, y: 0, width: 100, height: 100 }),
      isDestroyed: () => false,
      isVisible: () => true,
      isMinimized: () => false,
      isFullScreen: () => false,
      ...options,
    },
  });
  const left = open(registry, 'left', at(0));
  const middle = open(registry, 'middle', at(50));
  const right = open(registry, 'right', at(100));
  const minimized = open(registry, 'minimized', at(300, { isMinimized: () => true }));
  open(registry, 'full screen', at(400, { isFullScreen: () => true }));
  const elsewhere = open(registry, 'elsewhere', { ...at(500), outOfSight: true });
  registry.setCurrent(right);
  registry.setCurrent(left);
  const found = (x, except) => registry.windowAt({ x, y: 50 }, except)?.name ?? null;
  assert.equal(found(60, middle), 'left');
  assert.equal(found(60, left), 'middle');
  assert.equal(found(120, left), 'right');
  assert.equal(found(100, right), 'middle');
  assert.equal(found(320, left), null);
  assert.equal(found(420, left), process.platform === 'darwin' ? null : 'full screen');
  assert.equal(found(250, minimized), null);
  assert.equal(found(520, left), null);
  elsewhere.outOfSight = false;
  assert.equal(found(520, left), 'elsewhere');
  registry.closed(right);
  assert.equal(found(120, left), 'middle');
});

test('every window is visited even when one of them closes on the way', () => {
  const registry = registryModule.createWindowRegistry();
  const seen = [];
  for (const name of ['a', 'b', 'c']) open(registry, name);
  registry.each((window) => {
    seen.push(window.name);
    registry.remove(window);
  });
  assert.deepEqual(seen, ['a', 'b', 'c']);
});
