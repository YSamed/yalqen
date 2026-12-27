import assert from 'node:assert/strict';
import { test } from 'node:test';
import pageColor from '../../../dist/main/tabs/page-color.js';

const { edgeColor } = pageColor;

function strip(width, height, colorAt) {
  const bitmap = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = colorAt(x, y);
      bitmap.set([b, g, r, 255], (y * width + x) * 4);
    }
  }
  return bitmap;
}

test('the toolbar takes the color most of the page top edge shows', () => {
  const bitmap = strip(100, 4, (x) => (x < 20 ? [200, 30, 30] : [255, 255, 255]));
  assert.equal(edgeColor(bitmap, 100, 4), '#ffffff');
});

test('a thin loading bar at the very top does not color the toolbar', () => {
  const bitmap = strip(100, 8, (_x, y) => (y < 3 ? [255, 0, 0] : [15, 15, 15]));
  assert.equal(edgeColor(bitmap, 100, 8), '#0f0f0f');
});

test('a glow behind the middle of the edge falls back to the color both corners share', () => {
  const glow = (x) => {
    const lift = Math.max(0, 30 - Math.abs(x - 48)) * 4;
    return [15 + lift, 15 + lift, 15 + lift];
  };
  assert.equal(edgeColor(strip(96, 8, glow), 96, 8), '#0f0f0f');
  const uneven = (x) => (x < 48 ? glow(x) : [15 + x, 15, 15]);
  assert.equal(edgeColor(strip(96, 8, uneven), 96, 8), null);
});

test('a busy or missing edge gives no color', () => {
  const stripes = strip(96, 4, (x) => [x * 2, 0, 0]);
  assert.equal(edgeColor(stripes, 96, 4), null);
  assert.equal(edgeColor(new Uint8Array(8), 100, 4), null);
  assert.equal(edgeColor(new Uint8Array(0), 0, 0), null);
});

test('near-identical shades count as one color', () => {
  const shades = [
    [250, 250, 250],
    [252, 253, 251],
    [249, 251, 252],
  ];
  // Each shade alone covers a third of the samples, so only grouping them gives a color.
  const bitmap = strip(96, 4, (x) => shades[Math.floor(x / 2) % 3]);
  assert.equal(edgeColor(bitmap, 96, 4), '#fafafa');
});
