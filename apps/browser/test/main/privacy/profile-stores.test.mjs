import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import profileStores from '../../../dist/main/privacy/profile-stores.js';
import passwords from '../../../dist/main/privacy/passwords.js';
import autofill from '../../../dist/main/privacy/autofill.js';
import permissions from '../../../dist/main/privacy/permissions.js';
import history from '../../../dist/main/library/history.js';
import bookmarks from '../../../dist/main/library/bookmarks.js';
import readingList from '../../../dist/main/library/reading-list.js';

const { ProfileStores, partitionDataProfile } = profileStores;
const cipher = { available: () => true, encrypt: (text) => `x${text}`, decrypt: (secret) => secret.slice(1) };
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const ORIGIN = 'https://login.example';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-profile-stores-'));
  const shared = {
    passwords: new passwords.PasswordStore(root, cipher),
    autofill: new autofill.AutofillStore(root, cipher),
    permissions: new permissions.PermissionStore(root),
    history: new history.HistoryStore(root),
    bookmarks: new bookmarks.BookmarkStore(root),
    readingList: new readingList.ReadingListStore(root),
  };
  const stores = new ProfileStores(root, cipher, shared, () => 0);
  // Windows cannot remove a folder that holds an open history database.
  t.after(() => {
    stores.saveAll();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, shared, stores };
}

test('only space partitions with a profile id resolve to a data profile', () => {
  assert.equal(partitionDataProfile(`persist:space-${A}`), A);
  assert.equal(partitionDataProfile('persist:daily'), null);
  assert.equal(partitionDataProfile('persist:space-../../etc'), null);
  assert.equal(partitionDataProfile(`persist:space-${A}x`), null);
});

test('a password saved in one profile is not offered in another, and forgetting a profile deletes its data', (t) => {
  const { root, shared, stores } = fixture(t);
  assert.equal(stores.get(null), shared);
  assert.equal(stores.get('../outside'), null);
  const first = stores.get(A);
  assert.equal(stores.get(A), first);
  first.passwords.save(ORIGIN, { username: 'ada', password: 'secret' });
  first.permissions.set(ORIGIN, ['camera'], 'allow');
  assert.equal(stores.get(A).passwords.choices(ORIGIN).length, 1);
  assert.equal(stores.get(B).passwords.choices(ORIGIN).length, 0);
  assert.equal(shared.passwords.choices(ORIGIN).length, 0);
  assert.equal(stores.get(B).permissions.decide(ORIGIN, ['camera']), 'ask');

  stores.saveAll();
  const directory = path.join(root, 'space-data', A);
  assert.equal(fs.existsSync(path.join(directory, 'passwords.json')), true);
  stores.forget(A);
  assert.equal(fs.existsSync(directory), false);
  assert.equal(stores.get(A).passwords.choices(ORIGIN).length, 0);
});

test('history, bookmarks and the reading list of a profile stay apart from the shared pool', (t) => {
  const { root, shared, stores } = fixture(t);
  const first = stores.get(A);
  assert.ok(first.history.visit('https://a.example/', 'A'));
  first.bookmarks.add('https://a.example/', 'A');
  assert.equal(first.readingList.add('https://a.example/', 'A'), true);
  assert.equal(first.history.count(''), 1);
  assert.equal(shared.history.count(''), 0);
  assert.equal(stores.get(B).history.count(''), 0);
  assert.equal(shared.bookmarks.has('https://a.example/'), false);
  assert.equal(stores.get(B).bookmarks.has('https://a.example/'), false);
  assert.equal(shared.readingList.list('', 'all').length, 0);

  stores.saveAll();
  const directory = path.join(root, 'space-data', A);
  assert.equal(fs.existsSync(path.join(directory, 'history.db')), true);
  assert.equal(fs.existsSync(path.join(directory, 'bookmarks.json')), true);
  stores.forget(A);
  assert.equal(fs.existsSync(directory), false);
  assert.equal(stores.get(A).history.count(''), 0);
});
