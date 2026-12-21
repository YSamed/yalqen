import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sync from '../../../dist/main/app/browser-sync.js';
import spaces from '../../../dist/shared/workspaces.js';

function fixture(t) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-sync-window-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const windows = [{ isPrivate: true }, { isDeveloper: true }, { webApp: {} }].map((flags) => ({
    webApp: null,
    ...flags,
  }));
  const { phoneLink, folderSync } = sync.createBrowserSync({
    userData,
    windows,
    focusedFirst: () => [...windows].reverse(),
    settings: { get: () => ({ version: 1, syncFolder: null, theme: 'dark' }) },
    workspaces: { syncedSpaces: () => [] },
  });
  return { windows, phoneLink, folderSync };
}

function regular(title) {
  const url = 'https://' + title + '.example/';
  return {
    webApp: null,
    tabs: {
      toSavedWindow: () => ({
        activeTabId: 'web',
        tabs: [
          { id: 'web', url, title, pinnedUrl: url },
          { id: 'local', url: 'file:///local', title: 'local' },
        ],
      }),
    },
  };
}

test('private, developer and web app windows never supply shared tabs or pins', (t) => {
  const { phoneLink, folderSync } = fixture(t);
  assert.deepEqual(phoneLink.options.tabs(), []);
  assert.equal(folderSync.options.collect(), null);
});

test('phone tabs follow focus while folder pins use the first regular window', (t) => {
  const { windows, phoneLink, folderSync } = fixture(t);
  windows.push(regular('first'), regular('last'));
  assert.deepEqual(phoneLink.options.tabs(), [
    { title: 'first', url: 'https://first.example/' },
    { title: 'last', url: 'https://last.example/', active: true },
  ]);
  const state = folderSync.options.collect();
  assert.deepEqual(
    state.pins[spaces.DEFAULT_SPACE_ID].tabs.map((tab) => tab.title),
    ['first'],
  );
  assert.deepEqual(state.settings, { theme: 'dark' });
});
