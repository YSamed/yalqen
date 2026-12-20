import assert from 'node:assert/strict';
import { test } from 'node:test';
import media from '../../../dist/main/tabs/tab-media.js';

function player(id) {
  const frame = { isDestroyed: () => false };
  frame.framesInSubtree = [frame];
  const read = Promise.withResolvers();
  const webContents = {
    mainFrame: frame,
    isDestroyed: () => false,
    isCurrentlyAudible: () => true,
    executeJavaScriptInIsolatedWorld: () => read.promise,
  };
  return {
    tab: { id, url: 'https://example.com/', view: { webContents } },
    finish: () => read.resolve({ title: id, paused: false, position: 1 }),
  };
}

test('a late media read cannot replace another player or restore a closed one', async () => {
  const first = player('first');
  const second = player('second');
  const changes = [];
  const playback = new media.TabMedia({
    find: (id) => (id === 'first' ? first.tab : second.tab),
    changed: () => changes.push(playback.mediaState()?.title),
  });
  const previous = playback.audioChanged('first', true);
  const current = playback.audioChanged('second', true);
  second.finish();
  await current;
  first.finish();
  await previous;
  assert.equal(playback.mediaState().tabId, 'second');
  assert.deepEqual(changes, ['second']);
  const pending = playback.refreshIfCurrent('second');
  playback.forget('second');
  await pending;
  assert.equal(playback.mediaState(), null);
  assert.deepEqual(changes, ['second']);
});
