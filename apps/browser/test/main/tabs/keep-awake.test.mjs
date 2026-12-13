import assert from 'node:assert/strict';
import { test } from 'node:test';
import keepAwake from '../../../dist/main/tabs/keep-awake.js';

const { keepAwakePatch, keepsAwake } = keepAwake;

test('a site kept awake covers its other pages and subdomains, and nothing else', () => {
  const list = ['https://mail.example.com'];
  assert.equal(keepsAwake(list, 'https://mail.example.com/inbox'), true);
  assert.equal(keepsAwake(list, 'https://example.com/'), true);
  assert.equal(keepsAwake(list, 'https://chat.example.com/room'), true);
  assert.equal(keepsAwake(list, 'https://example.org/'), false);
  assert.equal(keepsAwake(list, 'https://notexample.com/'), false);
  assert.equal(keepsAwake([], 'https://mail.example.com/'), false);
  for (const url of ['yalqen://newtab/', 'file:///tmp/a.html', 'about:blank', 'not a url'])
    assert.equal(keepsAwake(list, url), false, url);
});

test('turning a site on or off replaces every entry for that site', () => {
  const list = ['https://a.example.com', 'https://other.test'];
  assert.deepEqual(keepAwakePatch(list, 'https://b.example.com/x', true), [
    'https://other.test',
    'https://b.example.com',
  ]);
  assert.deepEqual(keepAwakePatch(list, 'https://example.com/', false), ['https://other.test']);
  assert.equal(keepAwakePatch(list, 'yalqen://settings/', true), null);
});
