import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import jsonFile from '../../../dist/main/storage/json-file.js';

const { JsonFile, readSaved, takeDamagedFiles } = jsonFile;

async function withFile(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-json-'));
  try {
    await run(path.join(directory, 'data.json'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

async function waitFor(check, timeoutMs = 2000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out');
    await delay(5);
  }
}

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('a change that may wait does not hold back a save that is due sooner', async () => {
  await withFile(async (file) => {
    const json = new JsonFile(file, 'test', 10_000);
    json.schedule(() => 'visit', 10);
    json.schedule(() => 'title', 5_000);
    await waitFor(() => fs.existsSync(file), 500);
    assert.equal(read(file), 'title');
  });
});

test('a change that is due sooner pulls a waiting save forward', async () => {
  await withFile(async (file) => {
    const json = new JsonFile(file, 'test', 10_000);
    json.schedule(() => 'title', 5_000);
    json.schedule(() => 'visit', 10);
    await waitFor(() => fs.existsSync(file), 500);
    assert.equal(read(file), 'visit');
  });
});

test('changes that never pause are still saved within the maximum wait', async () => {
  await withFile(async (file) => {
    const json = new JsonFile(file, 'test', 60);
    let saves = 0;
    const started = Date.now();
    while (Date.now() - started < 300) {
      json.schedule(() => ++saves, 40);
      await delay(10);
    }
    assert.ok(saves >= 2, `saved ${saves} times`);
    json.flush();
  });
});

const list = (data) => Array.isArray(data);
const damage = { truncated: '[1,2', empty: '', 'of another shape': '{"version":99}' };

for (const [kind, content] of Object.entries(damage)) {
  test(`a file that is ${kind} comes back from the copy of the last good start`, async () => {
    await withFile(async (file) => {
      fs.writeFileSync(file, '[1,2,3]');
      assert.deepEqual(readSaved(file, list), [1, 2, 3]);
      fs.writeFileSync(file, content);
      takeDamagedFiles();
      assert.deepEqual(readSaved(file, list), [1, 2, 3]);
      assert.deepEqual(read(file), [1, 2, 3]);
      assert.equal(fs.readFileSync(`${file}.corrupt`, 'utf8'), content);
      assert.deepEqual(takeDamagedFiles(), { restored: ['data.json'], lost: [] });
    });
  });
}

test('a damaged file without a usable copy is kept beside the new one', async () => {
  await withFile(async (file) => {
    fs.writeFileSync(file, '[1,2');
    fs.writeFileSync(`${file}.bak`, 'also broken');
    takeDamagedFiles();
    assert.equal(readSaved(file, list), null);
    new JsonFile(file, 'test').flush(() => [9]);
    assert.deepEqual(read(file), [9]);
    assert.equal(fs.readFileSync(`${file}.corrupt`, 'utf8'), '[1,2');
    assert.deepEqual(takeDamagedFiles(), { restored: [], lost: ['data.json'] });
  });
});

test('a missing file is a fresh start, not damage', async () => {
  await withFile(async (file) => {
    takeDamagedFiles();
    assert.equal(readSaved(file, list), null);
    assert.deepEqual(takeDamagedFiles(), { restored: [], lost: [] });
  });
});

test('deleted data leaves the copies at once and the next save makes a clean backup', async () => {
  await withFile(async (file) => {
    fs.writeFileSync(file, '["secret"]');
    readSaved(file, list);
    fs.writeFileSync(`${file}.corrupt`, '["secret"');
    const json = new JsonFile(file, 'test');
    json.forgetCopies();
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['data.json']);
    json.schedule(() => [], 0);
    await waitFor(() => fs.existsSync(`${file}.bak`));
    assert.deepEqual(read(`${file}.bak`), []);
  });
});

test('saved files are readable only by the user', { skip: process.platform === 'win32' }, async () => {
  await withFile(async (file) => {
    const json = new JsonFile(file, 'test');
    json.flush(() => 1);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    fs.rmSync(file);
    json.schedule(() => 2, 0);
    await waitFor(() => fs.existsSync(file));
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  });
});
