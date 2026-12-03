export const PEEK_INSET = 8;
export const PEEK_HEADER = 40;
export const PEEK_WIDTH_SHARE = 0.8;
export const PEEK_MIN_WIDTH = 640;

export interface PeekBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function peekLayout(width: number, height: number, inset = PEEK_INSET): { card: PeekBox; body: PeekBox } {
  const available = Math.max(0, width - 2 * inset);
  const cardWidth =
    inset === 0 ? available : Math.min(available, Math.max(PEEK_MIN_WIDTH, Math.round(width * PEEK_WIDTH_SHARE)));
  const cardHeight = Math.max(0, height - inset);
  const header = Math.min(PEEK_HEADER, cardHeight);
  const card = { x: Math.round((width - cardWidth) / 2), y: inset, width: cardWidth, height: cardHeight };
  return { card, body: { x: card.x, y: card.y + header, width: cardWidth, height: cardHeight - header } };
}

export function peekOrigin(cursor: { x: number; y: number }, area: PeekBox): { x: number; y: number } {
  const x = Math.round(cursor.x - area.x);
  const y = Math.round(cursor.y - area.y);
  const inside = x >= 0 && y >= 0 && x <= area.width && y <= area.height;
  return inside ? { x, y } : { x: Math.round(area.width / 2), y: Math.round(area.height / 2) };
}
