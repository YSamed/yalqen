import assert from 'node:assert/strict';
import test from 'node:test';
import { BADGE_BITMAP_SIZE, badgeBitmap, badgeLabel } from '../../../dist/main/app/badge-label.js';

test('the badges of open pages add up', () => {
  assert.equal(badgeLabel([3, 5], true), '8');
  assert.equal(badgeLabel([3, null], true), '3');
});

test('a badge without a number shows a dot', () => {
  assert.equal(badgeLabel([null], true), '•');
  assert.equal(badgeLabel([null, null], true), '•');
});

test('totals over 99 are capped', () => {
  assert.equal(badgeLabel([99], true), '99');
  assert.equal(badgeLabel([100, 50], true), '99+');
});

test('no open badge clears the icon', () => {
  assert.equal(badgeLabel([], true), '');
  assert.equal(badgeLabel(new Map().values(), true), '');
});

test('with site badges off the icon never shows a badge', () => {
  assert.equal(badgeLabel([3, 5], false), '');
  assert.equal(badgeLabel([null], false), '');
  assert.equal(badgeLabel([150], false), '');
});

const lit = (pixels, x, y) => {
  const offset = (y * BADGE_BITMAP_SIZE + x) * 4;
  return [...pixels.subarray(offset, offset + 4)];
};
const white = (pixels) => {
  let count = 0;
  for (let offset = 0; offset < pixels.length; offset += 4)
    if (pixels[offset] === 255 && pixels[offset + 1] === 255 && pixels[offset + 2] === 255) count++;
  return count;
};

test('the overlay is a red disc with clear corners', () => {
  const pixels = badgeBitmap('');
  assert.equal(pixels.length, BADGE_BITMAP_SIZE * BADGE_BITMAP_SIZE * 4);
  assert.deepEqual(lit(pixels, 0, 0), [0, 0, 0, 0]);
  assert.deepEqual(lit(pixels, 4, 16), [0x25, 0x30, 0xd9, 255]);
  assert.equal(white(pixels), 0);
});

test('the overlay draws each character of the label in white', () => {
  const one = white(badgeBitmap('1'));
  const eight = white(badgeBitmap('8'));
  assert.ok(one > 0);
  assert.ok(eight > one);
  assert.ok(white(badgeBitmap('99+')) > 0);
  assert.equal(white(badgeBitmap('x')), 0);
});
