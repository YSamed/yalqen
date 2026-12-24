import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

if (process.platform !== 'darwin') process.exit(0);

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Node-API is ABI-stable, so the headers of the Node running this script build a module Electron can load.
const headers = path.join(path.dirname(process.execPath), '../include/node');
if (!fs.existsSync(path.join(headers, 'node_api.h'))) {
  console.warn(`Skipping the native modules: no Node-API headers in ${headers}`);
  process.exit(0);
}

fs.mkdirSync(path.join(project, 'dist/native'), { recursive: true });
const compile = async (name) => {
  const { stderr } = await promisify(execFile)('clang++', [
    ...['-std=c++17', '-fobjc-arc', '-O2', '-bundle', '-undefined', 'dynamic_lookup'],
    ...['-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0'],
    ...['-I', headers, '-framework', 'AppKit', '-framework', 'AuthenticationServices', '-framework', 'Security'],
    ...['-o', path.join(project, `dist/native/${name}.node`), path.join(project, `native/${name}.mm`)],
  ]);
  process.stderr.write(stderr);
};
await Promise.all(['fullscreen-titlebar', 'scroll-gesture', 'system-passkeys'].map(compile));
