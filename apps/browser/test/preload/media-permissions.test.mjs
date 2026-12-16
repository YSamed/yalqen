import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

function statusClass() {
  class PermissionStatus {
    constructor(name, state) {
      this._name = name;
      this._state = state;
    }
    get name() {
      return this._name;
    }
    get state() {
      return this._state;
    }
  }
  return PermissionStatus;
}

function runPreload(window) {
  const mainWorld = [];
  vm.runInNewContext(readFileSync(path.join(import.meta.dirname, '../../dist/preload/media-permissions.js'), 'utf8'), {
    exports: {},
    require: () => ({ contextBridge: { executeInMainWorld: ({ func }) => mainWorld.push(func) } }),
    window,
  });
  for (const func of mainWorld) func();
}

test('an undecided camera or microphone reads prompt, as in Chrome', () => {
  const PermissionStatus = statusClass();
  runPreload({ PermissionStatus });
  assert.equal(new PermissionStatus('microphone', 'denied').state, 'prompt');
  assert.equal(new PermissionStatus('camera', 'denied').state, 'prompt');
  assert.equal(new PermissionStatus('microphone', 'granted').state, 'granted');
});

test('other permissions keep their state', () => {
  const PermissionStatus = statusClass();
  runPreload({ PermissionStatus });
  assert.equal(new PermissionStatus('geolocation', 'denied').state, 'denied');
  assert.equal(new PermissionStatus('notifications', 'denied').state, 'denied');
});

test('a page without PermissionStatus is left alone', () => {
  assert.doesNotThrow(() => runPreload({}));
});
