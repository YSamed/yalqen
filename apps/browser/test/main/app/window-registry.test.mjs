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
