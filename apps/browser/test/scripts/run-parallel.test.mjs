import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempFolder } from '../helpers/temp-folder.mjs';

const runner = fileURLToPath(new URL('../../scripts/run-parallel.mjs', import.meta.url));

test('every script runs to the end, and one failure fails the whole run', () => {
  const cwd = tempFolder('run-parallel');
  const print = (text, code) => `node -e "console.log('${text}'); process.exit(${code})"`;
  const scripts = { first: print('one', 0), broken: print('two', 3), last: print('three', 0) };
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ scripts }));
  const run = (...names) => spawnSync(process.execPath, [runner, ...names], { cwd, encoding: 'utf8' });

  const failed = run('first', 'broken', 'last');
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /> broken failed\ntwo/);
  assert.match(failed.stdout, /> first\none/);
  assert.match(failed.stdout, /> last\nthree/);
  assert.equal(run('first', 'last').status, 0);
});
