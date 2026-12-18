import assert from 'node:assert/strict';
import { test } from 'node:test';
import captions from '../../dist/shared/caption-lines.js';

const lines = (text, width) => captions.captionLines(text, width, (line) => line.length);

test('captions keep the line breaks of the page and drop empty lines', () => {
  assert.deepEqual(lines(' First  line \n\n second ', 40), ['First line', 'second']);
  assert.deepEqual(lines('', 40), []);
});

test('long captions wrap between words', () => {
  assert.deepEqual(lines('one two three four', 9), ['one two', 'three', 'four']);
});

test('captions without spaces wrap too', () => {
  const wrapped = lines('我们今天要学习如何使用浏览器', 5);
  assert.ok(wrapped.length > 1 && wrapped.every((line) => line.length <= 5));
  assert.equal(wrapped.join(''), '我们今天要学习如何使用浏览器');
});

test('only the latest lines stay when a caption is too tall', () => {
  assert.deepEqual(lines('1\n2\n3\n4\n5', 9), ['2', '3', '4', '5']);
});

test('oversized words wrap without splitting grapheme clusters', () => {
  assert.deepEqual(lines('bu kelimeler', 4), ['bu', 'keli', 'mele', 'r']);
  assert.deepEqual(lines('aabbccdd ee', 4), ['aabb', 'ccdd', 'ee']);
  assert.deepEqual(lines('aab\u0301cc', 3), ['aa', 'b\u0301c', 'c']);
});
