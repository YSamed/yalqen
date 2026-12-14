import assert from 'node:assert/strict';
import { test } from 'node:test';
import formatBytesModule from '../../dist/shared/format-bytes.js';
import i18n from '../../dist/shared/i18n.js';

const { formatBytes } = formatBytesModule;

test('downloads and site data share one size format', () => {
  i18n.setLocale('tr');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(-5), '0 B');
  assert.equal(formatBytes(900), '900 B');
  assert.equal(formatBytes(4300), '4,2 KB');
  assert.equal(formatBytes(1363149), '1,3 MB');
  assert.equal(formatBytes(150 * 1024 * 1024), '150 MB');
  assert.equal(formatBytes(150.3 * 1024 * 1024), '150,3 MB');
  assert.equal(formatBytes(2 * 1024 ** 4), '2 TB');
  i18n.setLocale('en');
  assert.equal(formatBytes(150.3 * 1024 * 1024), '150.3 MB');
});
