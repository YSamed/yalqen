import assert from 'node:assert/strict';
import { test } from 'node:test';
import previews from '../../../dist/main/window/window-previews.js';

function request(tabId) {
  return {
    tabId,
    url: 'https://' + tabId + '.example/',
    anchor: { x: 1, y: 2, width: 30, height: 20 },
    theme: { dark: false, surface: '#fff', text: '#000', border: '#ccc', accent: '#fa0' },
  };
}

test('only the latest preview can show a card and receive its action', async () => {
  const cards = [];
  const activated = [];
  const owner = {
    window: {},
    isDeveloper: true,
    tabs: {
      previewTab: (id, url) => ({ id, url, contents: null }),
      snapshotFor: (id) => ({ title: id, url: request(id).url, pinned: false }),
      splitOf: () => undefined,
      canSplitWithActive: () => true,
      activate: (id) => activated.push(id),
    },
  };
  const app = { library: () => ({ bookmarks: { has: () => false } }) };
  const controller = new previews.WindowPreviews(owner, app, {});
  controller.overlay.show = (_ticket, _key, view) => cards.push(view.tab.title);
  controller.showPreview(request('first'));
  controller.showPreview(request('second'));
  await new Promise(setImmediate);
  assert.deepEqual(cards, ['second']);
  controller.overlay.onChoose('tab');
  assert.deepEqual(activated, ['second']);
});

test('private windows skip preview lookups', () => {
  const owner = { window: {}, isPrivate: true, tabs: { previewTab: () => assert.fail('unexpected lookup') } };
  const controller = new previews.WindowPreviews(owner, {}, {});
  controller.showPreview(request('private'));
});
