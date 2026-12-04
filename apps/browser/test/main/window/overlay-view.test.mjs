import assert from 'node:assert/strict';
import { test } from 'node:test';
import overlay from '../../../dist/main/window/overlay-view.js';

const { OVERLAY_IDLE_MS, closeWhenIdle } = overlay;

test('a hidden overlay closes after the idle wait, and a later hide restarts it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const closed = [];
  const first = closeWhenIdle(null, () => closed.push('first'));
  t.mock.timers.tick(OVERLAY_IDLE_MS - 1);
  closeWhenIdle(first, () => closed.push('second'));
  t.mock.timers.tick(OVERLAY_IDLE_MS - 1);
  assert.deepEqual(closed, []);
  t.mock.timers.tick(1);
  assert.deepEqual(closed, ['second']);
});
