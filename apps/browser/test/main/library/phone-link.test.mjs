import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import phoneLink from '../../../dist/main/library/phone-link.js';
import folderSync from '../../../dist/main/library/folder-sync.js';

const { PhoneLink, SETTLE_MS, seal, unseal } = phoneLink;
const { SYNC_DIRECTORY, syncFileText } = folderSync;
const cipher = {
  available: () => true,
  encrypt: (text) => Buffer.from(text).toString('base64'),
  decrypt: (secret) => Buffer.from(secret, 'base64').toString(),
};
const NOW = 1_000_000;
const state = { settings: {}, spaces: [], pins: {} };

function computer(directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-phone-'))) {
  const box = { directory, visits: [], imported: [], files: 0, linkChanges: 0 };
  box.link = new PhoneLink({
    directory,
    cipher,
    name: 'Test Mac',
    now: () => NOW,
    folder: () => box.link.folder,
    visits: (after, until) => box.visits.filter(({ visitedAt }) => visitedAt > after && visitedAt <= until),
    tabs: () => [{ url: 'https://mac.test/', title: 'Mac' }],
    importVisits: (visits) => box.imported.push(...visits),
    onLinkChange: () => box.linkChanges++,
    onFile: () => box.files++,
  });
  return box;
}

function phone(code) {
  const query = new URL(code).searchParams;
  const key = Buffer.from(query.get('k'), 'base64url');
  const url = `http://127.0.0.1:${query.get('p')}/sync`;
  const device = randomUUID();
  let time = 0;
  const post = (body) => fetch(url, { method: 'POST', body });
  const request = (fields = {}) => ({ id: randomUUID(), time: ++time, device, name: 'My iPhone', ...fields });
  const sync = async (fields) => {
    const body = request(fields);
    const response = await post(seal(key, JSON.stringify(body), 'request'));
    if (response.status !== 200) return response.status;
    return JSON.parse(unseal(key, Buffer.from(await response.arrayBuffer()), `response:${body.id}`));
  };
  return { key, device, name: query.get('n'), post, request, sync };
}

test('a phone pairs with the code and exchanges files, visits and tabs', async () => {
  const mac = computer();
  const { code } = await mac.link.pair();
  const iphone = phone(code);
  assert.equal(iphone.name, 'Test Mac');
  mac.visits = [
    { url: 'https://fresh.test/', title: '', visitedAt: NOW },
    { url: 'https://new.test/', title: 'New', visitedAt: 500 },
    { url: 'https://old.test/', title: 'Old', visitedAt: 100 },
  ];
  const put = JSON.parse(syncFileText(iphone.device, 5, state));
  const answer = await iphone.sync({
    put,
    since: 100,
    visits: [
      { url: 'https://phone.test/', title: 'Phone', visitedAt: NOW + 5 },
      { url: 'javascript:alert(1)', title: 'Bad', visitedAt: 1 },
    ],
    tabs: [{ url: 'https://tab.test/', title: 'Tab' }, { url: 'file:///etc/passwd' }],
  });
  assert.deepEqual(
    answer.visits.map((visit) => visit.url),
    ['https://new.test/'],
  );
  assert.equal(answer.until, NOW - SETTLE_MS);
  assert.deepEqual(answer.tabs, [{ url: 'https://mac.test/', title: 'Mac' }]);
  assert.deepEqual(answer.files, [put]);
  assert.deepEqual(mac.imported, [{ url: 'https://phone.test/', title: 'Phone', visitedAt: NOW }]);
  assert.deepEqual(mac.link.phone.tabs, [{ url: 'https://tab.test/', title: 'Tab' }]);
  assert.deepEqual([mac.files, mac.linkChanges], [1, 1]);
  assert.deepEqual(mac.link.view(), { name: 'My iPhone', syncedAt: NOW, code: null });

  mac.link.stop();
  const restarted = computer(mac.directory);
  await restarted.link.start();
  assert.equal(typeof (await iphone.sync()), 'object');
  restarted.link.unlink();
  assert.equal(restarted.link.folder, null);
  assert.equal(fs.existsSync(path.join(mac.directory, 'Phone Sync')), false);
  await assert.rejects(iphone.sync());
  assert.equal(computer(mac.directory).link.view().name, null);
});

test('requests with a wrong key, a repeated time or another device are refused', async () => {
  const mac = computer();
  const iphone = phone((await mac.link.pair()).code);
  const body = JSON.stringify(iphone.request());
  assert.equal((await iphone.post(seal(randomBytes(32), body, 'request'))).status, 403);
  assert.equal((await iphone.post('short')).status, 403);
  assert.equal(mac.link.view().name, null);

  const sealed = seal(iphone.key, body, 'request');
  assert.equal((await iphone.post(sealed)).status, 200);
  assert.equal((await iphone.post(sealed)).status, 403);
  assert.equal(await iphone.sync({ device: randomUUID() }), 403);
  assert.equal((await iphone.post(Buffer.alloc(9 * 1024 * 1024)).catch(() => ({ status: 413 }))).status, 413);
  mac.link.stop();
});

test('a phone can write only its own file', async () => {
  const mac = computer();
  const iphone = phone((await mac.link.pair()).code);
  const answer = await iphone.sync({ put: JSON.parse(syncFileText('../../escape', 5, state)) });
  assert.deepEqual(answer.files, []);
  assert.equal(mac.files, 0);
  assert.equal(fs.existsSync(path.join(mac.link.folder, SYNC_DIRECTORY)), false);
  mac.link.stop();
});

test('a cancelled code stops working', async () => {
  const mac = computer();
  const iphone = phone((await mac.link.pair()).code);
  mac.link.cancel();
  await assert.rejects(iphone.sync());
  assert.equal(mac.link.view().code, null);
});
