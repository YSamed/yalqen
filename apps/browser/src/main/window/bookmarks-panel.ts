import type { BookmarkStore } from '../library/bookmarks.js';
import type { ProfileData } from '../privacy/profile-stores.js';
import { storageDomain } from '../privacy/site-storage.js';
import type { BookmarksPanelView } from '../../shared/bookmarks-panel.js';

export class BookmarksPanel {
  private cache: { store: BookmarkStore; revision: number; view: BookmarksPanelView } | null = null;

  view({ bookmarks, history }: Pick<ProfileData, 'bookmarks' | 'history'>): BookmarksPanelView {
    const cache = this.cache;
    if (cache?.store === bookmarks && cache.revision === bookmarks.revision) return cache.view;
    const list = bookmarks.bookmarks();
    const domainOf = (url: string) => {
      try {
        return storageDomain(new URL(url).hostname);
      } catch {
        return '';
      }
    };
    const icons = history.siteIcons([...new Set(list.map((bookmark) => domainOf(bookmark.url)))]);
    const view: BookmarksPanelView = {
      folders: bookmarks.folders().map(({ id, title, parentId }) => ({ id, title, parentId })),
      bookmarks: list.map(({ id, title, url, folderId }) => ({
        id,
        title,
        url,
        folderId,
        icon: icons[domainOf(url)] ?? null,
      })),
    };
    this.cache = { store: bookmarks, revision: bookmarks.revision, view };
    return view;
  }
}
