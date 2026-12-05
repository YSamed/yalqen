import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const nativeTheme = Object.assign(new EventEmitter(), { shouldUseDarkColors: false });
require('electron');
require.cache[require.resolve('electron')].exports = { nativeTheme };
const { themeNativeTitleBar } = require('../../../dist/main/window/native-title-bar.js');

function open(platform) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  const colors = [];
  const window = Object.assign(new EventEmitter(), { setAccentColor: (color) => colors.push(color) });
  Object.defineProperty(process, 'platform', { value: platform });
  try {
    themeNativeTitleBar(window);
  } finally {
    Object.defineProperty(process, 'platform', original);
  }
  return { window, colors };
}

test('a native title bar on Windows follows the app theme until its window closes', () => {
  const { window, colors } = open('win32');
  assert.deepEqual(colors, ['#f5f5f7']);
  nativeTheme.shouldUseDarkColors = true;
  nativeTheme.emit('updated');
  assert.deepEqual(colors, ['#f5f5f7', '#1e1f21']);
  window.emit('closed');
  nativeTheme.emit('updated');
  assert.equal(colors.length, 2);
  assert.equal(nativeTheme.listenerCount('updated'), 0);
});

test('other platforms have no accent color to set', () => {
  for (const platform of ['darwin', 'linux']) assert.deepEqual(open(platform).colors, []);
  assert.equal(nativeTheme.listenerCount('updated'), 0);
});
