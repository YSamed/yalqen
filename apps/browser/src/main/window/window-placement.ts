import type { BaseWindow, Rectangle } from 'electron';
import { centeredBounds } from './centered-bounds.js';

// Where a window comes back after a restart. A maximized window keeps the bounds it returns to when unmaximized.
export interface WindowPlacement extends Rectangle {
  maximized?: true;
}

// The part of a window that has to be on a screen for the user to be able to drag it back.
const GRAB_HEIGHT = 47;
const MIN_GRAB_WIDTH = 100;
const MIN_GRAB_HEIGHT = 24;

type PlacedWindow = Pick<BaseWindow, 'getBounds' | 'getNormalBounds' | 'isFullScreen' | 'isMaximized' | 'isMinimized'>;

// Null while the window is minimized or full screen: Windows then reports a minimized window as not maximized, and the
// normal bounds of a full screen one are off by a pixel, so the placement from before still holds.
export function placementOf(window: PlacedWindow): WindowPlacement | null {
  if (window.isMinimized() || window.isFullScreen()) return null;
  return window.isMaximized() ? { ...window.getNormalBounds(), maximized: true } : window.getBounds();
}

function overlap(start: number, length: number, otherStart: number, otherLength: number): number {
  return Math.min(start + length, otherStart + otherLength) - Math.max(start, otherStart);
}

// The saved placement as it was, or moved inside the closest screen when the one it was on is gone.
export function restoredPlacement(
  saved: unknown,
  workAreas: readonly Rectangle[],
  closestWorkArea: (bounds: Rectangle) => Rectangle,
): WindowPlacement | null {
  if (typeof saved !== 'object' || saved === null) return null;
  const { x, y, width, height, maximized } = saved as WindowPlacement;
  if (![x, y, width, height].every(Number.isInteger) || width <= 0 || height <= 0) return null;
  const bounds = { x, y, width, height };
  const reachable = workAreas.some(
    (area) =>
      overlap(x, width, area.x, area.width) >= MIN_GRAB_WIDTH &&
      overlap(y, GRAB_HEIGHT, area.y, area.height) >= MIN_GRAB_HEIGHT,
  );
  return {
    ...(reachable ? bounds : centeredBounds(width, height, bounds, closestWorkArea(bounds))),
    ...(maximized === true && { maximized }),
  };
}
