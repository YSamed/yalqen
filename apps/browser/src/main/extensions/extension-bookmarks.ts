import type { ExtensionEvent } from '../../shared/extension-bridge.js';
import { t } from '../../shared/i18n.js';
import { objectOf } from '../../shared/untyped.js';
import type { Bookmark, BookmarkFolder, BookmarkStore } from '../library/bookmarks.js';

const ROOT_ID = '0';
const BAR_ID = '1';
const MAX_BULK = 1000;

export interface BookmarkNode {
  id: string;
  parentId?: string;
  index?: number;
  title: string;
  url?: string;
  dateAdded: number;
  children?: BookmarkNode[];
}

type Nodes = ReadonlyMap<string, BookmarkNode>;

// Chrome's tree has a fixed root ("0") over the bookmarks bar ("1"); Yalqen's top level maps to the bar.
export function bookmarkNodes(
  folders: readonly BookmarkFolder[],
  bookmarks: readonly Bookmark[],
): Map<string, BookmarkNode> {
  const nodes = new Map<string, BookmarkNode>([
    [ROOT_ID, { id: ROOT_ID, title: '', dateAdded: 0 }],
    [BAR_ID, { id: BAR_ID, parentId: ROOT_ID, index: 0, title: t('toolbar.bookmarks'), dateAdded: 0 }],
  ]);
  const used = new Map<string, number>();
  const place = (parentId: string) => {
    const index = used.get(parentId) ?? 0;
    used.set(parentId, index + 1);
    return index;
  };
  for (const folder of folders) {
    const parentId = folder.parentId ?? BAR_ID;
    nodes.set(folder.id, {
      id: folder.id,
      parentId,
      index: place(parentId),
      title: folder.title,
      dateAdded: folder.createdAt,
    });
  }
  for (const bookmark of bookmarks) {
    const parentId = bookmark.folderId ?? BAR_ID;
    nodes.set(bookmark.id, {
      id: bookmark.id,
      parentId,
      index: place(parentId),
      title: bookmark.title,
      url: bookmark.url,
      dateAdded: bookmark.createdAt,
    });
  }
  return nodes;
}

export function bookmarkTree(
  nodes: Nodes,
  id: string,
  byParent = Map.groupBy(nodes.values(), ({ parentId }) => parentId),
): BookmarkNode {
  const node = nodes.get(id);
  if (!node) throw new Error("Can't find bookmark for id.");
  if (node.url !== undefined) return { ...node };
  const children = (byParent.get(id) ?? [])
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((child) => bookmarkTree(nodes, child.id, byParent));
  return { ...node, children };
}

export function bookmarkChanges(before: Nodes, after: Nodes): ExtensionEvent[] {
  const changes: ExtensionEvent[] = [];
  for (const [id, node] of after) {
    const old = before.get(id);
    if (!old) {
      changes.push(['bookmarks.onCreated', [id, node]]);
      continue;
    }
    if (old.title !== node.title || old.url !== node.url)
      changes.push([
        'bookmarks.onChanged',
        [id, { title: node.title, ...(node.url !== undefined ? { url: node.url } : {}) }],
      ]);
    if (old.parentId !== node.parentId)
      changes.push([
        'bookmarks.onMoved',
        [id, { parentId: node.parentId, index: node.index, oldParentId: old.parentId, oldIndex: old.index }],
      ]);
  }
  for (const [id, node] of before) {
    // Chrome reports only the top of a removed subtree.
    if (after.has(id) || (node.parentId && !after.has(node.parentId) && before.has(node.parentId))) continue;
    changes.push(['bookmarks.onRemoved', [id, { parentId: node.parentId, index: node.index, node }]]);
  }
  return changes;
}

const plain = ({ children: _children, ...rest }: BookmarkNode) => rest;

function nodeOf(nodes: Nodes, id: unknown): BookmarkNode {
  const found = typeof id === 'string' ? nodes.get(id) : undefined;
  if (!found) throw new Error("Can't find bookmark for id.");
  return found;
}

function editable(nodes: Nodes, id: unknown): BookmarkNode {
  const found = nodeOf(nodes, id);
  if (found.id === ROOT_ID || found.id === BAR_ID) throw new Error("Can't modify the root bookmark folders.");
  return found;
}

// Yalqen's id of the folder an extension names as the parent; null is the top level.
function folderOf(nodes: Nodes, parentId: unknown): string | null {
  if (parentId === undefined || parentId === BAR_ID) return null;
  const parent = nodeOf(nodes, parentId);
  if (parent.id === ROOT_ID) throw new Error("Can't modify the root bookmark folders.");
  if (parent.url !== undefined) throw new Error('Parameter "parentId" does not specify a folder.');
  return parent.id;
}

function recentBookmarks(nodes: Nodes, count: unknown): BookmarkNode[] {
  if (!Number.isInteger(count) || (count as number) <= 0) throw new Error('numberOfItems cannot be less than 1.');
  return [...nodes.values()]
    .filter((item) => item.url !== undefined)
    .sort((a, b) => b.dateAdded - a.dateAdded)
    .slice(0, count as number);
}

