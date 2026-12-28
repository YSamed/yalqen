import assert from 'node:assert/strict';
import { test } from 'node:test';
import miniWindow from '../../../dist/main/window/mini-window.js';

const { miniWindowBounds, openingBounds } = miniWindow;
const screen = { x: 0, y: 0, width: 1920, height: 1040 };

test('the mini window opens at its small size unless the setting makes it large', () => {
  const around = () => ({ x: 100, y: 50, width: 1600, height: 900 });
  assert.deepEqual(openingBounds({ large: false, around }), { width: 480, height: 680 });
});

test('with the setting on, a link from another app opens almost as large as the browser window, centered over it', () => {
  assert.deepEqual(miniWindowBounds({ x: 100, y: 50, width: 1600, height: 900 }, screen), {
    x: 180,
    y: 95,
    width: 1440,
    height: 810,
  });
});

test('without a browser window shown it takes most of the screen', () => {
  assert.deepEqual(miniWindowBounds(null, screen), { x: 192, y: 104, width: 1536, height: 832 });
});

test('it never shrinks below the old size nor leaves the screen', () => {
  assert.deepEqual(miniWindowBounds({ x: 1700, y: 900, width: 400, height: 300 }, screen), {
    x: 1440,
    y: 360,
    width: 480,
    height: 680,
  });
  const small = { x: 0, y: 0, width: 400, height: 600 };
  assert.deepEqual(miniWindowBounds(null, small), small);
});
