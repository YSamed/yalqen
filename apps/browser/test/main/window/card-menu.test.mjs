import assert from 'node:assert/strict';
import { test } from 'node:test';
import cardMenuModule from '../../../dist/main/window/card-menu.js';

const { cardMenu } = cardMenuModule;

test('a menu template becomes card rows, with disabled and click-less items shown as plain text', () => {
  const { items, picks } = cardMenu([
    { label: 'example.com', enabled: false },
    { label: 'Certificate', click: () => {} },
    { label: 'Hidden', visible: false, click: () => {} },
    { type: 'separator' },
    { label: 'Mode', submenu: [{ label: 'Dark', type: 'radio', checked: true, click: () => {} }] },
  ]);
  assert.deepEqual(
    items.map(({ label, type, enabled }) => [label, type, enabled]),
    [
      ['example.com', 'normal', false],
      ['Certificate', 'normal', true],
      ['', 'separator', true],
      ['Mode', 'submenu', true],
    ],
  );
  assert.equal(items[3].items[0].checked, true);
  assert.equal(picks.size, 2);
  assert.ok(!picks.has(items[0].id));
});

test('picking a checkbox hands its handler the flipped value, a radio always checked', () => {
  const seen = [];
  const { items, picks } = cardMenu([
    { label: 'Ads', type: 'checkbox', checked: true, click: (item) => seen.push(['ads', item.checked]) },
    { label: 'Cookies', type: 'checkbox', checked: false, click: (item) => seen.push(['cookies', item.checked]) },
    {
      label: 'Mic',
      submenu: [{ label: 'Allow', type: 'radio', checked: false, click: (item) => seen.push(['mic', item.checked]) }],
    },
    { label: 'Off', type: 'checkbox', checked: true, enabled: false, click: () => seen.push(['off']) },
  ]);
  picks.get(items[0].id)();
  picks.get(items[1].id)();
  picks.get(items[2].items[0].id)();
  assert.equal(picks.get(items[3].id), undefined);
  assert.deepEqual(seen, [
    ['ads', false],
    ['cookies', true],
    ['mic', true],
  ]);
});
