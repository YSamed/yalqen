import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

function runPreload({ href, top = true, answer = 'code' }) {
  const asked = [];
  const executed = [];
  const window = {};
  window.top = top ? window : {};
  vm.runInNewContext(readFileSync(path.join(import.meta.dirname, '../../dist/preload/adblock-scriptlets.js'), 'utf8'), {
    exports: {},
    require: () => ({
      ipcRenderer: { sendSync: (channel, url) => (asked.push([channel, url]), answer) },
      webFrame: { executeJavaScript: (code) => (executed.push(code), Promise.resolve()) },
    }),
    window,
    location: new URL(href),
  });
  return { asked, executed };
}

test('a web page runs its scriptlets before any page script', () => {
  const { asked, executed } = runPreload({ href: 'https://www.youtube.com/watch?v=1' });
  assert.deepEqual(asked, [['yalqen:adblock-scriptlets', 'https://www.youtube.com/watch?v=1']]);
  assert.deepEqual(executed, ['code']);
});

test('frames and local pages do not ask', () => {
  assert.deepEqual(runPreload({ href: 'https://example.com/', top: false }).asked, []);
  assert.deepEqual(runPreload({ href: 'file:///index.html' }).asked, []);
});

test('an empty answer runs nothing', () => {
  assert.deepEqual(runPreload({ href: 'https://example.com/', answer: '' }).executed, []);
});
