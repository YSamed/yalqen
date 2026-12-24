import type { ExtensionBridgeEvent, ExtensionEvent } from '../../shared/extension-bridge.js';
import type { BookmarkStore } from '../library/bookmarks.js';
import type { DownloadManager } from '../library/download-manager.js';
import type { DownloadEntry, DownloadStore } from '../library/downloads.js';
import type { HistoryStore } from '../library/history.js';
import { ExtensionBookmarks } from './extension-bookmarks.js';
import { ExtensionDownloads, type ChromeDownload } from './extension-downloads.js';
import { ExtensionHistory } from './extension-history.js';

export type LibraryNamespace = 'history' | 'bookmarks' | 'downloads';

export interface LibraryStores {
  history: HistoryStore;
  bookmarks: BookmarkStore;
  downloads: DownloadStore;
  downloadManager: DownloadManager;
  bookmarksChanged(): void;
}

interface LibraryEvents {
  wants(permission: LibraryNamespace): boolean;
  emit(permission: LibraryNamespace, name: ExtensionBridgeEvent, args: unknown[]): void;
}

// Yalqen's history, bookmarks and downloads as Chrome's APIs, with the events those stores do not have.
export class ExtensionLibrary {
  private readonly history: ExtensionHistory;
  private readonly bookmarks: ExtensionBookmarks;
  private readonly downloads: ExtensionDownloads;
  private readonly pending = new Set<LibraryNamespace>();

  constructor(
    stores: LibraryStores,
    private readonly events: LibraryEvents,
  ) {
    this.history = new ExtensionHistory(stores.history);
    this.bookmarks = new ExtensionBookmarks(stores.bookmarks, () => stores.bookmarksChanged());
    this.downloads = new ExtensionDownloads(stores.downloads, stores.downloadManager, (event) =>
      this.report('downloads', [event]),
    );
    stores.history.onChange = (change) => {
      if (!events.wants('history')) return;
      this.history.note(change);
      this.schedule('history');
    };
    stores.bookmarks.onChange = () => this.schedule('bookmarks');
    stores.downloadManager.onChange = () => this.schedule('downloads');
    // The first look only records what the later ones are compared with.
    for (const namespace of ['bookmarks', 'downloads'] as const) this[namespace].changes();
  }

  call(namespace: LibraryNamespace, method: string, args: unknown[], permissions: readonly string[]): unknown {
    if (namespace === 'downloads') return this.downloads.call(method, args, permissions);
    return this[namespace].call(method, args);
  }

  pendingDownload(entry: DownloadEntry): ChromeDownload {
    return this.downloads.pending(entry);
  }

  // Coalesce bursts (an import, a create followed by a move) into one diff.
  private schedule(namespace: LibraryNamespace): void {
    if (this.pending.has(namespace)) return;
    this.pending.add(namespace);
    setImmediate(() => {
      this.pending.delete(namespace);
      this.report(namespace, this[namespace].changes());
    });
  }

  private report(namespace: LibraryNamespace, events: ExtensionEvent[]): void {
    if (events.length === 0 || !this.events.wants(namespace)) return;
    for (const [name, args] of events) this.events.emit(namespace, name, args);
  }
}
