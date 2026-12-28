// Picks the color most of the page's top edge shows, so the toolbar can blend into the page the way Dia's does.
export function edgeColor(bitmap: Uint8Array, width: number, height: number, samples = 48): string | null {
  if (width <= 0 || height <= 0 || bitmap.length < width * height * 4) return null;
  // The bottom row of the strip, below the thin loading bars sites draw at the very top (YouTube's red one).
  const row = height - 1;
  const buckets = new Map<number, { count: number; at: number }>();
  // Just in from each end, clear of the page's scrollbar.
  const corners = [1, samples - 2];
  const cornerKeys: number[] = [];
  let cornerAt = -1;
  let opaque = 0;
  for (let index = 0; index < samples; index++) {
    const x = Math.min(width - 1, Math.floor(((index + 0.5) * width) / samples));
    const at = (row * width + x) * 4;
    if (bitmap[at + 3]! < 250) continue;
    opaque++;
    const key = ((bitmap[at + 2]! >> 3) << 10) | ((bitmap[at + 1]! >> 3) << 5) | (bitmap[at]! >> 3);
    if (corners.includes(index)) {
      cornerKeys.push(key);
      cornerAt = at;
    }
    const bucket = buckets.get(key);
    if (bucket) bucket.count++;
    else buckets.set(key, { count: 1, at });
  }
  let best: { count: number; at: number } | null = null;
  for (const bucket of buckets.values()) {
    if (!best || bucket.count > best.count) best = bucket;
  }
  if (best && best.count * 2 >= opaque && opaque * 2 >= samples) return hex(bitmap, best.at);
  // A glow behind the page's middle (YouTube's ambient mode) leaves no clear color, but both corners still agree on it.
  if (cornerKeys.length === 2 && cornerKeys[0] === cornerKeys[1]) return hex(bitmap, cornerAt);
  // A busy edge (a photo or a gradient header) gives no clear color, so the toolbar keeps the card's own.
  return null;
}

function hex(bitmap: Uint8Array, at: number): string {
  return `#${[bitmap[at + 2]!, bitmap[at + 1]!, bitmap[at]!].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}
