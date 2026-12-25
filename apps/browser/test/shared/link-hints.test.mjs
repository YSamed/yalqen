import assert from 'node:assert/strict';
import { test } from 'node:test';
import linkHints from '../../dist/shared/link-hints.js';
import mainHints from '../../dist/main/pages/link-hints.js';

const { MAX_LINK_HINTS, hintLabels } = linkHints;

test('labels are unique, short, and none starts with another one', () => {
  for (const count of [1, 2, 15, 16, 17, 225, 226, MAX_LINK_HINTS]) {
    const labels = hintLabels(count);
    assert.equal(labels.length, count);
    const sorted = labels.toSorted();
    for (let i = 1; i < sorted.length; i++) assert.ok(!sorted[i].startsWith(sorted[i - 1]), `${count}: ${sorted[i]}`);
    assert.ok(labels.every((label) => /^[a-z]+$/.test(label) && 15 ** (label.length - 1) < Math.max(count, 2)));
  }
});

test('a letter comes from the typed character, or from the key on keyboards without Latin letters', () => {
  const { hintLetter } = mainHints;
  assert.equal(hintLetter({ key: 'S', code: 'KeyS' }), 's');
  assert.equal(hintLetter({ key: 'a', code: 'KeyQ' }), 'a');
  assert.equal(hintLetter({ key: 'ы', code: 'KeyS' }), 's');
  assert.equal(hintLetter({ key: 'ı', code: 'KeyI' }), 'i');
  assert.equal(hintLetter({ key: 'Process', code: 'KeyD' }), 'd');
  assert.equal(hintLetter({ key: ' ', code: 'Space' }), null);
  assert.equal(hintLetter({ key: '1', code: 'Digit1' }), null);
});
