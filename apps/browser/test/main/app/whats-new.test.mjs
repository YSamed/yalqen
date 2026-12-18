import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import whatsNew from '../../../dist/shared/whats-new.js';
import log from '../../../dist/main/app/whats-new-log.js';
import card from '../../../dist/main/window/whats-new-card.js';

const { WHATS_NEW, itemsFor, releaseToAnnounce } = whatsNew;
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

test('the list is newest first and every system gets one to six features', () => {
  const versions = WHATS_NEW.map((release) => release.version);
  assert.deepEqual(
    versions,
    versions.toSorted((a, b) => b.localeCompare(a, 'en', { numeric: true })),
  );
  for (const platform of ['darwin', 'win32', 'linux']) {
    const count = itemsFor(WHATS_NEW[0], platform).length;
    assert.ok(count >= 1 && count <= 6);
  }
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
