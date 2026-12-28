import assert from 'node:assert/strict';
import { test } from 'node:test';
import centered from '../../../dist/main/window/centered-bounds.js';

const { centeredBounds } = centered;
// A second screen to the right of a 1920 px primary one.
const second = { x: 1920, y: 0, width: 2560, height: 1400 };

test('settings open centered over the browser, on the screen the browser is on', () => {
  assert.deepEqual(centeredBounds(820, 640, { x: 2000, y: 100, width: 2000, height: 1200 }, second), {
    x: 2590,
    y: 380,
    width: 820,
    height: 640,
  });
});

test('a window near the edge of its screen is moved back inside, and a large one shrinks to fit', () => {
  assert.deepEqual(centeredBounds(820, 640, { x: 4300, y: 1200, width: 300, height: 300 }, second), {
    x: 3660,
    y: 760,
    width: 820,
    height: 640,
  });
  assert.deepEqual(centeredBounds(3000, 2000, second, second), second);
});
