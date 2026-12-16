import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import settings from '../../../dist/main/app/settings.js';
import bookmarks from '../../../dist/main/library/bookmarks.js';
import history from '../../../dist/main/library/history.js';
import workspaces from '../../../dist/main/library/workspaces.js';
import autofill from '../../../dist/main/privacy/autofill.js';
import passwords from '../../../dist/main/privacy/passwords.js';
import persistence from '../../../dist/main/tabs/persistence.js';

const cipher = {
  available: () => true,
  encrypt: (text) => Buffer.from(text).toString('base64'),
  decrypt: (text) => Buffer.from(text, 'base64').toString(),
};
const tab = { id: 'a', url: 'https://kept.example/', title: 'Kept', faviconUrl: null, pinnedUrl: null, history: null };
const address = {
  ...Object.fromEntries(
    [
      'additionalName',
      'familyName',
      'organization',
      'streetAddress',
      'city',
      'region',
      'postalCode',
      'email',
      'tel',
    ].map((key) => [key, '']),
  ),
  kind: 'address',
  label: 'Home',
  givenName: 'Kept',
  country: 'TR',
};

const stores = {
  'history.json': {
    open: (dir) => new history.HistoryStore(dir),
    add: (store) => store.visit('https://kept.example/', 'Kept'),
    count: (store) => store.list().length,
    remove: (store) => store.remove(store.list()[0].id),
  },
  'bookmarks.json': {
    open: (dir) => new bookmarks.BookmarkStore(dir),
    add: (store) => store.importBookmarks([{ title: 'Kept', url: 'https://kept.example/', folder: null }], []),
    count: (store) => store.bookmarks().length,
    remove: (store) => store.remove(store.bookmarks()[0].id),
  },
  'passwords.json': {
    open: (dir) => new passwords.PasswordStore(dir, cipher),
    add: (store) => store.save('https://kept.example', { username: 'kept', password: 'test' }),
    count: (store) => store.view().passwords.length,
    remove: (store) => store.remove(store.view().passwords[0].id),
  },
  'autofill.json': {
    open: (dir) => new autofill.AutofillStore(dir, cipher),
    add: (store) => assert.ok(store.save({ id: null, data: address })),
    count: (store) => store.choices().length,
    remove: (store) => store.remove(store.choices()[0].id),
  },
  'workspaces.json': {
    open: (dir) => new workspaces.WorkspaceStore(dir),
    add: (store) => assert.ok(store.save('Kept', { activeTabId: 'a', tabs: [tab] })),
    count: (store) => store.list().length,
    remove: (store) => store.remove(store.list()[0].id),
  },
  'tabs.json': {
    open: (dir) => new persistence.SessionStore(dir),
    add: (store) => store.saveNow({ version: 2, windows: [{ activeTabId: 'a', tabs: [tab] }] }),
    count: (store) => store.load()?.windows[0].tabs.length ?? 0,
  },
  'settings.json': {
    open: (dir) => new settings.SettingsStore(dir),
    add: (store) => store.update({ httpsOnly: true }),
    count: (store) => Number(store.get().httpsOnly),
  },
};

for (const [name, store] of Object.entries(stores)) {
  test(`${name} survives a damaged file and keeps no deleted data`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-damaged-'));
    try {
      const file = path.join(dir, name);
      const first = store.open(dir);
      store.add(first);
      first.saveNow?.({ version: 2, windows: [{ activeTabId: 'a', tabs: [tab] }] });
      assert.equal(store.count(store.open(dir)), 1);
      fs.truncateSync(file, fs.statSync(file).size - 5);
      const restored = store.open(dir);
      assert.equal(store.count(restored), 1);
      assert.ok(fs.existsSync(`${file}.corrupt`));
      if (!store.remove) return;
      store.remove(restored);
      restored.saveNow?.();
      assert.ok(!fs.existsSync(`${file}.corrupt`));
      assert.equal(fs.readFileSync(`${file}.bak`, 'utf8'), fs.readFileSync(file, 'utf8'));
      assert.equal(store.count(store.open(dir)), 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
