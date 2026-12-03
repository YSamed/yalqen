import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { interfaceResponse } from '../../../dist/main/pages/interface-pages.js';

test('interface files come only from the renderer folder', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-interface-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const renderer = path.join(root, 'renderer');
  fs.mkdirSync(path.join(renderer, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(renderer, 'index.html'), 'page');
  fs.writeFileSync(path.join(renderer, 'assets/app-D_1.js'), 'script');
  fs.writeFileSync(path.join(renderer, 'notes.txt'), 'text');
  fs.writeFileSync(path.join(root, 'secret.js'), 'secret');
  const load = (address) => interfaceResponse(address, renderer);

  const page = await load('yalqen://interface/index.html?lang=tr');
  assert.equal(await page.text(), 'page');
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  const script = await load('yalqen://interface/assets/app-D_1.js');
  assert.equal(await script.text(), 'script');
  assert.equal(script.headers.get('content-type'), 'text/javascript; charset=utf-8');

  for (const address of [
    'yalqen://interface/',
    'yalqen://interface/notes.txt',
    'yalqen://interface/missing.js',
    'yalqen://interface/../secret.js',
    'yalqen://interface/..%2Fsecret.js',
    'yalqen://interface/..\\secret.js',
    'yalqen://interface/assets/..%2F..%2Fsecret.js',
    'yalqen://interface//secret.js',
    'yalqen://settings/index.html',
  ])
    assert.equal((await load(address)).status, 404, address);
});
