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
