import assert from 'node:assert/strict';
import { test } from 'node:test';
import relay from '../../../dist/main/app/memory-pressure-relay.js';

const { nextPressureSignal, signalMemoryPressure } = relay;

test('memory pressure is passed on once each time memory gets tighter', () => {
  assert.equal(nextPressureSignal('normal', 'normal'), null);
  assert.equal(nextPressureSignal('normal', 'warning'), 'moderate');
  assert.equal(nextPressureSignal('warning', 'warning'), null);
  assert.equal(nextPressureSignal('warning', 'critical'), 'critical');
  assert.equal(nextPressureSignal('normal', 'critical'), 'critical');
  assert.equal(nextPressureSignal('critical', 'critical'), null);
  assert.equal(nextPressureSignal('critical', 'warning'), null);
  assert.equal(nextPressureSignal('warning', 'normal'), null);
});

function fakeContents({ busy = false } = {}) {
  const sent = [];
  let attached = false;
  return {
    sent,
    get attached() {
      return attached;
    },
    isDestroyed: () => false,
    debugger: {
      isAttached: () => attached,
      attach() {
        if (busy) throw new Error('Another debugger is already attached');
        attached = true;
      },
      detach() {
        attached = false;
      },
      sendCommand: async (method, params) => {
        sent.push([method, params]);
        return {};
      },
    },
  };
}

test('the notice goes through the page debugger, which is let go afterwards', async () => {
  const contents = fakeContents();
  await signalMemoryPressure(contents, 'moderate');
  assert.deepEqual(contents.sent, [['Memory.simulatePressureNotification', { level: 'moderate' }]]);
  assert.equal(contents.attached, false);
});

test('a page whose debugger is taken is skipped without an error', async () => {
  const contents = fakeContents({ busy: true });
  await signalMemoryPressure(contents, 'critical');
  assert.deepEqual(contents.sent, []);
});
