import assert from 'node:assert/strict';
import test from 'node:test';
import { POINTER_AWAY, compactPointer } from '../../../dist/main/window/compact-edge.js';

const bounds = { x: 100, y: 50, width: 800, height: 600 };
const hidden = { panelWidth: 7, chromeHeight: 7 };
const at = (x, y, layout = hidden) => compactPointer({ x: bounds.x + x, y: bounds.y + y }, bounds, layout);

test('the outermost pixels of each edge count, where the resize border hides the pointer from the page', () => {
  assert.deepEqual(at(0, 300), { leftEdge: true, topEdge: false, sidebar: true, toolbar: false });
  assert.deepEqual(at(400, 0), { leftEdge: false, topEdge: true, sidebar: false, toolbar: true });
});

test('the corner opens only the toolbar', () => {
  const { leftEdge, topEdge } = at(0, 0);
  assert.deepEqual({ leftEdge, topEdge }, { leftEdge: false, topEdge: true });
});

test('an open sidebar or toolbar holds the pointer over its whole size', () => {
  const open = { panelWidth: 50, chromeHeight: 47 };
  assert.equal(at(49, 300, open).sidebar, true);
  assert.equal(at(50, 300, open).sidebar, false);
  assert.equal(at(400, 46, open).toolbar, true);
  assert.equal(at(400, 47, open).toolbar, false);
});

test('a pointer on the page or outside the window is away', () => {
  assert.deepEqual(at(400, 300), POINTER_AWAY);
  for (const [x, y] of [
    [-1, 300],
    [800, 300],
    [400, -1],
    [400, 600],
  ])
    assert.deepEqual(at(x, y), POINTER_AWAY);
});
