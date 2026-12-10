import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

function runPreload(window) {
  const mainWorld = [];
  const context = {
    exports: {},
    require: () => ({ contextBridge: { executeInMainWorld: ({ func }) => mainWorld.push(func) } }),
    window,
    performance: { now: () => 5, timeOrigin: 1_000 },
  };
  vm.runInNewContext(
    readFileSync(path.join(import.meta.dirname, '../../dist/preload/google-sign-in.js'), 'utf8'),
    context,
  );
  for (const func of mainWorld) func();
  return window;
}

test('google sign-in pages get the chrome.app, csi and loadTimes that Chrome has', () => {
  const { chrome } = runPreload({});
  assert.equal(chrome.app.isInstalled, false);
  assert.equal(chrome.app.getIsInstalled(), false);
  assert.equal(chrome.app.InstallState.NOT_INSTALLED, 'not_installed');
  assert.equal(typeof chrome.csi().pageT, 'number');
  assert.equal(chrome.loadTimes().requestTime, 1);
});

test('an existing chrome.app is left alone', () => {
  const app = { isInstalled: true };
  const { chrome } = runPreload({ chrome: { app } });
  assert.equal(chrome.app, app);
  assert.equal(chrome.csi, undefined);
});
