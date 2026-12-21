import assert from 'node:assert/strict';
import { test } from 'node:test';
import omnibox from '../../../dist/main/extensions/extension-omnibox.js';

test('suggestions belong to one extension and only the current input', () => {
  const extension = { id: 'docs', name: 'Docs', manifest: { omnibox: { keyword: 'doc' } } };
  const extensions = { getAllExtensions: () => [extension], getExtension: () => extension };
  const events = [];
  const lists = [];
  const bar = new omnibox.ExtensionOmnibox({ extensions }, (...event) => events.push(event));
  const show = (list) => lists.push(list);
  bar.call('docs', 'setDefaultSuggestion', [{ description: 'Find <match>%s</match>' }]);
  bar.input('Doc old', show);
  const first = events.at(-1)[2][1];
  bar.input('doc new', show);
  const second = events.at(-1)[2][1];
  const suggestions = [{ content: 'item', description: 'A &amp; B' }];
  bar.call('docs', 'suggest', [first, suggestions]);
  bar.call('other', 'suggest', [second, suggestions]);
  assert.equal(lists.length, 2);
  bar.call('docs', 'suggest', [second, suggestions]);
  assert.deepEqual(
    lists.at(-1).map((item) => item.title),
    ['Find new', 'A & B'],
  );
  assert.equal(bar.submit('doc item', true), true);
  assert.deepEqual(events.at(-1), ['docs', 'omnibox.onInputEntered', ['item', 'newForegroundTab']]);
  bar.call('docs', 'suggest', [second, suggestions]);
  assert.equal(lists.length, 3);
});
