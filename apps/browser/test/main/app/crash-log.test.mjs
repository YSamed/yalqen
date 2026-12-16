import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import crashLog from '../../../dist/main/app/crash-log.js';
import interfacePages from '../../../dist/main/pages/interface-pages.js';

const { appendLine, processLabel, pruneDumps, safeStack } = crashLog;

test('a crash is named without the site that was open', () => {
  assert.equal(processLabel('https://bank.example/account?id=42'), 'web page');
  assert.equal(processLabel('chrome-extension://abcdef/popup.html'), 'extension');
  assert.equal(processLabel(new URL('index.html?lang=tr', interfacePages.INTERFACE_URL).href), 'interface index.html');
  assert.equal(processLabel('file:///Users/someone/tax.pdf'), 'file');
  assert.equal(processLabel(''), 'empty page');
});

test('an error keeps its type and code locations but not its message', () => {
  const error = new TypeError('cannot open https://bank.example/42\n    with token secret');
  error.stack = `TypeError: ${error.message}\n    at open (/Users/someone/app/main.js:1:2)`;
  assert.equal(safeStack(error, '/Users/someone'), 'TypeError | at open (~/app/main.js:1:2)');
  assert.equal(safeStack('https://bank.example/42'), 'string');
});

test('the log and the dumps stay small', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-crash-log-'));
  try {
    const log = path.join(dir, 'crash-log.txt');
    for (let i = 0; i < 205; i++) appendLine(log, `line ${i}`);
    const lines = fs.readFileSync(log, 'utf8').trimEnd().split('\n');
    assert.deepEqual([lines.length, lines[0], lines.at(-1)], [200, 'line 5', 'line 204']);

    const dumps = path.join(dir, 'Crashpad/completed');
    fs.mkdirSync(dumps, { recursive: true });
    for (let i = 0; i < 7; i++) {
      for (const type of ['dmp', 'meta']) fs.writeFileSync(path.join(dumps, `${i}.${type}`), '');
      fs.utimesSync(path.join(dumps, `${i}.dmp`), i + 1, i + 1);
    }
    pruneDumps(path.join(dir, 'Crashpad'), 2);
    assert.deepEqual(fs.readdirSync(dumps).sort(), ['5.dmp', '5.meta', '6.dmp', '6.meta']);
    pruneDumps(path.join(dir, 'missing'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
