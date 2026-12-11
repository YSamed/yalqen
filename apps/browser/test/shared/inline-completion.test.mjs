import assert from 'node:assert/strict';
import { test } from 'node:test';
import completion from '../../dist/shared/inline-completion.js';

const { inlineCompletion } = completion;
const history = (url) => ({ kind: 'history', url });

test('a typed host prefix completes to the host', () => {
  assert.deepEqual(inlineCompletion('git', [history('https://github.com/YSamed/yalqen')]), {
    text: 'github.com',
    url: 'https://github.com/',
  });
});

test('the typed text keeps its case, scheme and www', () => {
  assert.deepEqual(inlineCompletion('Git', [history('https://www.github.com/')]), {
    text: 'Github.com',
    url: 'https://www.github.com/',
  });
  assert.equal(
    inlineCompletion('https://www.gi', [history('https://www.github.com/')])?.text,
    'https://www.github.com',
  );
});

test('a typed path completes to the whole address', () => {
  assert.deepEqual(inlineCompletion('github.com/ys', [history('https://github.com/YSamed/yalqen?tab=readme')]), {
    text: 'github.com/ysamed/yalqen?tab=readme',
    url: 'https://github.com/YSamed/yalqen?tab=readme',
  });
});

test('the first suggestion that starts with the typed text wins', () => {
  assert.equal(
    inlineCompletion('yo', [
      { kind: 'command', url: 'yalqen://settings' },
      history('https://example.com/youtube'),
      { kind: 'bookmark', url: 'https://youtube.com/' },
      history('https://yogajournal.com/'),
    ])?.text,
    'youtube.com',
  );
});

test('nothing completes for spaces, exact hosts, other schemes or no match', () => {
  const sites = [history('https://github.com/'), history('file:///Users/me/notes.txt')];
  assert.equal(inlineCompletion('git hub', sites), null);
  assert.equal(inlineCompletion('github.com', sites), null);
  assert.equal(inlineCompletion('notes', sites), null);
  assert.equal(inlineCompletion('xyz', sites), null);
  assert.equal(inlineCompletion('www.', sites), null);
  assert.equal(inlineCompletion('', sites), null);
});
