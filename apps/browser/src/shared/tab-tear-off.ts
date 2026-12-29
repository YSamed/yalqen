export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  width: number;
  height: number;
}

// The sidebar sits at the window's edge, so a small overshoot while reordering must not open a window.
export const TEAR_OFF_DISTANCE = 40;

export function tearsOff(point: Point, viewport: { width: number; height: number }): boolean {
  return (
    point.x < -TEAR_OFF_DISTANCE ||
    point.y < -TEAR_OFF_DISTANCE ||
    point.x >= viewport.width + TEAR_OFF_DISTANCE ||
    point.y >= viewport.height + TEAR_OFF_DISTANCE
  );
}

export function fitWindowToArea(at: Point, size: { width: number; height: number }, area: Rect): Point {
  const place = (value: number, start: number, span: number, length: number) =>
    Math.round(Math.max(start, Math.min(value, start + span - length)));
  return { x: place(at.x, area.x, area.width, size.width), y: place(at.y, area.y, area.height, size.height) };
}

// How far inside the picture's top left corner the carried tab sits.
export const GHOST_INSET = 10;
const GHOST_WIDTH = 300;
const GHOST_HEIGHT = 240;

// The picture keeps the source window's exact shape, so it can grow into the new window by scaling alone.
export function ghostSize(source: { width: number; height: number }): { width: number; height: number } {
  const { width, height } = source.width > 0 && source.height > 0 ? source : { width: 1280, height: 820 };
  const scale = Math.min(GHOST_WIDTH / width, GHOST_HEIGHT / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}
