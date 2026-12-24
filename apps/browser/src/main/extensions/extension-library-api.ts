import { randomUUID } from 'node:crypto';
import { listOf } from '../../shared/untyped.js';
import { CHOOSE_NAME_TIMEOUT_MS } from '../library/download-manager.js';
import type { DownloadEntry } from '../library/downloads.js';
import { suggestedFilename } from './extension-downloads.js';
import type { ExtensionGrants } from './extension-grants.js';
import { ExtensionLibrary, type LibraryStores } from './extension-library.js';
import type { ExtensionReceivers } from './extension-receivers.js';

interface NameRequest {
  waiting: Set<string>;
  settle(name: string | null): void;
}

// Checks who may use the library, keeps who listens to it, and lets extensions name a download.
export class ExtensionLibraryApi {
  private library: ExtensionLibrary | null = null;
  private readonly historyListeners = new Set<string>();
  private readonly filenameListeners = new Set<string>();
  private readonly filenameRequests = new Map<string, NameRequest>();

  constructor(
    private readonly grants: Pick<ExtensionGrants, 'check' | 'has' | 'holders' | 'of'>,
    private readonly receivers: Pick<ExtensionReceivers, 'deliver' | 'sendTo'>,
  ) {}

  attach(stores: LibraryStores): void {
    this.library = new ExtensionLibrary(stores, {
      wants: (permission) => this.grants.holders(permission).length > 0,
      emit: (permission, name, args) => {
        for (const id of this.grants.holders(permission))
          if (permission !== 'history' || this.historyListeners.has(id)) this.receivers.deliver(id, name, args);
          else this.receivers.sendTo(id, name, args);
      },
    });
  }

  forget(extensionId: string): void {
    this.historyListeners.delete(extensionId);
    this.filenameListeners.delete(extensionId);
    for (const request of this.filenameRequests.values())
      if (request.waiting.delete(extensionId) && request.waiting.size === 0) request.settle(null);
  }

  chooseDownloadName(entry: DownloadEntry): Promise<string | null> | null {
    const waiting = new Set([...this.filenameListeners].filter((id) => this.grants.has(id, 'downloads')));
    if (!this.library || waiting.size === 0) return null;
    const item = this.library.pendingDownload(entry);
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(null), CHOOSE_NAME_TIMEOUT_MS);
      const settle = (name: string | null) => {
        clearTimeout(timer);
        this.filenameRequests.delete(requestId);
        resolve(name);
      };
      this.filenameRequests.set(requestId, { waiting, settle });
      for (const id of waiting) this.receivers.deliver(id, 'downloads.onDeterminingFilename', [item, requestId]);
    });
  }

  private suggestFilename(extensionId: string, requestId: unknown, suggestion: unknown): void {
    const request = typeof requestId === 'string' ? this.filenameRequests.get(requestId) : undefined;
    if (!request?.waiting.delete(extensionId)) return;
    const name = suggestedFilename(suggestion);
    if (name || request.waiting.size === 0) request.settle(name);
  }

  call(extensionId: string, namespace: unknown, method: unknown, raw: unknown): unknown {
    if (namespace !== 'history' && namespace !== 'bookmarks' && namespace !== 'downloads')
      throw new Error('Unknown extension API');
    this.grants.check(extensionId, namespace);
    if (!this.library || typeof method !== 'string') throw new Error(`Unsupported ${namespace} method`);
    const args = listOf(raw);
    // shortcut: a sleeping worker wakes for history events only once it has run since launch and registered a listener, persist them like Chrome's lazy listeners if that bites.
    if (namespace === 'history' && method === 'listen') {
      this.historyListeners.add(extensionId);
      return undefined;
    }
    // shortcut: an extension that listens in both a page and its worker counts only its first answer, merge them if an extension needs that.
    if (namespace === 'downloads' && method === 'listen') {
      this.filenameListeners.add(extensionId);
      return undefined;
    }
    if (namespace === 'downloads' && method === 'suggest') {
      this.suggestFilename(extensionId, args[0], args[1]);
      return undefined;
    }
    return this.library.call(namespace, method, args, this.grants.of(extensionId).permissions);
  }
}
