export interface PanelBookmark {
  id: string;
  title: string;
  url: string;
  folderId: string | null;
  icon: string | null;
}

interface PanelFolder {
  id: string;
  title: string;
  parentId: string | null;
}

export interface BookmarksPanelView {
  folders: PanelFolder[];
  bookmarks: PanelBookmark[];
}

export function pageKey(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  parsed.hash = '';
  const key = parsed.href;
  return key.endsWith('/') ? key.slice(0, -1) : key;
}

/** The open tab that shows each page: the active one when it does, otherwise the first. */
export function tabsByPage<T extends { id: string; url: string }>(
  tabs: readonly T[],
  activeId: string | null,
): Map<string, T> {
  const pages = new Map<string, T>();
  for (const tab of tabs) {
    const key = pageKey(tab.url);
    if (tab.id === activeId || !pages.has(key)) pages.set(key, tab);
  }
  return pages;
}

export interface BookmarkNode {
  folder: PanelFolder;
  folders: BookmarkNode[];
  bookmarks: PanelBookmark[];
}

export function bookmarkTree(view: BookmarksPanelView): { folders: BookmarkNode[]; bookmarks: PanelBookmark[] } {
  const known = new Set(view.folders.map((folder) => folder.id));
  const parentOf = (id: string | null) => (id && known.has(id) ? id : null);
  const childFolders = Map.groupBy(view.folders, (folder) => parentOf(folder.parentId));
  const childBookmarks = Map.groupBy(view.bookmarks, (bookmark) => parentOf(bookmark.folderId));
  const seen = new Set<string>();
  const build = (folder: PanelFolder): BookmarkNode => {
    seen.add(folder.id);
    return {
      folder,
      folders: (childFolders.get(folder.id) ?? []).filter((child) => !seen.has(child.id)).map(build),
      bookmarks: childBookmarks.get(folder.id) ?? [],
    };
  };
  return { folders: (childFolders.get(null) ?? []).map(build), bookmarks: childBookmarks.get(null) ?? [] };
}
