import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const HOUR = 60 * 60 * 1000;
const requests = [];
let idleSeconds = 0;
require('electron');
require.cache[require.resolve('electron')].exports = {
  ipcMain: { on() {}, handle() {}, removeHandler() {} },
  powerMonitor: { getSystemIdleTime: () => idleSeconds },
  net: {
    fetch: (url) => {
      requests.push(url);
      return new Promise(() => {});
    },
  },
};
const { AdBlocker } = require('../../../dist/main/privacy/adblock.js');
const { fetchEngine } = require('../../../dist/main/privacy/adblock-engine.js');

test('a browser that stays open refreshes its filter lists once a day, while the user is away', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-refresh-'));
  const cache = path.join(dir, 'filters.bin');
  await fetchEngine(cache, async (url) =>
    url.endsWith('/metadata.json')
      ? Response.json({ revisions: ['latest'] })
      : new Response(url.includes('resources-json') ? '{"scriptlets":[],"redirects":[]}' : '||ads.example^'),
  );
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const blocker = new AdBlocker([], cache);
  try {
    blocker.setEnabled(true);
    await blocker.whenReady();
    t.mock.timers.tick(23 * HOUR);
    assert.deepEqual(requests, []);
    t.mock.timers.tick(HOUR);
    assert.deepEqual(requests, [], 'not while the user is active');
    idleSeconds = 60;
    t.mock.timers.tick(30_000);
    assert.ok(requests.length > 0);
  } finally {
    blocker.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
