import assert from 'node:assert/strict';
import { test } from 'node:test';
import windowTabs from '../../../dist/main/window/window-tabs.js';

const { windowTabOptions } = windowTabs;

test('window events keep swipe distances and persistence signals during tab setup', () => {
  const calls = [];
  const owner = {
    get tabs() {
      throw new Error('The TabManager is still being constructed');
    },
  };
  const options = windowTabOptions(
    owner,
    {},
    {
      onPageSwipe: (distance) => calls.push(['swipe', distance]),
      onChange: (persist) => calls.push(['change', persist]),
    },
  );
  options.onPageSwipe(-42.75);
  options.onChange('lazy');
  options.onPageSwipe(12);
  assert.deepEqual(calls, [
    ['swipe', -42.75],
    ['change', 'lazy'],
    ['swipe', 12],
  ]);
});

test('developer and private windows keep their separate browsing sessions', () => {
  const app = { daily: {}, developer: {}, privateBrowsing: {} };
  const developer = windowTabOptions({ isDeveloper: true, isPrivate: true }, app, {});
  const personal = windowTabOptions({ isDeveloper: false, isPrivate: false }, app, {});
  const privateWindow = windowTabOptions({ isDeveloper: false, isPrivate: true }, app, {});
  assert.equal(developer.privateSession, app.privateBrowsing);
  assert.equal(developer.developerSession, app.developer);
  assert.equal(privateWindow.privateSession, app.privateBrowsing);
  assert.equal(personal.session, app.daily);
  assert.equal(personal.developerSession, app.developer);
  assert.equal(privateWindow.siteDark, undefined);
});

test('a private tab stays out of the agent scope in every kind of window', () => {
  const app = { agentScope: (_url, isPrivate) => !isPrivate };
  for (const isDeveloper of [true, false]) {
    const { agentScope } = windowTabOptions({ isDeveloper }, app, {});
    assert.equal(agentScope({ url: 'http://localhost/', isPrivate: true }), false);
    assert.equal(agentScope({ url: 'http://localhost/', isPrivate: false }), true);
  }
});

test('a background visit uses its own space while bookmark commands follow the active space', () => {
  const calls = [];
  const app = {
    library: (space) => ({ history: { visit: () => calls.push(['visit', space]) } }),
    runBookmarksCommand: (command, _params, space) => calls.push([command, space]),
  };
  const owner = { tabs: { activeSpaceId: 'first' } };
  const options = windowTabOptions(owner, app, {});
  owner.tabs.activeSpaceId = 'second';
  options.onVisit('https://example.com/', 'Example', 'first');
  options.onPageCommand('bookmarks', 'remove', new URLSearchParams(), {});
  assert.deepEqual(calls, [
    ['visit', 'first'],
    ['remove', 'second'],
  ]);
});
