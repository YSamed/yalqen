import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import whatsNew from '../../../dist/shared/whats-new.js';
import log from '../../../dist/main/app/whats-new-log.js';
import card from '../../../dist/main/window/whats-new-card.js';

const { WHATS_NEW, itemsFor, releaseToAnnounce, stepDot } = whatsNew;
const item = { art: 'split', title: 'whatsNew.splitTitle', body: 'whatsNew.splitBody' };
const releases = [
  { version: '0.5.32', items: [{ ...item, platform: 'darwin' }] },
  { version: '0.5.30', items: [item] },
  { version: '0.5.9', items: [item] },
];
const announced = (version, seen, platform = 'darwin') =>
  releaseToAnnounce(version, seen, platform, releases)?.version ?? null;

test('an update announces its features, also from a version that never recorded one', () => {
  assert.equal(announced('0.5.30', null), '0.5.30');
  assert.equal(announced('0.5.30', '0.5.9'), '0.5.30');
});

test('a version is announced once, and going back to an older one announces nothing', () => {
  assert.equal(announced('0.5.30', '0.5.30'), null);
  assert.equal(announced('0.5.9', '0.5.30'), null);
});

test('a version without features for this system announces nothing', () => {
  assert.equal(announced('0.5.31', '0.5.30'), null);
  assert.equal(announced('0.5.32', '0.5.30', 'win32'), null);
  assert.equal(announced('0.5.32', '0.5.30'), '0.5.32');
});

test('the seen version survives a restart, so a first install stays quiet on its next launch', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-whats-new-'));
  try {
    assert.equal(new log.WhatsNewLog(directory).seen(), null);
    new log.WhatsNewLog(directory).markSeen('0.5.30');
    assert.equal(announced('0.5.30', new log.WhatsNewLog(directory).seen()), null);
    fs.writeFileSync(path.join(directory, 'whats-new.json'), '{');
    assert.equal(new log.WhatsNewLog(directory).seen(), null);
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
});

test('the list is newest first and every system gets a feature', () => {
  const versions = WHATS_NEW.map((release) => release.version);
  assert.deepEqual(
    versions,
    versions.toSorted((a, b) => b.localeCompare(a, 'en', { numeric: true })),
  );
  for (const platform of ['darwin', 'win32', 'linux']) {
    const drawings = itemsFor(WHATS_NEW[0], platform).map(({ art }) => art);
    assert.ok(drawings.length >= 1);
    assert.equal(new Set(drawings).size, drawings.length, 'the card tells its features apart by their drawing');
  }
});

test('at most seven dots show and they follow the step, so any number of features fits', () => {
  const row = (step, total) => Array.from({ length: total }, (_, index) => stepDot(index, step, total));
  for (const total of [1, 6, 7, 8, 40]) {
    for (let step = 0; step < total; step++) {
      const dots = row(step, total);
      assert.equal(dots[step], 'shown');
      assert.equal(dots.filter((dot) => dot !== 'hidden').length, Math.min(total, 7));
    }
  }
  assert.deepEqual(row(0, 9).slice(5), ['shown', 'edge', 'hidden', 'hidden']);
  assert.deepEqual(row(4, 9), ['hidden', 'edge', 'shown', 'shown', 'shown', 'shown', 'shown', 'edge', 'hidden']);
});

const root = fileURLToPath(new URL('../../../', import.meta.url));
const CARDS_SINCE = '0.5.33';
const isBefore = (version, other) => version.localeCompare(other, 'en', { numeric: true }) < 0;

function hasFeatures(changelog, version) {
  const notes = changelog.split(/^## /m).find((section) => section.startsWith(`[${version}]`)) ?? '';
  return /^### Features$/m.test(notes);
}

test('features are found only in the notes of the asked version', () => {
  const changelog = '# Changelog\n\n## [1.0.1](x)\n\n### Bug Fixes\n\n* a\n\n## [1.0.0](x)\n\n### Features\n\n* b\n';
  assert.equal(hasFeatures(changelog, '1.0.0'), true);
  assert.equal(hasFeatures(changelog, '1.0.1'), false);
  assert.equal(hasFeatures(changelog, '1.0.2'), false);
});

// Release Please writes the version and the changelog in its pull request, so this stops a release there.
test('a release with new features has a card', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  if (isBefore(version, CARDS_SINCE) || !hasFeatures(changelog, version)) return;
  assert.ok(
    WHATS_NEW.some((release) => release.version === version),
    `${version} has features in CHANGELOG.md but no entry in src/shared/whats-new.ts. See RELEASING.md.`,
  );
});

test('a card waits for the next patch version at most, or it would never be shown', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const next = version.replace(/\d+$/, (patch) => Number(patch) + 1);
  assert.equal(isBefore(next, WHATS_NEW[0].version), false, `${WHATS_NEW[0].version} is after ${next}`);
});

test('the card keeps to the bottom right corner and shrinks with the page', () => {
  assert.deepEqual(card.whatsNewBounds({ x: 200, y: 50, width: 1000, height: 700 }), {
    x: 820,
    y: 330,
    width: 384,
    height: 424,
  });
  const small = card.whatsNewBounds({ x: 0, y: 0, width: 300, height: 320 });
  assert.deepEqual([small.width, small.height], [308, 328]);
});
