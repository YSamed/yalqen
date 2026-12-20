import assert from 'node:assert/strict';
import { test } from 'node:test';
import colors from '../../../dist/main/tabs/page-color-sampler.js';

test('a capture from a replaced view is ignored and repeated colors emit only one change', async () => {
  let changes = 0;
  const sampler = new colors.PageColorSampler(
    () => 4,
    () => changes++,
  );
  const view = {
    webContents: {
      isDestroyed: () => false,
      capturePage: async () => ({
        isEmpty: () => false,
        getSize: () => ({ width: 4, height: 4 }),
        toBitmap: () => Buffer.alloc(64, Buffer.from([51, 34, 17, 255])),
      }),
    },
  };
  const tab = { url: 'https://example.com/', view, pageColor: null };
  const pending = sampler.readPageColor(tab, view);
  tab.view = { ...view };
  assert.equal(await pending, undefined);
  const color = await sampler.readPageColor(tab, tab.view);
  assert.equal(color, '#112233');
  sampler.setPageColor(tab, color);
  sampler.setPageColor(tab, color);
  assert.equal(tab.pageColor, color);
  assert.equal(changes, 1);
});
