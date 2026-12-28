import assert from 'node:assert/strict';
import { test } from 'node:test';
import placement from '../../../dist/main/window/window-placement.js';

const { placementOf, restoredPlacement } = placement;
const primary = { x: 0, y: 0, width: 3440, height: 1392 };
// A portrait screen to the right, taller than the primary one.
const second = { x: 3440, y: -480, width: 1080, height: 1920 };
const bounds = { x: 3460, y: -400, width: 1000, height: 900 };
const restore = (saved, areas = [primary, second]) => restoredPlacement(saved, areas, () => primary);

const browserWindow = (state) => ({
  getBounds: () => state.bounds,
  getNormalBounds: () => state.normal ?? state.bounds,
  isFullScreen: () => state.fullScreen ?? false,
  isMaximized: () => state.maximized ?? false,
  isMinimized: () => state.minimized ?? false,
});

test('a maximized window is saved with the bounds it returns to', () => {
  assert.deepEqual(placementOf(browserWindow({ bounds })), bounds);
  const maximized = { bounds: { x: 3432, y: -488, width: 1096, height: 1936 }, normal: bounds, maximized: true };
  assert.deepEqual(placementOf(browserWindow(maximized)), { ...bounds, maximized: true });
});

test('a minimized or full screen window keeps its earlier placement', () => {
  assert.equal(placementOf(browserWindow({ bounds, minimized: true })), null);
  assert.equal(placementOf(browserWindow({ bounds, fullScreen: true })), null);
});

test('a window comes back exactly where it was, on any screen', () => {
  assert.deepEqual(restore(bounds), bounds);
  assert.deepEqual(restore({ ...bounds, maximized: true }), { ...bounds, maximized: true });
  // Snapped windows reach past the screen by their invisible border.
  const snapped = { x: -8, y: 0, width: 1736, height: 1400 };
  assert.deepEqual(restore(snapped), snapped);
  const acrossScreens = { x: 3000, y: 100, width: 900, height: 700 };
  assert.deepEqual(restore(acrossScreens), acrossScreens);
});

test('a window whose screen is gone moves inside the closest one', () => {
  assert.deepEqual(restore(bounds, [primary]), { x: 2440, y: 0, width: 1000, height: 900 });
  assert.deepEqual(restore({ x: 100, y: 1380, width: 900, height: 700 }), { x: 100, y: 692, width: 900, height: 700 });
});

test('a session without a usable placement opens at the default place', () => {
  for (const saved of [undefined, null, 'left', {}, { ...bounds, width: 0 }, { ...bounds, x: null }])
    assert.equal(restore(saved), null);
});
