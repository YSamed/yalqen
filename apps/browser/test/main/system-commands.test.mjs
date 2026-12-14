import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import commands from '../../dist/main/system-commands.js';

const { findOnPath, startFirstWindowsApp, toWindowsPath } = commands;

test('toWindowsPath turns a Git Bash drive path into a Windows one', () => {
  assert.equal(toWindowsPath('/c/tools/tool'), String.raw`C:\tools\tool`);
  assert.equal(toWindowsPath('/d/a//b/'), String.raw`D:\a\b`);
  assert.equal(toWindowsPath('/c'), 'C:\\');
  assert.equal(toWindowsPath('/c/'), 'C:\\');
});

test('toWindowsPath leaves other paths alone but for their separators', () => {
  assert.equal(toWindowsPath(String.raw`C:\x\y`), String.raw`C:\x\y`);
  assert.equal(toWindowsPath('C:/x/y'), String.raw`C:\x\y`);
  assert.equal(toWindowsPath('/home/user/x'), String.raw`\home\user\x`);
  assert.equal(toWindowsPath('/cc/x'), String.raw`\cc\x`);
  assert.equal(toWindowsPath('relative/p'), String.raw`relative\p`);
});

function withPath(t, entries) {
  const saved = process.env.PATH;
  process.env.PATH = entries.join(path.delimiter);
  t.after(() => {
    process.env.PATH = saved;
  });
}

function tempDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-path-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function executable(directory, name, mode = 0o755) {
  const file = path.join(directory, name);
  fs.writeFileSync(file, '#!/bin/sh\n');
  fs.chmodSync(file, mode);
  return file;
}

test('findOnPath returns the first executable in PATH order', { skip: process.platform === 'win32' }, (t) => {
  const first = tempDirectory(t);
  const second = tempDirectory(t);
  const expected = executable(first, 'tool');
  executable(second, 'tool');
  withPath(t, ['', path.join(first, 'missing'), first, second]);

  assert.deepEqual(findOnPath('tool'), [expected]);
});

test('findOnPath lists every match with all, once each', { skip: process.platform === 'win32' }, (t) => {
  const first = tempDirectory(t);
  const second = tempDirectory(t);
  const a = executable(first, 'tool');
  const b = executable(second, 'tool');
  withPath(t, [first, second, first]);

  assert.deepEqual(findOnPath('tool', { all: true }), [a, b]);
});

test('findOnPath skips files that are not executable and directories', { skip: process.platform === 'win32' }, (t) => {
  const plain = tempDirectory(t);
  const folder = tempDirectory(t);
  executable(plain, 'tool', 0o644);
  fs.mkdirSync(path.join(folder, 'tool'));
  withPath(t, [plain, folder]);

  assert.deepEqual(findOnPath('tool'), []);
  assert.deepEqual(findOnPath('tool', { all: true }), []);
});

function captureExecFile(t, result = null) {
  const calls = [];
  const original = childProcess.execFile;
  childProcess.execFile = (file, args, options, callback) => {
    calls.push({ file, args, options });
    callback(result);
  };
  t.after(() => {
    childProcess.execFile = original;
  });
  return calls;
}

function decodedScript(call) {
  const encoded = call.args[call.args.indexOf('-EncodedCommand') + 1];
  return Buffer.from(encoded, 'base64').toString('utf16le');
}

test('startFirstWindowsApp tries each app in order in one hidden PowerShell', async (t) => {
  const calls = captureExecFile(t);

  await startFirstWindowsApp(['zed', 'notepad'], String.raw`C:\My Notes\a.txt`);

  assert.equal(calls.length, 1);
  assert.match(calls[0].file, /WindowsPowerShell\\v1\.0\\powershell\.exe$/);
  assert.deepEqual(calls[0].args.slice(0, 4), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass']);
  assert.equal(calls[0].options.windowsHide, true);
  const script = decodedScript(calls[0]);
  assert.match(script, /foreach \(\$app in @\('zed', 'notepad'\)\)/);
  // The path is wrapped in double quotes so Start-Process passes it as one argument.
  assert.match(script, /-ArgumentList '"C:\\My Notes\\a\.txt"' -ErrorAction Stop; exit 0/);
  assert.match(script, /exit 1$/);
});

test('startFirstWindowsApp doubles every quote PowerShell would end a string at', async (t) => {
  const calls = captureExecFile(t);

  await startFirstWindowsApp(["o'neil"], 'C:\\a\u2019b.txt');

  const script = decodedScript(calls[0]);
  assert.match(script, /@\('o''neil'\)/);
  assert.match(script, /'"C:\\a\u2019\u2019b\.txt"'/);
});

test('startFirstWindowsApp rejects when no app could be started', async (t) => {
  const failure = Object.assign(new Error('Command failed'), { code: 1 });
  captureExecFile(t, failure);

  await assert.rejects(startFirstWindowsApp(['zed'], 'C:\\a.txt'), failure);
});

test('findOnPath tries each PATHEXT extension on Windows', { skip: process.platform !== 'win32' }, (t) => {
  const directory = tempDirectory(t);
  const savedPathext = process.env.PATHEXT;
  process.env.PATHEXT = '.COM;.EXE;.CMD';
  t.after(() => {
    process.env.PATHEXT = savedPathext;
  });
  fs.writeFileSync(path.join(directory, 'tool.cmd'), '');
  fs.writeFileSync(path.join(directory, 'tool.txt'), '');
  withPath(t, [directory]);

  assert.deepEqual(
    findOnPath('tool', { all: true }).map((file) => file.toLowerCase()),
    [path.join(directory, 'tool.cmd').toLowerCase()],
  );
  assert.equal(findOnPath('tool.cmd')[0]?.toLowerCase(), path.join(directory, 'tool.cmd').toLowerCase());
});