// shortcut: index is ignored on create and move; a duplicate url returns the existing bookmark where the user keeps it (Yalqen keeps urls unique).
export class ExtensionBookmarks {
  private seen: Nodes | null = null;

  constructor(
    private readonly store: BookmarkStore,
    private readonly edited: () => void,
  ) {}

  changes(): ExtensionEvent[] {
    const now = this.nodes();
    const before = this.seen;
    this.seen = now;
    return before ? bookmarkChanges(before, now) : [];
  }

  call(method: string, [first, second]: unknown[]): unknown {
    const nodes = this.nodes();
    switch (method) {
      case 'get':
        return (Array.isArray(first) ? first : [first]).map((id) => plain(nodeOf(nodes, id)));
      case 'getChildren':
        return (bookmarkTree(nodes, nodeOf(nodes, first).id).children ?? []).map(plain);
      case 'getTree':
        return [bookmarkTree(nodes, ROOT_ID)];
      case 'getSubTree':
        return [bookmarkTree(nodes, nodeOf(nodes, first).id)];
      case 'getRecent':
        return recentBookmarks(nodes, first);
      case 'search':
        return this.search(nodes, first);
      case 'create':
        return this.create(nodes, objectOf(first));
      case 'update':
        return this.update(editable(nodes, first), objectOf(second));
      case 'move':
        return this.move(nodes, editable(nodes, first), objectOf(second).parentId);
      case 'remove':
      case 'removeTree':
        return this.remove(nodes, editable(nodes, first), method === 'removeTree');
    }
    throw new Error(`Unsupported bookmarks method: ${method}`);
  }

  private nodes(): Nodes {
    return bookmarkNodes(this.store.folders(), this.store.bookmarks());
  }

  private changed(id: string) {
    const node = this.fresh(id);
    this.edited();
    return node;
  }

  private fresh(id: string) {
    return plain(this.nodes().get(id)!);
  }

  private search(nodes: Nodes, request: unknown) {
    const { query, url, title } = typeof request === 'string' ? { query: request } : objectOf(request);
    return this.store
      .bookmarks(typeof query === 'string' ? query : '')
      .filter(
        (item) => (typeof url !== 'string' || item.url === url) && (typeof title !== 'string' || item.title === title),
      )
      .map((item) => plain(nodes.get(item.id)!));
  }

  private create(nodes: Nodes, { parentId, title, url }: Record<string, unknown>) {
    const parent = folderOf(nodes, parentId);
    const name = typeof title === 'string' ? title : '';
    if (url === undefined) {
      const folder = this.store.addFolder(name, parent);
      if (!folder) throw new Error('Could not create the folder.');
      return this.changed(folder.id);
    }
    const existing = typeof url === 'string' ? this.store.find(url) : undefined;
    if (existing) return this.fresh(existing.id);
    const bookmark = typeof url === 'string' ? this.store.add(url, name) : null;
    if (!bookmark) throw new Error('Invalid URL.');
    if (parent !== null) this.store.move(bookmark.id, parent);
    return this.changed(bookmark.id);
  }

  private update(target: BookmarkNode, { title, url }: Record<string, unknown>) {
    const name = typeof title === 'string' ? title : undefined;
    if (target.url === undefined) {
      if (url !== undefined) throw new Error("Can't set URL of a bookmark folder.");
      if (name !== undefined) this.store.renameFolder(target.id, name);
    } else if (typeof url === 'string') {
      if (!this.store.edit(target.id, name ?? target.title, url)) throw new Error('Invalid URL.');
    } else if (name !== undefined) this.store.rename(target.id, name);
    return this.changed(target.id);
  }

  private move(nodes: Nodes, target: BookmarkNode, parentId: unknown) {
    const parent = folderOf(nodes, parentId ?? target.parentId);
    const current = target.parentId === BAR_ID ? null : target.parentId;
    if (target.url !== undefined) this.store.move(target.id, parent);
    else if (parent !== current && !this.store.moveFolder(target.id, parent))
      throw new Error("Can't move a folder into its own subtree.");
    return this.changed(target.id);
  }

  private remove(nodes: Nodes, target: BookmarkNode, recursive: boolean): undefined {
    if (target.url !== undefined) this.store.remove(target.id);
    else {
      const tree = bookmarkTree(nodes, target.id);
      if (!recursive && tree.children?.length)
        throw new Error("Can't remove non-empty folder (use recursive to force).");
      this.removeTree(tree);
    }
    this.edited();
    return undefined;
  }

  private removeTree(tree: BookmarkNode): void {
    const bookmarkIds: string[] = [];
    const folderIds: string[] = [];
    const walk = (item: BookmarkNode) => {
      if (item.url !== undefined) {
        bookmarkIds.push(item.id);
        return;
      }
      for (const child of item.children ?? []) walk(child);
      folderIds.push(item.id);
    };
    walk(tree);
    for (let start = 0; start < bookmarkIds.length; start += MAX_BULK)
      this.store.removeMany(bookmarkIds.slice(start, start + MAX_BULK));
    for (const id of folderIds) this.store.removeFolder(id);
  }
}
