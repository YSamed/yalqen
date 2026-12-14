import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const metadata = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));
const require = createRequire(new URL('package.json', root));

function manifest(name) {
  let dir = path.dirname(require.resolve(name));
  while (!fs.existsSync(path.join(dir, 'package.json')) || readName(dir) !== name) dir = path.dirname(dir);
  return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
}

function readName(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name;
}

// electron-builder ships only dependencies and their own dependencies, never peer dependencies.
// A peer that a shipped package needs must therefore be one of ours, or the packaged app fails to load it.
// Electron is the runtime itself.
test('every required peer of a shipped dependency is itself a dependency', () => {
  const ours = new Set(Object.keys(metadata.dependencies));
  const missing = [];
  for (const name of ours) {
    const { peerDependencies = {}, peerDependenciesMeta = {} } = manifest(name);
    for (const peer of Object.keys(peerDependencies)) {
      if (peerDependenciesMeta[peer]?.optional || ours.has(peer) || peer === 'electron') continue;
      // A package may bundle its peers; it then imports nothing from them at run time.
      if (BUNDLED_PEERS.has(`${name} > ${peer}`)) continue;
      missing.push(`${name} > ${peer}`);
    }
  }
  assert.deepEqual(missing, []);
});

// The Claude Agent SDK bundles these into sdk.mjs; importing it from the packaged app loads none of them.
const BUNDLED_PEERS = new Set([
  '@anthropic-ai/claude-agent-sdk > @anthropic-ai/sdk',
  '@anthropic-ai/claude-agent-sdk > @modelcontextprotocol/sdk',
  '@anthropic-ai/claude-agent-sdk > zod',
]);
