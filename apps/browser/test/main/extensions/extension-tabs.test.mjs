import assert from 'node:assert/strict';
import { test } from 'node:test';
import extensionTabs from '../../../dist/main/extensions/extension-tabs.js';

const page = {
  id: 7,
  getURL: () => 'https://a.example/x',
  getTitle: () => 'A',
  isCurrentlyAudible: () => false,
  isAudioMuted: () => false,
  isLoading: () => false,
};
const host = { windowId: () => 1, isActive: () => true };

test('an extension sees the address of a page that it may run on, or that the user just used it on', () => {
  const address = ({ permissions = [], hosts = [], invoked = false }) => {
    const grants = { of: () => ({ permissions, hosts }), seesUrls: () => permissions.includes('tabs') };
    const { url, title } = new extensionTabs.ExtensionTabs(
      host,
      grants,
      () => -1,
      () => invoked,
    ).describe(page, 'a');
    return [url, title];
  };
  const seen = ['https://a.example/x', 'A'];
  const hidden = [undefined, undefined];
  assert.deepEqual(address({}), hidden);
  assert.deepEqual(address({ permissions: ['tabs'] }), seen);
  assert.deepEqual(address({ hosts: ['https://*.example/*'] }), seen);
  assert.deepEqual(address({ hosts: ['https://b.example/*'] }), hidden);
  assert.deepEqual(address({ permissions: ['activeTab'] }), hidden);
  assert.deepEqual(address({ permissions: ['activeTab'], invoked: true }), seen);
  assert.deepEqual(address({ invoked: true }), hidden, 'a click alone gives no access');
});
