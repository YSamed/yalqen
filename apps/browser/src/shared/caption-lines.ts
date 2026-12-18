const MAX_LINES = 4;
const words = new Intl.Segmenter(undefined, { granularity: 'word' });
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function captionLines(text: string, maxWidth: number, measure: (line: string) => number): string[] {
  const lines: string[] = [];
  for (const source of text.split('\n')) {
    let line = '';
    for (const { segment } of words.segment(source.replace(/\s+/g, ' ').trim())) {
      if (segment === ' ') {
        if (line) line += segment;
        continue;
      }
      if (line && measure(line + segment) > maxWidth) {
        lines.push(line.trim());
        line = '';
      }
      if (line || measure(segment) <= maxWidth) {
        line += segment;
        continue;
      }
      // Split oversized words without separating combining marks or emoji sequences.
      for (const { segment: character } of graphemes.segment(segment)) {
        if (line && measure(line + character) > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    if (line.trim()) lines.push(line.trim());
  }
  return lines.slice(-MAX_LINES);
}
