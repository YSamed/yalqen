import fs from 'node:fs';
import path from 'node:path';
import type { NavigationEntry, NavigationHistory } from 'electron';
import type { OpenedBy } from '../../shared/tab-organize.js';
import type { TabId } from '../../shared/types.js';
import { JsonFile, readSaved } from '../storage/json-file.js';
import type { WindowPlacement } from '../window/window-placement.js';

export interface SavedHistory {
  entries: NavigationEntry[];
  index: number;
}

const SAVED_ENTRIES_AROUND_ACTIVE = 6;

export type PersistChange = boolean | 'lazy';

export function trimHistory(history: SavedHistory, around = SAVED_ENTRIES_AROUND_ACTIVE): SavedHistory {
  const index = Math.min(Math.max(history.index, 0), history.entries.length - 1);
  const start = Math.max(0, index - around);
  const end = Math.min(history.entries.length, index + around + 1);
  return { entries: history.entries.slice(start, end), index: index - start };
}

export function captureSavedHistory(
  history: Pick<NavigationHistory, 'length' | 'getActiveIndex' | 'getEntryAtIndex'>,
  around = SAVED_ENTRIES_AROUND_ACTIVE,
): SavedHistory | null {
  const length = history.length();
  if (length === 0) return null;
  const index = Math.min(Math.max(history.getActiveIndex(), 0), length - 1);
  const start = Math.max(0, index - around);
  const end = Math.min(length, index + around + 1);
  const entries: NavigationEntry[] = [];
  for (let position = start; position < end; position++) {
    const entry = history.getEntryAtIndex(position);
    if (!entry) return null;
    entries.push(entry);
  }
  return { entries, index: index - start };
}

export interface SavedTab {
  id: TabId;
  url: string;
  title: string;
  faviconUrl: string | null;
  pinnedUrl?: string | null;
  group?: string | null;
  space?: string;
  keepAlive?: boolean;
  closedAt?: number;
  inactiveSince?: number;
  history: SavedHistory | null;
  link?: string;
  openedBy?: OpenedBy;
}

export interface SavedGroups {
  collapsedGroups?: string[];
  groupParents?: Record<string, string>;
}

export interface SavedSplit {
  tabs: TabId[];
  weights?: number[];
}

export interface SavedWindow extends SavedGroups {
  activeTabId: TabId | null;
  tabs: SavedTab[];
  spaceGroups?: Record<string, SavedGroups>;
  seededSpaces?: string[];
  splits?: SavedSplit[];
  webAppId?: string;
  placement?: WindowPlacement;
}

export interface SavedSession {
  version: 2;
  windows: SavedWindow[];
  resume?: true;
}

export function pinnedOnly(window: SavedWindow): SavedWindow {
  const tabs = window.tabs.flatMap((tab) => {
    const pinnedUrl = tab.pinnedUrl ?? (tab.keepAlive ? tab.url : null);
    return pinnedUrl ? [{ ...tab, url: pinnedUrl, pinnedUrl, keepAlive: undefined, history: null }] : [];
  });
  return {
    activeTabId: null,
    tabs,
    ...(window.collapsedGroups && { collapsedGroups: window.collapsedGroups }),
    ...(window.groupParents && { groupParents: window.groupParents }),
    ...(window.spaceGroups && { spaceGroups: window.spaceGroups }),
    ...(window.seededSpaces && { seededSpaces: window.seededSpaces }),
    ...(window.webAppId && { webAppId: window.webAppId }),
    ...(window.placement && { placement: window.placement }),
  };
}

function isSavedWindow(value: unknown): value is SavedWindow {
  const window = value as SavedWindow;
  return typeof window === 'object' && window !== null && Array.isArray(window.tabs);
}

export class SessionStore {
  private readonly file: string;
  private readonly json: JsonFile;
  private closed = false;

  constructor(directory: string) {
    this.file = path.join(directory, 'tabs.json');
    this.json = new JsonFile(this.file, 'session');
  }

  isFirstLaunch(): boolean {
    return !fs.existsSync(this.file);
  }

  load(): SavedSession | null {
    const data = readSaved<SavedSession | ({ version: 1 } & SavedWindow)>(this.file, (saved) =>
      saved.version === 1 ? isSavedWindow(saved) : saved.version === 2 && Array.isArray(saved.windows),
    );
    if (!data) return null;
    if (data.version === 1) {
      return { version: 2, windows: [{ activeTabId: data.activeTabId ?? data.tabs[0]?.id ?? null, tabs: data.tabs }] };
    }
    return { version: 2, windows: data.windows.filter(isSavedWindow), ...(data.resume === true && { resume: true }) };
  }

  forgetCopies(): void {
    this.json.forgetCopies();
  }

  scheduleSave(snapshot: () => SavedSession, delayMs?: number): void {
    if (!this.closed) this.json.schedule(snapshot, delayMs);
  }

  saveNow(session: SavedSession): void {
    this.closed = true;
    this.json.flush(() => session);
  }
}
