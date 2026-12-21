import assert from 'node:assert/strict';
import { test } from 'node:test';
import panel from '../../../dist/main/window/bookmarks-panel.js';

function library(title) {
  return {
    bookmarks: {
      revision: 1,
      folders: () => [],
      bookmarks: () => [
        { id: '1', title, url: 'https://docs.example.com/one', folderId: null },
        { id: '2', title, url: 'https://www.example.com/two', folderId: null },
      ],
    },
    history: {
      siteIcons(domains) {
        assert.deepEqual(domains, ['example.com']);
        return { 'example.com': title + '-icon' };
      },
    },
  };
}

test('the panel reuses a view only for the same store and revision', () => {
  const bookmarks = new panel.BookmarksPanel();
  const work = library('Work');
  const home = library('Home');
  const first = bookmarks.view(work);
  assert.equal(bookmarks.view(work), first);
  const second = bookmarks.view(home);
  assert.deepEqual(
    second.bookmarks.map(({ title, icon }) => [title, icon]),
    [
      ['Home', 'Home-icon'],
      ['Home', 'Home-icon'],
    ],
  );
  home.bookmarks.revision++;
  home.bookmarks.bookmarks = () => [];
  home.history.siteIcons = () => ({});
  assert.deepEqual(bookmarks.view(home).bookmarks, []);
});
