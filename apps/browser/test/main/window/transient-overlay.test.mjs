import assert from 'node:assert/strict';
import { test } from 'node:test';
import overlayView from '../../../dist/main/window/overlay-view.js';
import transient from '../../../dist/main/window/transient-overlay.js';

const { OVERLAY_IDLE_MS } = overlayView;
const { TransientOverlay } = transient;

function fakeWindow() {
  const children = [];
  return {
    children,
    destroyed: false,
    isDestroyed() {
      return this.destroyed;
    },
    contentView: {
      addChildView: (view) => children.push(view),
      removeChildView: (view) => children.splice(children.indexOf(view), 1),
    },
  };
}

function fakeView() {
  const view = {
    bounds: null,
    loaded: [],
    scripts: [],
    closed: false,
    setBounds: (bounds) => (view.bounds = bounds),
    webContents: {
      loadURL: async (url) => view.loaded.push(url),
      executeJavaScript: async (script) => view.scripts.push(script),
      isDestroyed: () => view.closed,
      close: () => (view.closed = true),
    },
  };
  return view;
}

test('a transient overlay shows its page, hides after the animation and closes when idle', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const window = fakeWindow();
  const views = [];
  const overlay = new TransientOverlay(window, '<p>hint</p>', 700, 'load failed', () => {
    const view = fakeView();
    views.push(view);
    return view;
  });
  const bounds = { x: 1, y: 2, width: 3, height: 4 };
  overlay.show(bounds, ['a', 'b']);
  await Promise.resolve();
  await Promise.resolve();
  const [view] = views;
  assert.deepEqual(view.loaded, [`data:text/html;charset=utf-8,${encodeURIComponent('<p>hint</p>')}`]);
  assert.deepEqual(view.bounds, bounds);
  assert.deepEqual(window.children, [view]);
  assert.deepEqual(view.scripts, ['window.show(["a","b"])']);

  t.mock.timers.tick(749);
  assert.deepEqual(window.children, [view]);
  t.mock.timers.tick(1);
  assert.deepEqual(window.children, []);
  assert.equal(view.closed, false);

  overlay.show(bounds, 'again');
  assert.equal(views.length, 1, 'a hidden overlay is reused while it waits to close');
  t.mock.timers.tick(750);
  t.mock.timers.tick(OVERLAY_IDLE_MS);
  assert.equal(view.closed, true);

  overlay.show(bounds, 'later');
  assert.equal(views.length, 2, 'a closed overlay loads a fresh view');
  overlay.destroy();
  assert.equal(views[1].closed, true);
  assert.deepEqual(window.children, []);
});
