import assert from 'node:assert/strict';
import { test } from 'node:test';
import ghost from '../../../dist/main/window/tab-tear-ghost.js';

const { canFollowCursor } = ghost;

test('the torn-off picture follows the cursor everywhere but on Wayland', () => {
  assert.equal(canFollowCursor('darwin', undefined, ''), true);
  assert.equal(canFollowCursor('win32', undefined, ''), true);
  assert.equal(canFollowCursor('linux', 'x11', ''), true);
  assert.equal(canFollowCursor('linux', 'wayland', ''), false);
  assert.equal(canFollowCursor('linux', 'wayland', 'x11'), true);
  assert.equal(canFollowCursor('linux', 'x11', 'wayland'), false);
});
