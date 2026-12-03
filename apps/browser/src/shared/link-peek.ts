export const PEEK_INSET = 8;
export const PEEK_HEADER = 40;
export const PEEK_WIDTH_SHARE = 0.8;
export const PEEK_MIN_WIDTH = 640;
export const PEEK_RESIZE_MIN_WIDTH = 360;
export const PEEK_MIN_HEIGHT = 240;

export interface PeekBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

// x moves the card from the middle of the page area and y from its top. Without a height the card reaches the bottom.
export interface PeekFrame {
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export type PeekEdge = 'w' | 'e' | 's' | 'sw' | 'se';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// The page view cannot be clipped to the page area, so the card stays inside it and gets shorter as it moves down.
export function peekLayout(
  width: number,
  height: number,
  inset = PEEK_INSET,
  frame: PeekFrame = { x: 0, y: 0 },
): { card: PeekBox; body: PeekBox } {
  const available = Math.max(0, width - 2 * inset);
  const wanted =
    frame.width === undefined
      ? Math.max(PEEK_MIN_WIDTH, Math.round(width * PEEK_WIDTH_SHARE))
      : Math.max(PEEK_RESIZE_MIN_WIDTH, Math.round(frame.width));
  const cardWidth = inset === 0 ? available : Math.min(available, wanted);
  const sideRoom = (available - cardWidth) / 2;
  const x = Math.round((width - cardWidth) / 2 + clamp(frame.x, -sideRoom, sideRoom));
  const y = Math.round(inset + clamp(frame.y, 0, Math.max(0, height - 2 * inset - PEEK_MIN_HEIGHT)));
  const cardHeight = Math.max(
    0,
    Math.min(height - y - inset, Math.max(PEEK_MIN_HEIGHT, Math.round(frame.height ?? height))),
  );
  const header = Math.min(PEEK_HEADER, cardHeight);
  const card = { x, y, width: cardWidth, height: cardHeight };
  return { card, body: { x: card.x, y: card.y + header, width: cardWidth, height: cardHeight - header } };
}

export function resizePeek(
  frame: PeekFrame,
  card: PeekBox,
  edge: PeekEdge,
  by: { x: number; y: number },
  area: { width: number; height: number },
): PeekFrame {
  let left = card.x;
  let right = card.x + card.width;
  let { width, height } = frame;
  if (edge.includes('w')) left = clamp(left + by.x, PEEK_INSET, right - PEEK_RESIZE_MIN_WIDTH);
  if (edge.includes('e')) right = clamp(right + by.x, left + PEEK_RESIZE_MIN_WIDTH, area.width - PEEK_INSET);
  if (edge !== 's') width = right - left;
  if (edge.includes('s')) {
    const room = area.height - PEEK_INSET - card.y;
    const next = clamp(card.height + by.y, PEEK_MIN_HEIGHT, room);
    height = next < room ? next : undefined;
  }
  return { x: (left + right - area.width) / 2, y: card.y - PEEK_INSET, width, height };
}

export function peekOrigin(cursor: { x: number; y: number }, area: PeekBox): { x: number; y: number } {
  const x = Math.round(cursor.x - area.x);
  const y = Math.round(cursor.y - area.y);
  const inside = x >= 0 && y >= 0 && x <= area.width && y <= area.height;
  return inside ? { x, y } : { x: Math.round(area.width / 2), y: Math.round(area.height / 2) };
}
