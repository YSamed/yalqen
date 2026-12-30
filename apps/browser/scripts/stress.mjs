import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const executable = createRequire(import.meta.url)('electron');
const [jobs, seconds, ...files] = process.argv.slice(2);
const run = (file, args) =>
  new Promise((resolve) => {
    const temp = mkdtempSync(path.join(tmpdir(), 'stress-'));
    const child = spawn(executable, [...args, path.resolve('test/runtime', file)], {
      env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp },
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      const reason = output.match(/^.*(Timed out|AssertionError|Error:).*$/m)?.[0] ?? '';
      resolve(code === 0 ? '' : `${signal ?? code} ${reason}`.slice(0, 160));
    });
  });
for (const file of files)
  for (const args of [[], ['--allow-pre-commit-input']]) {
    const end = Date.now() + Number(seconds) * 1000;
    const reasons = {};
    let total = 0;
    await Promise.all(
      Array.from({ length: Number(jobs) }, async () => {
        while (Date.now() < end) {
          const reason = await run(file, args);
          total += 1;
          if (reason) reasons[reason] = (reasons[reason] ?? 0) + 1;
        }
      }),
    );
    const failed = Object.values(reasons).reduce((sum, count) => sum + count, 0);
    console.log(`STRESS ${file} ${args[0] ?? 'plain'}: ${failed} of ${total} failed`, JSON.stringify(reasons));
  }
