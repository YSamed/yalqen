import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import tabEvents from '../../../dist/main/extensions/extension-tab-events.js';

const READER = 'a'.repeat(32);
const PLAIN = 'b'.repeat(32);

function setup() {
  const sent = [];
  const closed = [];
  const watched = [];
  const contents = Object.assign(new EventEmitter(), {
    id: 7,
    destroyed: false,
    tab: true,
    isDestroyed: () => contents.destroyed,
    mainFrame: { url: 'https://a.example/', isDestroyed: () => false },
  });
  const ids = [READER, PLAIN];
  const receivers = {
    each: (run) => {
      for (const id of ids) run(id, (name, args) => sent.push([id === READER ? 'reader' : 'plain', name, ...args]));
    },
    emit: (name, args) => sent.push(['all', name, ...args]),
  };
  const events = new tabEvents.ExtensionTabEvents({
    host: { isTab: () => contents.tab, windowId: () => 3 },
    tabs: {
      add: (page) => watched.push(page),
      remove: (page) => watched.splice(watched.indexOf(page), 1),
      describe: (page) => `tab ${page.id}`,
    },
    grants: { has: () => false, seesUrls: (id) => id === READER },
    receivers,
    shortcut: (input) => input.key === 'k',
    closed: (id) => closed.push(id),
  });
  events.watch(contents);
  const names = () => sent.filter(([, name]) => name.startsWith('tabs.')).map(([who, name]) => `${who} ${name}`);
  return { closed, contents, events, names, sent, watched };
}

test('a tab is announced once, and only extensions with the tabs permission see its address', () => {
  const { contents, sent } = setup();
  const start = { url: 'https://a.example/', isMainFrame: true, isSameDocument: false };
  contents.emit('did-start-navigation', start);
  contents.emit('did-redirect-navigation', { url: 'https://a.example/next', isMainFrame: true });
  const tabs = sent.filter(([, name]) => name.startsWith('tabs.'));
  assert.deepEqual(tabs, [
    ['reader', 'tabs.onCreated', 'tab 7'],
    ['plain', 'tabs.onCreated', 'tab 7'],
    ['reader', 'tabs.onUpdated', 7, { status: 'loading', url: 'https://a.example/' }, 'tab 7'],
    ['plain', 'tabs.onUpdated', 7, { status: 'loading' }, 'tab 7'],
    ['reader', 'tabs.onUpdated', 7, { url: 'https://a.example/next' }, 'tab 7'],
  ]);
});

test('a sign-in redirect stops in the tab and reaches only the extension it belongs to', () => {
  const { contents, sent } = setup();
  const url = `https://${PLAIN}.chromiumapp.org/cb?code=1`;
  let stopped = 0;
  const redirect = (isMainFrame) => ({ url, isMainFrame, preventDefault: () => stopped++ });
  contents.emit('will-redirect', redirect(false));
  assert.equal(stopped, 0);
  contents.emit('will-redirect', redirect(true));
  assert.equal(stopped, 1);
  assert.deepEqual(
    sent.filter(([, name]) => name === 'tabs.onUpdated'),
    [['plain', 'tabs.onUpdated', 7, { url }, 'tab 7']],
  );
});

test('a closed tab is forgotten everywhere, and its removal is told only when it was announced', () => {
  for (const announced of [true, false]) {
    const { closed, contents, names, watched } = setup();
    if (announced) contents.emit('did-stop-loading');
    assert.deepEqual(watched, [contents]);
    contents.destroyed = true;
    contents.emit('destroyed');
    assert.deepEqual(closed, [7]);
    assert.deepEqual(watched, []);
    assert.equal(names().includes('all tabs.onRemoved'), announced);
  }
});

test('pages outside the tab strips send no tab events and take no shortcuts', () => {
  const { contents, names } = setup();
  let prevented = 0;
  const press = (key) => contents.emit('before-input-event', { preventDefault: () => prevented++ }, { key });
  press('x');
  assert.equal(prevented, 0);
  press('k');
  assert.equal(prevented, 1);
  contents.tab = false;
  press('k');
  contents.emit('did-stop-loading');
  assert.equal(prevented, 1);
  assert.deepEqual(names(), []);
});

test('a switch of tabs is told once for each window', () => {
  const { contents, events, names } = setup();
  events.activated(3, contents);
  events.activated(3, contents);
  events.activated(4, contents);
  assert.equal(names().length, 2);
  events.windowRemoved(3);
  events.activated(3, contents);
  assert.equal(names().length, 3);
});
