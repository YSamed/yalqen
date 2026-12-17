import fs from 'node:fs';
import path from 'node:path';
import { BookmarkStore } from '../library/bookmarks.js';
import { HistoryStore } from '../library/history.js';
import { ReadingListStore } from '../library/reading-list.js';
import { AutofillStore } from './autofill.js';
import { PasswordStore, type Cipher } from './passwords.js';
import { PermissionStore } from './permissions.js';

const SPACE_PARTITION = /^persist:space-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export interface ProfileData {
  passwords: PasswordStore;
  autofill: AutofillStore;
  permissions: PermissionStore;
  history: HistoryStore;
  bookmarks: BookmarkStore;
  readingList: ReadingListStore;
}

export function partitionDataProfile(partition: string): string | null {
  return SPACE_PARTITION.exec(partition)?.[1] ?? null;
}

// A space profile with its own partition keeps its own passwords, cards, permissions, history, bookmarks and reading
// list; null is the shared default. Downloads stay in one list, tagged with their profile.
export class ProfileStores {
  private readonly cache = new Map<string, ProfileData>();

  constructor(
    private readonly root: string,
    private readonly cipher: Cipher,
    readonly shared: ProfileData,
    private readonly historyMonths: () => number,
  ) {}

  get(profile: string | null): ProfileData | null {
    if (profile === null) return this.shared;
    const cached = this.cache.get(profile);
    if (cached) return cached;
    const directory = this.directory(profile);
    if (!directory) return null;
    const data = {
      passwords: new PasswordStore(directory, this.cipher),
      autofill: new AutofillStore(directory, this.cipher),
      permissions: new PermissionStore(directory),
      history: new HistoryStore(directory, this.historyMonths),
      bookmarks: new BookmarkStore(directory),
      readingList: new ReadingListStore(directory),
    };
    this.cache.set(profile, data);
    return data;
  }

  forget(profile: string): void {
    const directory = this.directory(profile);
    if (!directory) return;
    const data = this.cache.get(profile);
    this.cache.delete(profile);
    if (data) {
      // An open history database would make the folder removal fail on Windows.
      data.history.close();
      for (const store of [data.passwords, data.permissions, data.bookmarks]) store.saveNow();
    }
    fs.rmSync(directory, { recursive: true, force: true });
  }

  loaded(): ProfileData[] {
    return [this.shared, ...this.cache.values()];
  }

  saveAll(): void {
    for (const data of this.loaded()) {
      for (const store of [data.passwords, data.permissions, data.bookmarks]) store.saveNow();
      data.history.close();
    }
  }

  private directory(profile: string): string | null {
    return partitionDataProfile(`persist:space-${profile}`) ? path.join(this.root, 'space-data', profile) : null;
  }
}
