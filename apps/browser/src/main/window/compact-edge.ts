import type { Rectangle } from 'electron';
import type { ChromeLayout, CompactPointer } from '../../shared/types.js';

export const COMPACT_POLL_MS = 80;
const EDGE = 8;
export const POINTER_AWAY: CompactPointer = { leftEdge: false, topEdge: false, sidebar: false, toolbar: false };

// The system's resize border takes the outermost pixels of a window and drag regions swallow pointer events, so the
// interface cannot see the pointer everywhere compact mode needs it.
export function compactPointer(
  pointer: { x: number; y: number },
  bounds: Rectangle,
  layout: Pick<ChromeLayout, 'panelWidth' | 'chromeHeight'>,
): CompactPointer {
  const x = pointer.x - bounds.x;
  const y = pointer.y - bounds.y;
  if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return POINTER_AWAY;
  return {
    leftEdge: x < EDGE && y >= EDGE,
    topEdge: y < EDGE,
    sidebar: x < Math.max(EDGE, layout.panelWidth),
    toolbar: y < Math.max(EDGE, layout.chromeHeight),
  };
}
