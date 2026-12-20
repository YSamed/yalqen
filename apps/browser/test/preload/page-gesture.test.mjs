import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

function gesturePage(platform = 'darwin') {
  const sent = [];
  const received = new Map();
  let onWheel;
  let now = 0;
  let styleReads = 0;
  class Element {
    constructor(overflowX = 'visible', scrollWidth = 100, clientWidth = 100, scrollLeft = 50, overscroll = 'auto') {
      Object.assign(this, { overflowX, scrollWidth, clientWidth, scrollLeft, overscroll });
    }
  }
  const root = new Element();
  const window = {
    addEventListener: (name, callback) => {
      if (name === 'wheel') onWheel = callback;
    },
  };
  window.top = window;
  const context = {
    exports: {},
    require: () => ({
      ipcRenderer: { send: (...args) => sent.push(args), on: (...args) => received.set(...args), sendSync() {} },
      contextBridge: { exposeInMainWorld() {}, exposeInIsolatedWorld() {} },
      webFrame: { executeJavaScript: async () => {} },
    }),
    location: { href: 'https://example.com/' },
    window,
    document: { scrollingElement: root, documentElement: root },
    Element,
    WheelEvent: { DOM_DELTA_PIXEL: 0 },
    getComputedStyle: (element) => {
      styleReads++;
      return { overflowX: element.overflowX, overscrollBehaviorX: element.overscroll, direction: 'ltr' };
    },
    performance: { now: () => now },
    process: { platform },
    setTimeout: (callback) => callback(),
  };
  const code = readFileSync(path.join(import.meta.dirname, '../../dist/preload/page-preload.js'), 'utf8');
  vm.runInNewContext(code, context);
  return {
    sent,
    root,
    startSwipe: () => received.get('yalqen:page-swipe-start')(),
    Element,
    styleReads: () => styleReads,
    wheel(deltaX, at, target = new Element(), isTrusted = true, wheelDeltaX = -deltaX * 1.2, extra = {}) {
      now = at;
      onWheel({
        deltaX,
        wheelDeltaX,
        deltaY: 0,
        deltaMode: 0,
        isTrusted,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        composedPath: () => [target, root],
        ...extra,
      });
    },
  };
}

const swipes = (page) => page.sent.map(([channel, distance]) => (assert.equal(channel, 'yalqen:page-swipe'), distance));

test('a page reports its sideways scrolling, and once that it turned vertical', () => {
  const page = gesturePage();
  page.wheel(-35, 1000);
  page.wheel(-40, 1020);
  for (const at of [1040, 1060]) page.wheel(-5, at, undefined, true, 6, { deltaY: 30 });
  page.wheel(35, 1800);
  assert.deepEqual(swipes(page), [-35, -40, 0, 35]);
});

test('horizontal content and synthetic wheel events keep the swipe', () => {
  const page = gesturePage();
  page.wheel(120, 1000, new page.Element('auto', 200, 100));
  page.wheel(120, 1800, new page.Element(), false);
  assert.deepEqual(swipes(page), []);
});

test('a scroller at its end gives up the swipe in that direction only', () => {
  const page = gesturePage();
  const start = new page.Element('auto', 200, 100, 0);
  page.wheel(-35, 1000, start);
  page.wheel(35, 1100, start);
  page.wheel(35, 1800, start);
  page.wheel(35, 2600, new page.Element('auto', 200, 100, 100));
  assert.deepEqual(swipes(page), [-35, 35]);
});

test('a page keeps the swipe while it scrolls sideways, not while it hides what sticks out', () => {
  const page = gesturePage();
  Object.assign(page.root, { scrollWidth: 400, scrollLeft: 0 });
  page.wheel(35, 1000);
  assert.deepEqual(swipes(page), []);
  page.root.overflowX = 'hidden';
  page.wheel(35, 1800);
  assert.deepEqual(swipes(page), [35]);
});

test('a swipe over sideways content does not hold back the one right after it', () => {
  const page = gesturePage();
  page.wheel(-35, 1000, new page.Element('auto', 200, 100));
  page.startSwipe();
  page.wheel(-35, 1100);
  assert.deepEqual(swipes(page), [-35]);
});

test('a page that handles the wheel or turns overscroll off keeps the swipe', () => {
  const page = gesturePage();
  page.wheel(-35, 1000, undefined, true, 42, { defaultPrevented: true });
  page.wheel(-35, 1020);
  page.wheel(-35, 1800, new page.Element('auto', 200, 100, 0, 'contain'));
  page.root.overscroll = 'none';
  page.wheel(-35, 2600);
  assert.deepEqual(swipes(page), []);
});

test('a gesture checks for horizontal scrollers once, not on every event', () => {
  const page = gesturePage();
  const scroller = new page.Element('auto', 200, 100);
  page.wheel(-35, 1000, scroller);
  const reads = page.styleReads();
  for (let at = 1020; at <= 1100; at += 20) page.wheel(-35, at, scroller);
  assert.equal(page.styleReads(), reads);
  assert.deepEqual(swipes(page), []);
});

test('off macOS a tilt wheel is no swipe but a touchpad is', () => {
  const page = gesturePage('win32');
  page.wheel(-100, 1000, undefined, true, 120);
  assert.deepEqual(swipes(page), []);
  page.wheel(-35, 1800);
  assert.deepEqual(swipes(page), [-35]);
});
