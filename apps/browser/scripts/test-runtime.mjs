import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const executable = require('electron');
const directory = fileURLToPath(new URL('../test/runtime/', import.meta.url));

function findTests(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory() && entry.name !== 'fixtures') return findTests(file);
    return entry.isFile() && entry.name.endsWith('.mjs') ? [path.relative(directory, file)] : [];
  });
}

const tests = findTests(directory).sort();
if (!tests.length) throw new Error('No Electron runtime tests found');
const jobs = Math.max(1, Number(process.env.RUNTIME_TEST_JOBS) || Math.min(4, availableParallelism()));

// Chromium writes parts of a profile again while it quits, after the test itself removed the folder.
function removeTemp(folder) {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    console.warn(`Could not remove ${folder}:`, error.message);
  }
}

function run(test) {
  return new Promise((resolve) => {
    const started = Date.now();
    const temp = mkdtempSync(path.join(tmpdir(), 'yalqen-runtime-'));
    const child = spawn(executable, [path.join(directory, test)], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, TMPDIR: temp, TEMP: temp, TMP: temp },
    });
    const output = [];
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => output.push(chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), 45_000);
    child.once('error', (error) => output.push(Buffer.from(`${error.stack}\n`)));
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (code !== 0) output.push(Buffer.from(`${test} exited with ${signal ?? `code ${code}`}\n`));
      // Buffered so parallel files do not interleave their logs.
      process.stdout.write(Buffer.concat(output));
      removeTemp(temp);
      resolve({ ok: code === 0, seconds: (Date.now() - started) / 1000 });
    });
  });
}

const results = new Map();
const queue = [...tests];
const failedFirst = () => [...results.values()].filter((result) => !result.ok).length;
async function worker() {
  // A broken build fails every file; stop early so it does not burn macOS CI minutes.
  while (queue.length && failedFirst() < 6) {
    const test = queue.shift();
    results.set(test, await run(test));
  }
}
await Promise.all(Array.from({ length: jobs }, worker));

const summary = [];
for (const test of tests) {
  const first = results.get(test);
  if (!first) {
    summary.push({ test, seconds: 0, status: 'SKIP ' });
    continue;
  }
  if (first.ok) {
    summary.push({ test, seconds: first.seconds, status: 'ok   ' });
    continue;
  }
  // Retried alone: a file that only fails next to others is a contention flake, not a bug.
  console.warn(`RETRY: ${test} failed in parallel; running it again alone`);
  const second = await run(test);
  summary.push({ test, seconds: first.seconds + second.seconds, status: second.ok ? 'RETRY' : 'FAIL ' });
}

for (const { test, seconds, status } of summary.toSorted((a, b) => b.seconds - a.seconds)) {
  console.log(`${status} ${seconds.toFixed(1).padStart(5)}s  ${test}`);
}
const failures = summary.filter(({ status }) => status === 'FAIL ').map(({ test }) => test);
if (summary.some(({ status }) => status === 'SKIP ')) {
  console.error('Stopped after 6 failed files; the SKIP files did not run.');
  process.exitCode = 1;
}
if (failures.length) {
  console.error(`${failures.length} runtime test file(s) failed: ${failures.join(', ')}`);
  process.exitCode = 1;
}
