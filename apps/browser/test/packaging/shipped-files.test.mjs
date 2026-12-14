import assert from 'node:assert/strict';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { build } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const builtins = new Set(builtinModules);

// The packages the main process loads, and how it loads them: `require` from compiled CommonJS,
// `import` where it uses a dynamic import().
const ENTRIES = [
  ['electron-updater', 'require'],
  ['@ghostery/adblocker-electron', 'require'],
  ['@ghostery/adblocker-electron-preload', 'require'],
  ['@ghostery/adblocker', 'require'],
  ['tldts', 'require'],
  ['parse5', 'import'],
  ['node-pty', 'import'],
  ['@anthropic-ai/claude-agent-sdk', 'import'],
  ['@agentclientprotocol/sdk', 'import'],
];

function packageDir(from, name) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (dir === path.dirname(dir)) throw new Error(`${name} not found from ${from}`);
  }
}

function pickExport(target, mode) {
  if (typeof target === 'string' || target === null) return target;
  if (Array.isArray(target)) return pickExport(target[0], mode);
  for (const condition of [mode, 'node', 'default']) {
    if (condition in target) return pickExport(target[condition], mode);
  }
  return null;
}

function withExtension(file) {
  for (const candidate of [file, `${file}.js`, `${file}.cjs`, `${file}.json`, path.join(file, 'index.js')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  throw new Error(`cannot resolve ${file}`);
}

function resolveBare(from, specifier, mode) {
  const parts = specifier.split('/');
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  const subpath = `.${specifier.slice(name.length)}`;
  const dir = packageDir(from, name);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (manifest.exports) {
    const exports =
      typeof manifest.exports === 'string' || !Object.keys(manifest.exports).some((key) => key.startsWith('.'))
        ? { '.': manifest.exports }
        : manifest.exports;
    const target = pickExport(exports[subpath], mode);
    if (!target) throw new Error(`${specifier} has no ${mode} export`);
    return path.join(dir, target);
  }
  return withExtension(path.join(dir, subpath === '.' ? manifest.main || 'index.js' : subpath));
}

// Node treats a .js file as ES module when the nearest package.json says "type": "module".
function isModule(file) {
  if (file.endsWith('.mjs')) return true;
  if (!file.endsWith('.js')) return false;
  for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const manifest = path.join(dir, 'package.json');
    if (fs.existsSync(manifest)) return JSON.parse(fs.readFileSync(manifest, 'utf8')).type === 'module';
  }
  return false;
}

const IMPORT =
  /\b(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s+['"]([^'"]+)['"]/g;
const REQUIRE = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

// Every file reachable from the entries through static imports and requires.
function moduleGraph() {
  const seen = new Set();
  const queue = ENTRIES.map(([name, mode]) => resolveBare(root, name, mode));
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (file.endsWith('.json') || file.endsWith('.node')) continue;
    const source = fs.readFileSync(file, 'utf8');
    const edges = [];
    for (const match of source.matchAll(IMPORT)) edges.push([match[1] ?? match[2] ?? match[3], 'import']);
    if (!isModule(file) || file.endsWith('.cjs')) {
      for (const match of source.matchAll(REQUIRE)) edges.push([match[1], 'require']);
    }
    for (const [specifier, mode] of edges) {
      if (specifier.startsWith('node:') || builtins.has(specifier) || specifier === 'electron') continue;
      try {
        queue.push(
          specifier.startsWith('.')
            ? withExtension(path.resolve(path.dirname(file), specifier))
            : resolveBare(path.dirname(file), specifier, mode),
        );
      } catch {
        // Optional or platform-specific requires (guarded by try/catch in the package) are skipped.
      }
    }
  }
  return [...seen];
}

const exclusions = [...build.files, ...build.mac.files, ...build.win.files, ...build.linux.files]
  .filter((pattern) => pattern.startsWith('!'))
  .map((pattern) => pattern.slice(1));

test('no file the main process loads is left out of the packaged app', () => {
  const files = moduleGraph().map((file) => path.relative(root, file).split(path.sep).join('/'));
  assert.ok(files.length > 100, `expected a large module graph, found ${files.length} files`);
  const excluded = files.filter((file) => exclusions.some((pattern) => path.matchesGlob(file, pattern)));
  assert.deepEqual(excluded, []);
});
