import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const code = readFileSync(path.join(import.meta.dirname, '../../dist/preload/page-preload.js'), 'utf8');

class Media {
  paused = false;
  isConnected = true;
  pause() {
    this.paused = true;
  }
  async play() {
    this.paused = false;
  }
}

function openPage({ argv = ['--yalqen-hold-media'], pages = 1, visibilityState = 'hidden' } = {}) {
  const listeners = new Map();
  const listener = {
    addEventListener: (name, run) => listeners.set(name, [...(listeners.get(name) ?? []), run]),
    removeEventListener: (name, run) =>
      listeners.set(
        name,
        (listeners.get(name) ?? []).filter((item) => item !== run),
      ),
  };
  const window = { ...listener };
  window.top = window;
  const document = { ...listener, visibilityState, createElement: () => ({}), getElementById: () => null };
  vm.runInNewContext(code, {
    exports: {},
    require: () => ({
      ipcRenderer: { on() {}, send() {}, sendSync: () => null },
      contextBridge: { exposeInMainWorld() {}, exposeInIsolatedWorld() {} },
      webFrame: { executeJavaScript: async () => {}, executeJavaScriptInIsolatedWorld: async () => {} },
    }),
    location: { href: 'https://example.com/', protocol: 'https:' },
    history: { length: pages },
    window,
    document,
    HTMLMediaElement: Media,
    performance: { now: () => 0 },
    process: { platform: 'linux', argv },
  });
  const fire = (name, event = {}) => (listeners.get(name) ?? []).forEach((run) => run(event));
  const start = () => {
    const media = new Media();
    fire('play', { target: media });
    return media;
  };
  const show = () => {
    document.visibilityState = 'visible';
    fire('visibilitychange');
  };
  return { start, show };
}

test('media of a page opened behind waits until its tab is first shown', () => {
  const page = openPage();
  const media = page.start();
  assert.equal(media.paused, true);
  page.show();
  assert.equal(media.paused, false);
  assert.equal(page.start().paused, false);
});

test('media plays behind as before without the setting, and in a tab that moves to its next page', () => {
  assert.equal(openPage({ argv: [] }).start().paused, false);
  assert.equal(openPage({ pages: 2 }).start().paused, false);
  assert.equal(openPage({ visibilityState: 'visible' }).start().paused, false);
});
