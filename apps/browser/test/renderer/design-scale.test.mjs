import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { baselineFile, rawValues } from '../../scripts/design-scale.mjs';

test('styles use the design scale instead of new raw sizes, corners, layers and durations', () => {
  const baseline = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
  const added = [];
  for (const [file, values] of Object.entries(rawValues())) {
    for (const [value, count] of Object.entries(values)) {
      const allowed = baseline[file]?.[value] ?? 0;
      if (count > allowed) added.push(`${file}  ${value}  (${count}, baseline ${allowed})`);
    }
  }
  assert.deepEqual(
    added,
    [],
    'Use a token from src/renderer/public/tokens.css (see docs/design-system.md). ' +
      'If a raw value is really needed, run `node scripts/design-scale.mjs --write` and explain why in the PR.',
  );
});
