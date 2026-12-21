import assert from 'node:assert/strict';
import { test } from 'node:test';
import tearOff from '../../dist/shared/tab-tear-off.js';

const viewport = { width: 1280, height: 820 };

test('a drop just past the window edge still reorders, well past it tears the tab off', () => {
  assert.equal(tearOff.tearsOff({ x: 640, y: 400 }, viewport), false);
  assert.equal(tearOff.tearsOff({ x: -1, y: 400 }, viewport), false);
  assert.equal(tearOff.tearsOff({ x: -40, y: 400 }, viewport), false);
  assert.equal(tearOff.tearsOff({ x: 1280 + 39, y: 400 }, viewport), false);
  assert.equal(tearOff.tearsOff({ x: -41, y: 400 }, viewport), true);
  assert.equal(tearOff.tearsOff({ x: 640, y: -41 }, viewport), true);
  assert.equal(tearOff.tearsOff({ x: 1280 + 40, y: 400 }, viewport), true);
  assert.equal(tearOff.tearsOff({ x: 640, y: 820 + 40 }, viewport), true);
});

test('a torn-off window stays inside the work area of the display it is dropped on', () => {
  const area = { x: 0, y: 25, width: 1920, height: 1055 };
  const size = { width: 1280, height: 820 };
  assert.deepEqual(tearOff.fitWindowToArea({ x: 100.4, y: 200.6 }, size, area), { x: 100, y: 201 });
  assert.deepEqual(tearOff.fitWindowToArea({ x: 1800, y: 1000 }, size, area), { x: 640, y: 260 });
  assert.deepEqual(tearOff.fitWindowToArea({ x: -50, y: 0 }, size, area), { x: 0, y: 25 });
  const second = { x: 1920, y: 0, width: 1440, height: 900 };
  assert.deepEqual(tearOff.fitWindowToArea({ x: 3300, y: 50 }, size, second), { x: 2080, y: 50 });
  assert.deepEqual(tearOff.fitWindowToArea({ x: 500, y: 500 }, { width: 2000, height: 1200 }, area), { x: 0, y: 25 });
});

test('the torn-off picture keeps the window shape within bounds', () => {
  assert.deepEqual(tearOff.ghostSize({ width: 1280, height: 820 }), { width: 280, height: 179 });
  assert.deepEqual(tearOff.ghostSize({ width: 2000, height: 400 }), { width: 280, height: 112 });
  assert.deepEqual(tearOff.ghostSize({ width: 600, height: 1200 }), { width: 280, height: 280 });
  assert.deepEqual(tearOff.ghostSize({ width: 0, height: 0 }), { width: 280, height: 179 });
});
