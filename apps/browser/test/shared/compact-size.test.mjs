import assert from 'node:assert/strict';
import { test } from 'node:test';
import compactSize from '../../dist/shared/compact-size.js';

const { COMPACT_ICON_SIZES, compactMetrics, isCompactIconSize } = compactSize;

test('compact icon sizes grow from small to extra large, and medium keeps the original column', () => {
  assert.deepEqual(COMPACT_ICON_SIZES, ['small', 'medium', 'large', 'xlarge']);
  assert.deepEqual(compactMetrics('medium'), { rail: 50, tile: 36, icon: 16, pinnedIcon: 18 });
  const sizes = COMPACT_ICON_SIZES.map(compactMetrics);
  for (const key of ['rail', 'tile', 'icon', 'pinnedIcon']) {
    for (let i = 1; i < sizes.length; i++) assert.ok(sizes[i - 1][key] < sizes[i][key], `${key} ${i}`);
  }
  for (const metrics of sizes) assert.ok(metrics.tile < metrics.rail);
});

test('an unknown icon size falls back to medium', () => {
  assert.equal(isCompactIconSize('large'), true);
  assert.equal(isCompactIconSize('huge'), false);
  assert.deepEqual(compactMetrics(undefined), compactMetrics('medium'));
  assert.deepEqual(compactMetrics('huge'), compactMetrics('medium'));
});
