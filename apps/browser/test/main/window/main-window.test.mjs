import assert from 'node:assert/strict';
import { test } from 'node:test';
import mainWindow from '../../../dist/main/window/main-window.js';

const { MainWindow, isPlainWindow, mainWindowLast } = mainWindow;
const tab = (id, link) => ({ id, url: `https://${id}.example/`, history: { entries: [], index: 0 }, link });
const saved = (...tabs) => ({ activeTabId: tabs[0].id, tabs, placement: { x: 1, y: 2, width: 900, height: 700 } });

test('the first window is the main one, and closing it brings it back with the next plain window', () => {
  const main = new MainWindow(() => null);
  main.opened('first');
  main.opened('second');
  assert.equal(main.is('first'), true);
  main.closing('first', saved(tab('a')));
  assert.equal(main.is('second'), false);
  assert.equal(main.waiting().main, true);
  const reopened = main.take();
  assert.deepEqual(reopened, { ...saved(tab('a')), main: true });
  main.opened('third', reopened);
  assert.equal(main.is('third'), true);
  assert.equal(main.take(), null);
});

test('closing another window keeps nothing, and windows opened meanwhile do not become the main one', () => {
  const main = new MainWindow(() => null);
  main.opened('first');
  main.opened('second');
  main.closing('second', saved(tab('b')));
  assert.equal(main.waiting(), null);
  main.closing('first', saved(tab('a')));
  main.opened('torn off');
  assert.equal(main.is('torn off'), false);
  main.choose('torn off');
  assert.equal(main.is('torn off'), false, 'choosing another one would lose the tabs of the closed one');
});

test('another open window can be chosen as the main one', () => {
  const main = new MainWindow(() => null);
  main.opened('first');
  main.opened('second');
  main.choose('second');
  assert.equal(main.is('first'), false);
  assert.equal(main.is('second'), true);
});

test('a shared pin removed while the main window is closed stays removed', () => {
  let open = new Set(['kept', 'removed']);
  const main = new MainWindow(() => open);
  main.opened('first');
  main.closing('first', saved(tab('a', 'kept'), tab('b', 'removed'), tab('c', 'own')));
  open = new Set(['kept']);
  assert.deepEqual(
    main.waiting().tabs.map(({ id }) => id),
    ['a', 'c'],
  );
  open = null;
  assert.deepEqual(
    main.take().tabs.map(({ id }) => id),
    ['a', 'c'],
  );
});

test('clearing the history also clears the one a closed main window waits with', () => {
  const main = new MainWindow(() => null);
  main.opened('first');
  main.closing('first', saved(tab('a')));
  main.forgetHistory();
  assert.equal(main.waiting().tabs[0].history, null);
});

test('only a window with nothing of its own to show is a plain one', () => {
  assert.equal(isPlainWindow({}), true);
  assert.equal(isPlainWindow({ from: {}, isPrivate: false, developer: false, url: undefined }), true);
  for (const options of [{ tab: {} }, { url: 'https://a.example/' }, { isPrivate: true }, { developer: true }])
    assert.equal(isPlainWindow({ from: {}, ...options }), false);
});

test('at startup the main window opens last, in front; older sessions use the oldest window', () => {
  const [a, b, app] = [saved(tab('a')), saved(tab('b')), { ...saved(tab('app')), webAppId: 'app' }];
  assert.deepEqual(mainWindowLast([{ ...a, main: true }, b]), [b, { ...a, main: true }]);
  assert.deepEqual(mainWindowLast([app, a, b]), [app, b, { ...a, main: true }]);
  assert.deepEqual(mainWindowLast([app]), [app]);
  assert.deepEqual(mainWindowLast([]), []);
});
