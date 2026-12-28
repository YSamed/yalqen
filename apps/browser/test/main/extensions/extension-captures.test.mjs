import assert from 'node:assert/strict';
import { test } from 'node:test';
import captures from '../../../dist/main/extensions/extension-captures.js';

const EXTENSION = 'a'.repeat(32);
const session = { name: 'daily' };

function page(id, url, options = {}) {
  return {
    id,
    session,
    url,
    isDestroyed: () => false,
    getURL() {
      return this.url;
    },
    getMediaSourceId: (consumer) => `stream-${id}-${consumer.id}`,
    capturePage: async () => ({
      isEmpty: () => true,
      toPNG: () => Buffer.from('png'),
      toJPEG: (quality) => Buffer.from(`q${quality}`),
    }),
    ...options,
  };
}

function setup(pages, grant = { permissions: ['activeTab'], hosts: [] }) {
  const tabs = {
    active: () => pages[0],
    currentWindow: () => 1,
    target: (id, caller) => pages.find((candidate) => candidate.id === id) ?? caller,
  };
  return new captures.ExtensionCaptures(session, { isTab: (contents) => contents.tab !== false }, tabs, {
    of: () => grant,
  });
}

test('a tab can only be streamed while it stays on the site the extension was invoked on', () => {
  const tab = page(1, 'https://a.example/start');
  const popup = page(2, `chrome-extension://${EXTENSION}/popup.html`);
  const api = setup([tab, popup]);
  const stream = () => api.streamId(EXTENSION, { targetTabId: 1 }, popup);
  assert.throws(stream, /has not been invoked/);
  api.invoked(EXTENSION, tab);
  assert.equal(stream(), 'stream-1-2');
  tab.url = 'https://a.example/next';
  assert.equal(stream(), 'stream-1-2');
  tab.url = 'https://b.example/';
  assert.throws(stream, /has not been invoked/);
  tab.url = 'https://a.example/';
  api.forget(EXTENSION);
  assert.throws(stream, /has not been invoked/);
});

test('invoking an extension outside a tab or on another profile grants nothing', () => {
  const popup = page(2, `chrome-extension://${EXTENSION}/popup.html`);
  for (const options of [{ tab: false }, { session: { name: 'private' } }, { isDestroyed: () => true }]) {
    const tab = page(1, 'https://a.example/', options);
    const api = setup([tab, popup]);
    api.invoked(EXTENSION, tab);
    assert.throws(() => api.streamId(EXTENSION, { targetTabId: 1 }, popup), /has not been invoked/);
  }
});

test('a picture of the visible tab needs a permission and keeps the asked format', async () => {
  const tab = page(1, 'https://a.example/');
  const api = setup([tab]);
  assert.equal(
    await api.visibleTab(EXTENSION, [{ format: 'png' }]),
    `data:image/png;base64,${Buffer.from('png').toString('base64')}`,
  );
  const jpeg = (quality) => `data:image/jpeg;base64,${Buffer.from(`q${quality}`).toString('base64')}`;
  assert.equal(await api.visibleTab(EXTENSION, []), jpeg(92));
  assert.equal(await api.visibleTab(EXTENSION, [1, { quality: 400 }]), jpeg(100));
  await assert.rejects(setup([tab], { permissions: [], hosts: [] }).visibleTab(EXTENSION, []), /'activeTab'/);
});

test('a page is only saved when the extension may read it', () => {
  const tab = page(1, 'https://a.example/');
  assert.throws(() => setup([tab]).mhtml(EXTENSION, {}), /tabId is required/);
  const denied = setup([tab], { permissions: [], hosts: ['https://b.example/*'] });
  assert.throws(() => denied.mhtml(EXTENSION, { tabId: 1 }), /Cannot access/);
  tab.url = 'yalqen://settings';
  assert.throws(() => setup([tab]).mhtml(EXTENSION, { tabId: 1 }), /Cannot access/);
});
