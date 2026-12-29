import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import job from '../../../dist/main/app/worker-job.js';
import { codeLiteral } from '../../helpers/code-literal.mjs';
import { tempFolder } from '../../helpers/temp-folder.mjs';

const folder = tempFolder('worker-job');
const helper = fileURLToPath(new URL('../../../dist/main/app/worker-job.js', import.meta.url));

function workerFile(name, body) {
  const file = path.join(folder, `${name}.cjs`);
  fs.writeFileSync(file, `const { answerFromWorker } = require(${codeLiteral(helper)});\n${body}`);
  return file;
}

test('a worker does the job and sends back its result or its error message', async () => {
  const here = () => assert.fail('the job ran on the main thread');
  const half = workerFile(
    'half',
    'answerFromWorker(async (value) => { if (value % 2) throw new Error(`${value} is odd`); return value / 2; });',
  );
  assert.equal(await job.runInWorker(half, 42, here), 21);
  await assert.rejects(job.runInWorker(half, 7, here), { message: '7 is odd' });
});

test('the job runs here when the worker cannot start, breaks or ends without an answer', async () => {
  const files = [
    path.join(folder, 'missing.cjs'),
    workerFile('broken', 'throw new Error("broken");'),
    workerFile('silent', 'process.exit(0);'),
  ];
  for (const file of files) assert.equal(await job.runInWorker(file, 1, () => 'here'), 'here', path.basename(file));
  const echo = workerFile('echo', 'answerFromWorker((value) => value);');
  const cannotBeSent = () => {};
  assert.equal(await job.runInWorker(echo, cannotBeSent, () => 'here'), 'here');
  await assert.rejects(
    job.runInWorker(files[0], 1, () => {
      throw new Error('failed here too');
    }),
    /failed here too/,
  );
});
