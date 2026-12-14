import assert from 'node:assert/strict';
import { test } from 'node:test';
import pageChoice from '../../../dist/main/privacy/page-choice.js';

const { choose } = pageChoice;

function fakePage(url = 'https://example.com/login') {
  const listeners = new Map();
  const frame = {};
  const contents = {
    url,
    destroyed: false,
    mainFrame: frame,
    getURL: () => contents.url,
    isDestroyed: () => contents.destroyed,
    on: (name, listener) => listeners.set(name, listener),
    off: (name, listener) => listeners.get(name) === listener && listeners.delete(name),
    navigate: (isMainFrame) => listeners.get('did-start-navigation')?.({ isMainFrame }),
    listeners,
  };
  return { contents, frame, parent: { isDestroyed: () => false } };
}

test('a page choice holds while the page stays on the same document and origin', async () => {
  const page = fakePage();
  const choosing = new WeakSet();
  let permitted = true;
  const result = await choose({ ...page, choosing, stillPermitted: () => permitted }, async (current) => {
    assert.equal(choosing.has(page.contents), true);
    assert.equal(current(), true);
    page.contents.navigate(false);
    assert.equal(current(), true, 'a subframe navigation keeps the choice');
    permitted = false;
    assert.equal(current(), false);
    permitted = true;
    page.contents.navigate(true);
    assert.equal(current(), false);
    return 'chosen';
  });
  assert.equal(result, 'chosen');
  assert.equal(choosing.has(page.contents), false);
  assert.equal(page.contents.listeners.size, 0);
});

test('a page choice ends when the page moves, and a failure counts as no choice', async () => {
  const page = fakePage();
  const choosing = new WeakSet();
  const moved = await choose({ ...page, choosing, stillPermitted: () => true }, async (current) => {
    page.contents.url = 'https://example.com/other';
    return current() ? 'chosen' : null;
  });
  assert.equal(moved, null);
  const failed = await choose({ ...fakePage(), choosing, stillPermitted: () => true }, async () => {
    throw new Error('picker closed');
  });
  assert.equal(failed, null);
});
