import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { ElectronBlocker } from '@ghostery/adblocker-electron';
import adblock from '../../../dist/main/privacy/adblock.js';
import adblockEngine from '../../../dist/main/privacy/adblock-engine.js';

const { loadEngine } = adblock;
const { pageScriptlets } = adblockEngine;

test('disabled startup leaves the ad blocking engine unloaded until it is requested', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-'));
  const cache = path.join(dir, 'filters.bin');
  try {
    fs.writeFileSync(cache, ElectronBlocker.empty().serialize());
    const result = spawnSync(
      process.execPath,
      [
        '-e',
        `const assert = require('node:assert/strict');
        const path = require('node:path');
        const adblock = require(process.argv[1]);
        const ghostery = path.join('node_modules', '@ghostery');
        const loadedEngines = () => Object.keys(require.cache).filter((file) => file.includes(ghostery));
        const blocker = new adblock.AdBlocker([], process.argv[2]);
        blocker.setEnabled(false);
        assert.deepEqual(loadedEngines(), []);
        blocker.setEnabled(true);
        assert.ok(loadedEngines().length > 0, 'enabled loading starts before the first await');
        blocker.whenReady().then(() => {
          blocker.destroy();
          assert.ok(loadedEngines().length > 0);
        });`,
        fileURLToPath(new URL('../../../dist/main/privacy/adblock.js', import.meta.url)),
        cache,
      ],
      { encoding: 'utf8', timeout: 10_000 },
    );
    assert.equal(result.status, 0, result.stderr || String(result.error));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an old filter cache is usable immediately without downloading lists', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-'));
  const cache = path.join(dir, 'filters.bin');
  let fetches = 0;
  try {
    fs.writeFileSync(cache, ElectronBlocker.empty().serialize());
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    fs.utimesSync(cache, old, old);

    const result = await adblockEngine.loadEngine(cache, async () => {
      fetches++;
      throw new Error('network should not be used');
    });
    assert.equal(result.stale, true);
    assert.equal(typeof result.blocker.isBlockingEnabled, 'function');
    assert.equal(fetches, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a fresh filter cache built from other lists is refreshed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-'));
  const cache = path.join(dir, 'filters.bin');
  try {
    fs.writeFileSync(cache, ElectronBlocker.empty().serialize());
    fs.writeFileSync(`${cache}.lists`, 'https://example.com/old-list.txt');

    const result = await loadEngine(cache);
    assert.equal(result.stale, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scriptlets sharing global helpers can be injected one after another', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-'));
  const cache = path.join(dir, 'filters.bin');
  try {
    const wrapToString = `function wrapToString() {
      if (wrapToString.native === undefined) {
        wrapToString.native = Function.prototype.toString;
        Function.prototype.toString = new Proxy(Function.prototype.toString, {
          apply(target, self) { return wrapToString.native.call(self); },
        });
      }
    }`;
    const engine = ElectronBlocker.parse('example.com##+js(first)\nexample.com##+js(second)', {
      loadCosmeticFilters: true,
    });
    engine.updateResources(
      JSON.stringify({
        scriptlets: ['first', 'second']
          .map((name) => ({
            name: `${name}.js`,
            aliases: [],
            body: `function ${name}() { wrapToString(); }`,
            dependencies: ['wrap-to-string.fn'],
          }))
          .concat({ name: 'wrap-to-string.fn', aliases: [], body: wrapToString, dependencies: [] }),
      }),
      'test',
    );
    fs.writeFileSync(cache, engine.serialize());

    const { blocker } = await loadEngine(cache);
    const { scripts } = blocker.getCosmeticsFilters({
      url: 'https://example.com/',
      hostname: 'example.com',
      domain: 'example.com',
      getBaseRules: false,
      getInjectionRules: true,
      getExtendedRules: false,
      getRulesFromHostname: true,
    });
    assert.deepEqual(scripts, [], 'the late Ghostery path no longer injects scriptlets');

    const code = pageScriptlets(blocker, 'https://example.com/watch');
    assert.match(code, /function first/);
    assert.match(code, /function second/);
    assert.equal(pageScriptlets(blocker, 'https://other.example/'), '');

    const page = vm.createContext({});
    vm.runInContext(code, page);
    assert.equal(vm.runInContext('String(() => 1)', page), '() => 1');
    assert.equal(vm.runInContext('typeof wrapToString', page), 'undefined', 'helpers stay out of the page');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scriptlets that rewrite YouTube player requests stay out of YouTube only', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-'));
  const cache = path.join(dir, 'filters.bin');
  try {
    const rules = ['kept', 'xhr-edit', 'fetch-edit', 'inbound-edit', 'node-text, serverContract'];
    const engine = ElectronBlocker.parse(
      ['youtube.com', 'example.com'].flatMap((site) => rules.map((rule) => `${site}##+js(${rule})`)).join('\n'),
      { loadCosmeticFilters: true },
    );
    const scriptlet = (name, body) => ({ name: `${name}.js`, aliases: [], body, dependencies: [] });
    engine.updateResources(
      JSON.stringify({
        scriptlets: [
          scriptlet('kept', 'function kept() {}'),
          scriptlet('xhr-edit', 'function trustedJsonEditXhrRequest() {}'),
          scriptlet('fetch-edit', 'function jsonEditFetchRequest() {}'),
          scriptlet('inbound-edit', 'function trustedEditInboundObject() {}'),
          scriptlet('node-text', 'function nodeText() {}'),
        ],
      }),
      'test',
    );
    fs.writeFileSync(cache, engine.serialize());
    const { blocker } = await loadEngine(cache);
    const youtube = pageScriptlets(blocker, 'https://www.youtube.com/watch?v=1');
    assert.match(youtube, /function kept/);
    assert.doesNotMatch(youtube, /JsonEdit|jsonEdit|EditInbound|serverContract/);
    const other = pageScriptlets(blocker, 'https://example.com/');
    assert.match(other, /trustedJsonEditXhrRequest/);
    assert.match(other, /jsonEditFetchRequest/);
    assert.match(other, /trustedEditInboundObject/);
    assert.match(other, /serverContract/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the local document redirect wins over the threat and extension gates', () => {
  const session = {
    webRequest: {
      onBeforeRequest(listener) {
        this.listener = listener;
      },
      onBeforeSendHeaders() {},
      onHeadersReceived() {},
    },
  };
  const cache = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-adblock-')), 'filters.bin');
  const blocker = new adblock.AdBlocker(
    [session],
    cache,
    () => false,
    () => true,
    () => ({ cancel: true }),
    (_session, details) =>
      details.url.startsWith('file:') ? { redirectURL: 'yalqen-local://localdoc/token/index.html' } : null,
  );
  try {
    blocker.setEnabled(false);
    const answer = (details) => {
      let value;
      session.webRequest.listener(details, (result) => (value = result));
      return value;
    };
    assert.deepEqual(answer({ url: 'file:///page/index.html', resourceType: 'mainFrame' }), {
      redirectURL: 'yalqen-local://localdoc/token/index.html',
    });
    assert.deepEqual(answer({ url: 'https://example.com/', resourceType: 'mainFrame' }), { cancel: true });
  } finally {
    blocker.destroy();
    fs.rmSync(path.dirname(cache), { recursive: true, force: true });
  }
});
