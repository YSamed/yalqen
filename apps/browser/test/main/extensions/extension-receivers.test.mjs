import assert from 'node:assert/strict';
import { test } from 'node:test';
import extensionReceivers from '../../../dist/main/extensions/extension-receivers.js';

test('only an event that must arrive is tried again while the worker cannot start', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.mock.method(console, 'error', () => {});
  let starts = 0;
  let ready = false;
  const sent = [];
  const worker = { isDestroyed: () => false, send: (_channel, name) => sent.push(name) };
  const receivers = new extensionReceivers.ExtensionReceivers({
    extensions: {
      getExtension: () => ({ url: 'chrome-extension://a/', manifest: { background: { service_worker: 'worker.js' } } }),
    },
    serviceWorkers: {
      startWorkerForScope: async () => {
        starts += 1;
        if (!ready) throw new Error('no worker');
        return worker;
      },
    },
  });
  const pass = async (ms) => {
    for (let passed = 0; passed < ms; passed += 100) {
      await new Promise(setImmediate);
      t.mock.timers.tick(100);
    }
    await new Promise(setImmediate);
  };

  receivers.deliver('a', 'privacy.onChange', []);
  await pass(1000);
  assert.equal(starts, 1);

  receivers.deliver('a', 'webRequest.onAuthRequired', [], 1000);
  await pass(500);
  ready = true;
  await pass(200);
  assert.deepEqual(sent, ['webRequest.onAuthRequired']);

  ready = false;
  receivers.deliver('a', 'contextMenus.onClicked', []);
  await pass(500);
  ready = true;
  await pass(200);
  assert.deepEqual(sent.slice(1), ['contextMenus.onClicked'], 'a click while the extension restarts is not lost');

  ready = false;
  starts = 0;
  receivers.deliver('a', 'webRequest.onAuthRequired', [], 1000);
  await pass(3000);
  assert.ok(starts > 5 && starts <= 11, `a worker that never starts is given up (${starts})`);
});

test('a worker may ask for permissions only right after the user used the extension', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const receivers = new extensionReceivers.ExtensionReceivers({ extensions: { getExtension: () => null } });
  assert.equal(receivers.justUsed('a'), false);
  receivers.deliver('a', 'privacy.onChange', []);
  assert.equal(receivers.justUsed('a'), false, 'an event that is not a click does not count');
  receivers.deliver('a', 'action.onClicked', []);
  assert.deepEqual([receivers.justUsed('a'), receivers.justUsed('b')], [true, false]);
  t.mock.timers.tick(5000);
  assert.equal(receivers.justUsed('a'), false);
});
