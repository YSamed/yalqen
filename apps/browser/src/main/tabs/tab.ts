import { randomUUID } from 'node:crypto';
import { tabGroupName } from '../../shared/tab-groups.js';
import { parseOpenedBy, type OpenedBy } from '../../shared/tab-organize.js';
import { DEFAULT_SPACE_ID } from '../../shared/workspaces.js';
import type { WebContentsView, WebFrameMain } from 'electron';
import { t } from '../../shared/i18n.js';
import type { PageOverrides, TabId, TranslationStatus } from '../../shared/types.js';
import type { TabRuntime } from '../agent-bridge/runtime-buffer.js';
import type { Emulation } from '../devtools/devices.js';
import { NO_OVERRIDES } from '../devtools/page-overrides.js';
import { captureSavedHistory, trimHistory, type SavedHistory, type SavedTab } from './persistence.js';

export interface Tab {
  id: TabId;
  // Shared by the copies of one tab in every window when Same tabs in every window is on.
  link: string;
  view: WebContentsView | null;
  url: string;
  title: string;
  faviconUrl: string | null;
  pageColor: string | null;
  pinnedUrl: string | null;
  group: string | null;
  space: string;
  muted: boolean;
  isPrivate: boolean;
  developer: boolean;
  devToolsOnLoad: boolean;
  detachListeners: (() => void) | null;
  upgrade: { https: string; http: string } | null;
  failed: boolean;
  activatedAt: number;
  inactiveSince: number;
  edited: boolean;
  interacted: boolean;
  overrides: PageOverrides;
  autoReload: { seconds: number; dueAt: number } | null;
  pageLanguage: string | null;
  translation: TranslationStatus;
  translationRun: number;
  loading: boolean;
  loadingSince: number | null;
  frozen: boolean;
  playingMedia: number;
  mediaFrame: WebFrameMain | null;
  pip: boolean;
  soundAt: number;
  // The reader speaks through the system, so the page counts as silent.
  readingAloud: boolean;
  history: SavedHistory | null;
  emulation: Emulation | null;
  visitId: string | null;
  // The space whose history holds visitId; the tab may move to another space before the title arrives.
  visitSpace: string;
  openerId: TabId | null;
  // Kept across restarts for tab organizing only; openerId also steers close and freeze behavior.
  openedBy: OpenedBy | null;
  agent: TabRuntime | null;
  devTools: WebContentsView | null;
  devToolsShown: boolean;
  unread: number | null;
  // The page fills the screen; it stays that way while another tab is shown.
  fullScreen: boolean;
  // The search page of a window with no tab open. It gets a row, like any other tab, once it shows another page.
  unlisted: boolean;
}

function restoredInactiveSince(saved: unknown): number {
  const now = Date.now();
  return typeof saved === 'number' && Number.isFinite(saved) && saved > 0 && saved <= now ? saved : now;
}

export function createTab(saved: Partial<SavedTab> & { url: string }, isPrivate = false, developer = false): Tab {
  const id = saved.id ?? randomUUID();
  return {
    id,
    link: typeof saved.link === 'string' && saved.link ? saved.link : id,
    view: null,
    url: saved.url,
    title: saved.title ?? t('tabs.newTab'),
    faviconUrl: saved.faviconUrl ?? null,
    pageColor: null,
    pinnedUrl: saved.pinnedUrl ?? (saved.keepAlive ? saved.url : null),
    group: tabGroupName(saved.group),
    space: typeof saved.space === 'string' ? saved.space : DEFAULT_SPACE_ID,
    muted: false,
    isPrivate: isPrivate || developer,
    developer,
    devToolsOnLoad: developer,
    detachListeners: null,
    upgrade: null,
    failed: false,
    activatedAt: 0,
    inactiveSince: restoredInactiveSince(saved.inactiveSince),
    edited: false,
    interacted: false,
    overrides: NO_OVERRIDES,
    autoReload: null,
    pageLanguage: null,
    translation: 'idle',
    translationRun: 0,
    loading: false,
    loadingSince: null,
    frozen: false,
    playingMedia: 0,
    mediaFrame: null,
    pip: false,
    soundAt: 0,
    readingAloud: false,
    history: saved.history ?? null,
    emulation: null,
    visitId: null,
    visitSpace: '',
    openerId: null,
    openedBy: saved.id ? parseOpenedBy(saved.openedBy) : null,
    agent: null,
    devTools: null,
    devToolsShown: false,
    unread: null,
    fullScreen: false,
    unlisted: saved.unlisted === true,
  };
}

export function savedTab(tab: Tab): SavedTab {
  const navigation = liveContents(tab)?.navigationHistory;
  const history = navigation ? captureSavedHistory(navigation) : tab.history && trimHistory(tab.history);
  return {
    id: tab.id,
    url: tab.url,
    title: tab.title,
    faviconUrl: tab.faviconUrl,
    pinnedUrl: tab.pinnedUrl,
    ...(tab.group && { group: tab.group }),
    ...(tab.space !== DEFAULT_SPACE_ID && { space: tab.space }),
    ...(tab.openedBy && { openedBy: tab.openedBy }),
    ...(tab.unlisted && { unlisted: true }),
    history,
  };
}

export function liveContents(tab: Tab | undefined): Electron.WebContents | null {
  const contents = tab?.view?.webContents;
  return contents && !contents.isDestroyed() ? contents : null;
}

export function captureHistory(tab: Tab): SavedHistory | null {
  const history = liveContents(tab)?.navigationHistory;
  if (!history) return tab.history;
  const entries = history.getAllEntries();
  return entries.length > 0 ? { entries, index: history.getActiveIndex() } : tab.history;
}
