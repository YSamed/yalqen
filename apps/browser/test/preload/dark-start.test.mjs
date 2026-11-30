import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

function loadPreload(argv) {
  const syncSent = [];
  const executed = [];
  const covers = [];
  const window = { addEventListener() {} };
  window.top = window;
  vm.runInNewContext(readFileSync(path.join(import.meta.dirname, '../../dist/preload/page-preload.js'), 'utf8'), {
    exports: {},
    require: () => ({
      ipcRenderer: {
        on() {},
        send() {},
        sendSync: (channel) => {
          syncSent.push(channel);
          return { code: 'dark();', tone: '#202326' };
        },
      },
      contextBridge: { exposeInMainWorld() {}, exposeInIsolatedWorld() {} },
      webFrame: {
        executeJavaScript: async () => {},
        executeJavaScriptInIsolatedWorld: async (world, scripts) => executed.push([world, scripts[0].code]),
      },
    }),
    location: { href: 'https://example.com/', protocol: 'https:' },
    window,
    document: {
      addEventListener() {},
      createElement: () => ({}),
      getElementById: () => null,
      documentElement: { append: (element) => covers.push(element) },
    },
    performance: { now: () => 0 },
    process: { platform: 'darwin', argv },
  });
  return { syncSent, executed, covers };
}

test('tab views start the dark theme from the preload in the dark world', () => {
  const { syncSent, executed, covers } = loadPreload(['--yalqen-dark-start']);
  assert.deepEqual(syncSent, ['yalqen-boosts:dark-start']);
  assert.deepEqual(executed, [[1030, 'dark();']]);
  assert.equal(covers.length, 1);
  assert.equal(covers[0].id, 'yalqen-dark-early');
  assert.match(covers[0].textContent, /background-color:#202326!important/);
});

test('views without the flag never send the sync dark start message', () => {
  assert.deepEqual(loadPreload([]).syncSent, []);
});
