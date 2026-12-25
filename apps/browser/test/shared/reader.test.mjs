import assert from 'node:assert/strict';
import { test } from 'node:test';
import reader from '../../dist/shared/reader.js';

const { DEFAULT_READER_STYLE, READER_PALETTE, sanitizeReaderStyle } = reader;

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
};

test('every text color reaches WCAG AA on its page and on the paragraph being read', () => {
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
  for (const [name, colors] of Object.entries(READER_PALETTE))
    for (const text of ['text', 'muted', 'link'])
      for (const behind of ['page', 'mark']) {
        const ratio = contrast(colors[text], colors[behind]);
        assert.ok(ratio >= 4.5, `${name}: ${text} on ${behind} is ${ratio.toFixed(2)}`);
      }
});

test('only complete, known values pass', () => {
  const style = { size: 24, easy: true, color: 'sepia', always: true };
  assert.deepEqual(sanitizeReaderStyle({ ...style, extra: 'x' }), style);
  assert.deepEqual(sanitizeReaderStyle(DEFAULT_READER_STYLE), DEFAULT_READER_STYLE);
  for (const bad of [
    null,
    'x',
    {},
    { ...style, size: 14 },
    { ...style, size: 34 },
    { ...style, size: 21 },
    { ...style, size: NaN },
    { ...style, size: '24' },
    { ...style, easy: 1 },
    { ...style, always: 'yes' },
    { ...style, color: 'red' },
    { ...style, color: 'constructor' },
  ])
    assert.equal(sanitizeReaderStyle(bad), null);
});
