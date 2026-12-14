import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ElectronBlocker, Request } from '@ghostery/adblocker-electron';
import engine from '../../../dist/main/privacy/adblock-engine.js';
import filters from '../../../dist/main/privacy/adblock-filters.js';

// The app loads the CommonJS build, which is a different module instance from the ESM one.
const { FiltersEngine } = createRequire(import.meta.url)('@ghostery/adblocker');
const RESOURCES = JSON.stringify({ scriptlets: [], redirects: [] });

function listServer(list) {
  const urls = [];
  const fetchStub = async (url) => {
    urls.push(String(url));
    return new Response(String(url).endsWith('.json') ? RESOURCES : list);
  };
  return { urls, fetchStub };
}

test('the parsed filter lists match an engine built in the main process', () => {
  const lists = '||ads.example^\nexample.com##.banner';
  const expected = ElectronBlocker.parse(lists);
  expected.updateResources(RESOURCES, `${RESOURCES.length}`);
  assert.deepEqual(filters.parseFilterLists({ lists, resources: RESOURCES }), expected.serialize());
});

test('fresh filter lists are parsed off the main thread and cached', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-engine-'));
  const cache = path.join(dir, 'nested', 'filters.bin');
  const originalFetch = globalThis.fetch;
  const originalParse = FiltersEngine.parse;
  const { urls, fetchStub } = listServer('||ads.example^');
  try {
    globalThis.fetch = fetchStub;
    FiltersEngine.parse = () => {
      throw new Error('filter lists were parsed on the main thread');
    };

    const blocker = await engine.fetchEngine(cache);
    FiltersEngine.parse = originalParse;

    assert.ok(
      urls.some((url) => url.endsWith('.json')),
      'scriptlet resources are fetched with the lists',
    );
    assert.ok(urls.length > 1);
    const blocked = blocker.match(Request.fromRawDetails({ url: 'https://ads.example/x.js', type: 'script' }));
    assert.equal(blocked.match, true);
    assert.deepEqual(
      new Uint8Array(fs.readFileSync(cache)),
      new Uint8Array(ElectronBlocker.deserialize(fs.readFileSync(cache)).serialize()),
    );
    const reloaded = await engine.loadEngine(cache);
    assert.equal(reloaded.stale, false);
    const again = reloaded.blocker.match(Request.fromRawDetails({ url: 'https://ads.example/x.js', type: 'script' }));
    assert.equal(again.match, true);
  } finally {
    globalThis.fetch = originalFetch;
    FiltersEngine.parse = originalParse;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed list download leaves the previous cache in place', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-engine-'));
  const cache = path.join(dir, 'filters.bin');
  const originalFetch = globalThis.fetch;
  try {
    const previous = ElectronBlocker.empty().serialize();
    fs.writeFileSync(cache, previous);
    globalThis.fetch = async () => {
      throw new Error('offline');
    };
    await assert.rejects(engine.fetchEngine(cache));
    assert.deepEqual(new Uint8Array(fs.readFileSync(cache)), new Uint8Array(previous));
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
