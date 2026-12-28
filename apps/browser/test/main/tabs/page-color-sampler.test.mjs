import assert from 'node:assert/strict';
import { test } from 'node:test';
import sampler from '../../../dist/main/tabs/page-color-sampler.js';

const { PageColorSampler } = sampler;

test('a capture from a replaced view is ignored and repeated colors emit only one change', async () => {
  let changes = 0;
  const sampler = new PageColorSampler(
    () => 4,
    () => changes++,
    () => true,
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

function page(shown) {
  let captures = 0;
  const view = {
    webContents: {
      isDestroyed: () => false,
      capturePage: async () => {
        captures++;
        return { isEmpty: () => true };
      },
    },
  };
  const tab = { id: 'tab-1', url: 'https://a.test/', view, pageColor: '#112233' };
  const colors = new PageColorSampler(
    () => 800,
    () => {},
    () => shown,
  );
  return { colors, tab, view, captures: () => captures };
}

test('a page is captured for its color only while its tab is on screen', async () => {
  const behind = page(false);
  assert.equal(await behind.colors.readPageColor(behind.tab, behind.view), undefined);
  assert.equal(behind.captures(), 0, 'a capture would make the hidden page believe it is visible');

  const front = page(true);
  await front.colors.readPageColor(front.tab, front.view);
  assert.equal(front.captures(), 1);
});

test('a page that loads behind drops its old color, so it is read again once shown', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { colors, tab, view, captures } = page(false);
  colors.samplePageColor(tab, view);
  t.mock.timers.tick(1500);
  assert.equal(tab.pageColor, null);
  assert.equal(captures(), 0);
});
