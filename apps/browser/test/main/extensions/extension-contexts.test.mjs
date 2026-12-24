import assert from 'node:assert/strict';
import { test } from 'node:test';
import contexts from '../../../dist/main/extensions/extension-contexts.js';

const ID = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const page = (id, url, view) => ({ id, view, getURL: () => url });
const sources = {
  session: { serviceWorkers: { getAllRunning: () => ({ 1: { scope: `chrome-extension://${ID}/` } }) } },
  pages: [
    page(1, `chrome-extension://${ID}/page.html`, 'TAB'),
    page(2, `chrome-extension://${ID}/popup.html`, 'POPUP'),
    page(3, `chrome-extension://${ID}/offscreen.html`, null),
    page(4, `chrome-extension://${OTHER}/page.html`, 'TAB'),
    page(5, 'https://a.example/', 'TAB'),
  ],
  host: { viewType: ({ view }) => view, windowId: () => 9 },
};
const list = (filter, id = ID) =>
  contexts
    .extensionContexts(id, filter, sources)
    .map(({ contextType, tabId, windowId }) => `${contextType} ${tabId} ${windowId}`);

test('an extension sees its own worker and pages, and only a tab has a tab id', () => {
  assert.deepEqual(list(undefined), ['BACKGROUND -1 -1', 'TAB 1 9', 'POPUP -1 9', 'OFFSCREEN_DOCUMENT -1 -1']);
  assert.deepEqual(list({}, OTHER), ['TAB 4 9']);
});

test('every filter narrows the list, and filters combine', () => {
  assert.deepEqual(list({ contextTypes: ['TAB', 'POPUP'] }), ['TAB 1 9', 'POPUP -1 9']);
  assert.deepEqual(list({ contextTypes: ['TAB', 'POPUP'], tabIds: [-1] }), ['POPUP -1 9']);
  assert.deepEqual(list({ windowIds: [-1], frameIds: [0] }), ['OFFSCREEN_DOCUMENT -1 -1']);
  assert.deepEqual(list({ documentUrls: [`chrome-extension://${ID}/page.html`] }), ['TAB 1 9']);
  assert.deepEqual(list({ documentOrigins: [`chrome-extension://${OTHER}`] }), []);
  assert.deepEqual(list({ contextIds: [`${ID}-background`] }), ['BACKGROUND -1 -1']);
  assert.deepEqual(list({ incognito: true }), []);
  assert.equal(list({ incognito: false, contextTypes: 'TAB' }).length, 4);
});
