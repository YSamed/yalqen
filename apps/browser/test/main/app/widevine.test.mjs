import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import widevine from '../../../dist/main/app/widevine.js';

const { widevineReady } = widevine;
const settle = () => new Promise((resolve) => setImmediate(resolve));
// Stands in for the real wait, which does not keep the process alive on its own.
const never = () => new Promise((resolve) => setTimeout(resolve, 5_000).unref());

function profile(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-widevine-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test('a start that waited in vain lets the next one open at once, until the module arrives', async (t) => {
  const folder = profile(t);
  const alive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(alive));
  await widevineReady({ folder, whenReady: never, waitMs: 10 });
  assert.equal(fs.readdirSync(folder).length, 1);

  let arrive;
  await widevineReady({ folder, whenReady: () => new Promise((resolve) => (arrive = resolve)), waitMs: 60_000 });
  arrive();
  await settle();
  assert.deepEqual(fs.readdirSync(folder), []);
});

test('a failed download counts as missing and an installed module leaves nothing behind', async (t) => {
  t.mock.method(console, 'error', () => {});
  const folder = profile(t);
  await widevineReady({ folder, whenReady: () => Promise.reject(new Error('offline')) });
  assert.equal(fs.readdirSync(folder).length, 1);
  await widevineReady({ folder, whenReady: async () => {} });
  await settle();
  assert.deepEqual(fs.readdirSync(folder), []);
});

test('a folder that refuses the mark does not stop the start', async (t) => {
  t.mock.method(console, 'error', () => {});
  const folder = path.join(profile(t), 'gone');
  await widevineReady({ folder, whenReady: () => Promise.reject(new Error('offline')) });
});
