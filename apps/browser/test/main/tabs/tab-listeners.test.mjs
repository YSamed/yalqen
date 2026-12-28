import assert from 'node:assert/strict';
import { test } from 'node:test';
import listeners from '../../../dist/main/tabs/tab-listeners.js';

const { attachTabListeners } = listeners;

// The events TabManager listened to on each page before the listeners moved out, in order,
// plus 'before-mouse-event' for bounced mouse side buttons.
const EVENTS = [
  'before-input-event',
  'before-mouse-event',
  'input-event',
  'did-navigate',
  'focus',
  'ipc-message',
  'zoom-changed',
  'dom-ready',
  'did-navigate',
  'context-menu',
  'found-in-page',
  'enter-html-full-screen',
  'leave-html-full-screen',
  'will-prevent-unload',
  'will-navigate',
  'input-event',
  'destroyed',
  'page-title-updated',
  'page-favicon-updated',
  'did-start-loading',
  'did-stop-loading',
  'audio-state-changed',
  'media-started-playing',
  'media-paused',
  'did-navigate',
  'devtools-closed',
  'did-start-navigation',
  'will-redirect',
  'did-redirect-navigation',
  'did-navigate',
  'did-fail-load',
  'did-finish-load',
  'did-navigate-in-page',
  'render-process-gone',
  'dom-ready',
  'did-navigate',
  'did-stop-loading',
];

function fakePage() {
  const calls = [];
  const debuggerEvents = [];
  const disposers = [];
  const contents = new Proxy(
    {
      mainFrame: {},
      debugger: {
        on: (event) => debuggerEvents.push(['on', event]),
        off: (event) => debuggerEvents.push(['off', event]),
      },
    },
    {
      get: (target, key) =>
        key in target
          ? target[key]
          : (...args) => {
              calls.push([String(key), ...args]);
              return Promise.resolve();
            },
    },
  );
  const handlers = [];
  const listen = (event, handler) => {
    handlers.push([event, handler]);
    return contents;
  };
  const tab = { id: 'tab-1', url: 'https://a.test/', loading: false };
  const zooms = [];
  const context = new Proxy(
    { activeId: 'tab-1', zoomView: (...args) => zooms.push(args), options: {} },
    { get: (target, key) => (key in target ? target[key] : () => undefined) },
  );
  attachTabListeners(context, tab, { webContents: contents }, listen, disposers);
  const fire = (event, ...args) => {
    for (const [name, handler] of handlers) if (name === event) handler(...args);
  };
  return { calls, handlers, tab, zooms, fire, debuggerEvents, disposers };
}

test('a page gets the same listeners, in the same order, as before the move', () => {
  const { handlers, debuggerEvents, disposers } = fakePage();
  assert.deepEqual(debuggerEvents, [
    ['on', 'detach'],
    ['on', 'message'],
  ]);
  for (const dispose of disposers) dispose();
  assert.deepEqual(debuggerEvents.slice(2), [
    ['off', 'detach'],
    ['off', 'message'],
  ]);
  assert.deepEqual(
    handlers.map(([event]) => event),
    EVENTS,
  );
});

test('a mouse side button that repeats right after its release does not reach the page', () => {
  const { fire } = fakePage();
  const press = (type) => {
    let prevented = false;
    fire('before-mouse-event', { preventDefault: () => (prevented = true) }, { type, button: 'back' });
    return prevented;
  };
  assert.equal(press('mouseDown'), false);
  assert.equal(press('mouseUp'), false);
  assert.equal(press('mouseDown'), true);
  assert.equal(press('mouseUp'), true);
});

test('Escape stops a loading page and a pinch zooms the page view', () => {
  const { calls, tab, zooms, fire } = fakePage();
  fire('before-input-event', {}, { type: 'keyDown', key: 'Escape' });
  assert.equal(calls.filter(([name]) => name === 'stop').length, 0);
  tab.loading = true;
  fire('before-input-event', {}, { type: 'keyDown', key: 'Escape', shift: true });
  fire('before-input-event', {}, { type: 'keyDown', key: 'Escape' });
  assert.equal(calls.filter(([name]) => name === 'stop').length, 1);
  fire('zoom-changed', {}, 'in');
  fire('zoom-changed', {}, 'out');
  assert.deepEqual(
    zooms.map(([, , direction]) => direction),
    [1, -1],
  );
});
