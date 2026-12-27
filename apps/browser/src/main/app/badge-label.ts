// What the app icon shows for the badges open pages asked for: '' for nothing, '•' for a badge without a number.
export function badgeLabel(counts: Iterable<number | null>, enabled: boolean): string {
  if (!enabled) return '';
  let total = 0;
  let any = false;
  for (const count of counts) {
    any = true;
    total += count ?? 0;
  }
  if (!any) return '';
  if (total === 0) return '•';
  return total > 99 ? '99+' : String(total);
}

export const BADGE_BITMAP_SIZE = 32;

// 3×5 glyphs, one row per string, '#' for a lit cell.
const GLYPHS: Record<string, string[]> = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '.##', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '.#.', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  '+': ['...', '.#.', '###', '.#.', '...'],
};

// Windows draws the badge as a 16px overlay icon on each taskbar button: a red disc with white digits,
// painted here at 2x as BGRA because the main process has no canvas to draw text with.
export function badgeBitmap(label: string): Buffer {
  const size = BADGE_BITMAP_SIZE;
  const pixels = Buffer.alloc(size * size * 4);
  const radius = size / 2 - 0.5;
  const paint = (x: number, y: number, [red, green, blue]: number[], alpha: number) => {
    const offset = (y * size + x) * 4;
    pixels[offset] = Math.round(blue * alpha);
    pixels[offset + 1] = Math.round(green * alpha);
    pixels[offset + 2] = Math.round(red * alpha);
    pixels[offset + 3] = Math.round(255 * alpha);
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2);
      const alpha = Math.min(1, Math.max(0, radius - distance + 0.5));
      if (alpha > 0) paint(x, y, [0xd9, 0x30, 0x25], alpha);
    }
  const glyphs = [...label].map((character) => GLYPHS[character]).filter((glyph) => glyph !== undefined);
  if (glyphs.length === 0) return pixels;
  // Two pixels per cell fit three glyphs and their gaps across the disc; one or two glyphs get three.
  const cell = glyphs.length > 2 ? 2 : 3;
  const width = glyphs.length * 3 * cell + (glyphs.length - 1) * cell;
  const left = Math.floor((size - width) / 2);
  const top = Math.floor((size - 5 * cell) / 2);
  glyphs.forEach((glyph, index) => {
    const glyphLeft = left + index * 4 * cell;
    glyph.forEach((row, rowIndex) => {
      [...row].forEach((lit, column) => {
        if (lit !== '#') return;
        for (let dy = 0; dy < cell; dy++)
          for (let dx = 0; dx < cell; dx++)
            paint(glyphLeft + column * cell + dx, top + rowIndex * cell + dy, [255, 255, 255], 1);
      });
    });
  });
  return pixels;
}
