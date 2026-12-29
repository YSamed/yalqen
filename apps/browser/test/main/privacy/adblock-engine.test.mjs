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
    if (String(url).endsWith('/metadata.json')) return Response.json({ revisions: ['old', 'latest'] });
    return new Response(String(url).includes('/ublock-resources-json/') ? RESOURCES : list);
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
  const originalParse = FiltersEngine.parse;
  const { urls, fetchStub } = listServer('||ads.example^');
  try {
    FiltersEngine.parse = () => {
      throw new Error('filter lists were parsed on the main thread');
    };

    const blocker = await engine.fetchEngine(cache, fetchStub);
    FiltersEngine.parse = originalParse;

    assert.ok(
      urls.some((url) => url.endsWith('/ublock-resources-json/latest/list.txt')),
      'scriptlet resources are fetched with the lists',
    );
    assert.ok(urls.some((url) => url.endsWith('/easylist/latest/list.txt')));
    const blocked = blocker.match(Request.fromRawDetails({ url: 'https://ads.example/x.js', type: 'script' }));
    assert.equal(blocked.match, true);
    assert.deepEqual(
      new Uint8Array(fs.readFileSync(cache)),
      new Uint8Array(ElectronBlocker.deserialize(fs.readFileSync(cache)).serialize()),
    );
    const reloaded = await engine.loadEngine(cache, fetchStub);
    assert.equal(reloaded.stale, false);
    const again = reloaded.blocker.match(Request.fromRawDetails({ url: 'https://ads.example/x.js', type: 'script' }));
    assert.equal(again.match, true);
  } finally {
    FiltersEngine.parse = originalParse;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a rule whose options Ghostery misreads does not block unrelated addresses', () => {
  const rule = String.raw`/^https:\/\/[0-9a-z]{6,12}\.(?:com|de|in)(?:\/[a-z]{2,10}){1,3}(?:\?id=\d+)?$/$script,xhr,3p,match-case,from=~edu|~gov,to=com|de|in,ipaddress=/^64\.120\.116\.15[34]$/`;
  const request = Request.fromRawDetails({
    url: 'https://static.example/react-8fde0d8abb63d2b8.js',
    type: 'script',
    sourceUrl: 'https://site.example/',
  });
  assert.equal(ElectronBlocker.parse(rule).match(request).match, true, 'Ghostery still misreads the rule');
  const bytes = filters.parseFilterLists({ lists: `${rule}\n||ads.example^`, resources: RESOURCES });
  const blocker = ElectronBlocker.deserialize(bytes);
  assert.equal(blocker.match(request).match, false);
  const ad = Request.fromRawDetails({ url: 'https://ads.example/x.js', type: 'script' });
  assert.equal(blocker.match(ad).match, true, 'the next rule is kept');
});

test('an error page is not cached as a filter list', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-engine-'));
  const cache = path.join(dir, 'filters.bin');
  const { fetchStub } = listServer('||ads.example^');
  const missing = async (url) =>
    String(url).includes('/easylist/latest/') ? new Response('Not found', { status: 404 }) : fetchStub(url);
  try {
    await assert.rejects(engine.fetchEngine(cache, missing), /easylist.*404/);
    assert.equal(fs.existsSync(cache), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed list download leaves the previous cache in place', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-engine-'));
  const cache = path.join(dir, 'filters.bin');
  const offline = async () => {
    throw new Error('offline');
  };
  try {
    const previous = ElectronBlocker.empty().serialize();
    fs.writeFileSync(cache, previous);
    await assert.rejects(engine.fetchEngine(cache, offline));
    assert.deepEqual(new Uint8Array(fs.readFileSync(cache)), new Uint8Array(previous));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
