import { Menu, clipboard, dialog } from 'electron';
import { t } from '../../shared/i18n.js';
import type { MessageKey } from '../../shared/locales/en.js';
import type { OrganizeMotion, OrganizeReason } from '../../shared/tab-organize.js';
import { isTabMode } from '../../shared/tab-modes.js';
import { validTooltip } from '../../shared/tooltip.js';
import {
  NEW_TAB_URL,
  sanitizeSidebarFooterItems,
  type AnchorRect,
  type TabId,
  type UiAction,
} from '../../shared/types.js';
import { DEFAULT_SPACE_ID } from '../../shared/workspaces.js';
import { toggledPanel } from '../app/settings.js';
import { isDevCommandId } from '../devtools/dev-commands.js';
import { devMenuTemplate } from '../devtools/dev-menu.js';
import { sanitizeAnchor } from '../extensions/extension-popup.js';
import { canBookmark } from '../library/bookmarks.js';
import { darkApplies, darkChoicePatch } from '../library/boosts.js';
import { parseSpaceFile } from '../library/workspaces.js';
import { IS_MAC } from '../platform.js';
import { permissionOrigin } from '../privacy/permissions.js';
import { blockedPopupsTemplate, isPeekable } from '../tabs/popups.js';
import type { TabManager } from '../tabs/tabs.js';
import type { HoverPreview } from './hover-preview.js';
import {
  exportBookmarksWithDialog,
  exportSpacesWithDialog,
  importBookmarksWithDialog,
  importHistoryWithDialog,
  importSpaceWithDialog,
} from './import-dialogs.js';
import type { HistoryDirection } from './history-swipe.js';
import type { PageNotice } from './page-notice.js';
import type { TooltipOverlay } from './tooltip-overlay.js';
import type { AppContext, YalqenWindow } from './window.js';
import { libraryMenuTemplate, profileMenuTemplate } from './window-menus.js';

// What the action handlers reach inside a window beyond its public members.
export interface WindowActionContext {
  readonly owner: YalqenWindow;
  readonly app: AppContext;
  readonly tabs: TabManager;
  readonly notice: PageNotice;
  readonly tooltip: TooltipOverlay;
  readonly preview: HoverPreview;
  popup(template: Electron.MenuItemConstructorOptions[]): void;
  createSpace(): void;
  spaceFiles(): { name: string; text: string | null }[];
  openSpaceMenu(id: string): void;
  openSidebarContextMenu(): void;
  openFolderMenu(name: string): void;
  addLiveFolder(kind: unknown, input: unknown): void;
  openLiveFolderMenu(id: string): void;
  showPreview(value: unknown): void;
  openTabMenu(id: TabId): void;
  toggleFavorite(url: string): void;
  openInput(input: string): void;
  goInHistory(direction: HistoryDirection): void;
  openSiteInfo(anchor: AnchorRect | null): Promise<void>;
  openExtensionsMenu(anchor: AnchorRect): void;
  setTitleBarTone(tone: 'light' | 'dark' | null): void;
  announceOrganize(motion: OrganizeMotion): void;
}

type ActionHandlers = {
  [K in UiAction['type']]: (w: WindowActionContext, action: Extract<UiAction, { type: K }>) => void;
};

const HANDLERS: ActionHandlers = {
  'new-tab': (w, action) => {
    w.tabs.openInActiveMode(action.url);
  },
  'open-chat-link': (w, action) => {
    if (isPeekable(action.url)) w.tabs.openChatLink(action.url);
  },
  'set-tab-mode': (w, action) => {
    if (isTabMode(action.mode) && w.tabs.activeTabId) void w.tabs.setMode(w.tabs.activeTabId, action.mode);
  },
  'activate-tab': (w, action) => {
    w.tabs.activate(action.id, action.animate === true);
  },
  'switch-space': (w, action) => {
    w.tabs.switchSpace(action.id);
  },
  'create-space': (w) => {
    w.createSpace();
  },
  'import-space': (w) => {
    if (w.owner.isPrivate || w.owner.webApp) return;
    void importSpaceWithDialog(w.owner.window, (text) => {
      const file = parseSpaceFile(text);
      if (file?.isDefault) {
        w.tabs.importIntoSpace(file.window, DEFAULT_SPACE_ID);
        return DEFAULT_SPACE_ID;
      }
      const id = w.app.workspaces.importText(text);
      if (id) w.app.spacesChanged();
      return id;
    }).then((id) => id !== null && !w.owner.window.isDestroyed() && w.tabs.switchSpace(id));
  },
  'export-spaces': (w) => {
    if (w.owner.isPrivate || w.owner.webApp) return;
    void exportSpacesWithDialog(w.owner.window, w.spaceFiles());
  },
  'open-space-menu': (w, action) => {
    w.openSpaceMenu(action.id);
  },
  'open-sidebar-context-menu': (w) => {
    w.openSidebarContextMenu();
  },
  'select-tab': (w, action) => {
    w.tabs.selectTab(action.id, action.mode);
  },
  'clear-tab-selection': (w) => {
    w.tabs.clearSelection();
  },
  'clean-tabs': (w) => {
    void w.tabs.cleanTabs();
  },
  'organize-tabs': (w) => {
    void organizeTabs(w);
  },
  'undo-organize-tabs': (w) => {
    if (w.tabs.undoOrganize((motion) => w.announceOrganize(motion))) w.notice.show([t('tabOrganize.undone')]);
  },
  'rename-tab-group': (w, action) => {
    if (!w.tabs.renameGroup(action.name, action.next)) w.notice.show([t('tabGroups.failed')]);
  },
  'toggle-tab-group': (w, action) => {
    w.tabs.toggleGroup(action.name);
  },
  'move-tab-to-group': (w, action) => {
    w.tabs.setTabGroup(action.id, action.name);
  },
  'move-tab-group': (w, action) => {
    w.tabs.moveGroup(action.name, action.parent);
  },
  'reorder-tab-group': (w, action) => {
    w.tabs.reorderGroup(action.name, action.target, action.after);
  },
  'open-folder-menu': (w, action) => {
    w.openFolderMenu(action.name);
  },
  'add-live-folder': (w, action) => {
    w.addLiveFolder(action.kind, action.input);
  },
  'toggle-live-folder': (w, action) => {
    if (!w.owner.isPrivate && w.app.liveFolders.toggle(action.id)) w.app.liveFoldersChanged();
  },
  'refresh-live-folder': (w, action) => {
    if (!w.owner.isPrivate) void w.app.liveFolderRefresher.refresh([action.id]);
  },
  'open-live-folder-menu': (w, action) => {
    w.openLiveFolderMenu(action.id);
  },
  'open-live-item': (w, action) => {
    const url = w.owner.isPrivate ? null : w.app.liveFolders.open(action.id, action.itemId);
    if (url) {
      w.tabs.openOrActivate(url);
      w.app.liveFoldersChanged();
    }
  },
  'close-tab': (w, action) => {
    w.tabs.close(action.id);
  },
  'toggle-mute': (w, action) => {
    w.tabs.toggleMute(action.id);
  },
  'toggle-media': (w, action) => {
    w.tabs.toggleMedia(action.id);
  },
  'show-tooltip': (w, action) => {
    const tooltip = validTooltip(action.tooltip);
    if (tooltip) w.tooltip.show(tooltip);
  },
  'show-preview': (w, action) => {
    w.showPreview(action.preview);
  },
  'leave-preview': (w) => {
    w.preview.release();
  },
  'hide-preview': (w) => {
    w.preview.hide();
  },
  'hide-tooltip': (w) => {
    w.tooltip.hide();
  },
  'seek-media': (w, action) => {
    w.tabs.seekMedia(action.id, action.seconds);
  },
  'skip-media': (w, action) => {
    w.tabs.skipMedia(action.id, action.direction);
  },
  'open-tab-menu': (w, action) => {
    w.openTabMenu(action.id);
  },
  'open-favorite': (w, action) => {
    if (w.app.favorites.has(action.url)) w.tabs.openOrActivate(action.url);
  },
  'open-favorite-menu': (w, action) => {
    if (!w.owner.isPrivate && w.app.favorites.has(action.url))
      w.popup([{ label: t('window.removeFavorite'), click: () => w.toggleFavorite(action.url) }]);
  },
  'move-tab': (w, action) => {
    w.tabs.move(action.id, action.toIndex);
  },
  'move-row': (w, action) => {
    w.tabs.moveRow(action.id, action.target, action.after === true);
  },
  'preview-split': (w, action) => {
    w.tabs.previewSplit(action.id, action.side);
  },
  'split-tab': (w, action) => {
    w.tabs.splitWithActive(action.id, action.side);
  },
  'split-new-tab': (w) => {
    w.tabs.splitWithNewTab();
  },
  'split-into': (w, action) => {
    w.tabs.splitInto(action.id, action.target);
  },
  'move-tab-to-new-window': (w, action) => {
    const at = Number.isFinite(action.x) && Number.isFinite(action.y) ? { x: action.x!, y: action.y! } : undefined;
    w.owner.moveTabToNewWindow(action.id, at);
  },
  'preview-tear-off': (w, action) => {
    w.owner.previewTearOff(action.id);
  },
  navigate: (w, action) => {
    w.openInput(action.input);
  },
  'go-home': (w) => {
    w.owner.goHome();
  },
  'go-back': (w) => {
    w.goInHistory('back');
  },
  'go-forward': (w) => {
    w.goInHistory('forward');
  },
  reload: (w) => {
    w.tabs.reload();
  },
  'resize-split': (w, action) => {
    w.tabs.resizeSplit(action.index, action.x);
  },
  'resize-devtools': (w, action) => {
    w.tabs.resizeDevTools(action.position);
  },
  'open-dev-menu': (w) => {
    const tab = w.tabs.snapshotFor();
    if (!tab) return;
    w.popup(
      devMenuTemplate(tab, {
        run: (id) => w.owner.runDevCommand(id),
        copyEpisode: (id) => clipboard.writeText(t('devMenu.episodePrompt', { id })),
        fixEpisode: () => void w.owner.fixAgentEpisode(tab.id),
        copyPlaywrightTest: (id) => {
          const source = w.tabs.agentPlaywrightTest(id);
          if (source) clipboard.writeText(source);
        },
      }),
    );
  },
  'dev-command': (w, action) => {
    if (isDevCommandId(action.id)) w.owner.runDevCommand(action.id);
  },
  'resize-device': (w, action) => {
    w.tabs.resizeDevice({ width: Number(action.width), height: Number(action.height) });
  },
  'set-device-scale-factor': (w, action) => {
    w.tabs.setDeviceScaleFactor(Number(action.value));
  },
  stop: (w) => {
    w.tabs.stop();
  },
  'reset-zoom': (w) => {
    w.tabs.zoom(0);
  },
  'open-blocked-popups': (w) => {
    const origin = permissionOrigin(w.tabs.activeUrl);
    const blocked = w.tabs.blockedPopups();
    if (!origin || blocked.length === 0) return;
    const template = blockedPopupsTemplate(new URL(origin).host, blocked, {
      open: (url) => w.tabs.openBlockedPopup(url),
      allowSite: () => {
        w.app.permissionsFor(w.tabs.activeSession(), w.tabs.activeIsPrivate)?.set(origin, ['popups'], 'allow');
        w.tabs.clearBlockedPopups();
      },
    });
    w.popup(template);
  },
  'open-site-info': (w, action) => {
    void w.openSiteInfo(action.anchor ? sanitizeAnchor(action.anchor) : null);
  },
  'toggle-panel': (w, action) => {
    w.app.updateSettings(toggledPanel(w.app.settings.get(), action.opensOnHover === true));
  },
  'toggle-agent-panel': (w) => {
    w.owner.toggleAgentPanel();
  },
  'set-agent-floating': (w, action) => {
    if (typeof action.floating === 'boolean') w.app.updateSettings({ agentFloating: action.floating });
  },
  'move-floating-chat': (w, action) => {
    if (Number.isFinite(action.dx) && Number.isFinite(action.dy)) w.owner.floatingChat.moveBy(action.dx, action.dy);
  },
  'window-control': (w, action) => {
    if (action.control === 'close') w.owner.window.close();
    else if (action.control === 'exit-full-screen' && w.owner.window.isFullScreen()) w.owner.toggleFullScreen();
    else if (action.control === 'minimize') w.owner.window.minimize();
    else if (action.control === 'toggle-maximize' && w.owner.window.isMaximized()) w.owner.window.unmaximize();
    else if (action.control === 'toggle-maximize') w.owner.window.maximize();
  },
  'open-address': (w) => {
    w.owner.openAddress();
  },
  'open-sidebar-menu': (w, action) => {
    if (['tabs', 'chats', 'spaces', 'downloads'].includes(action.kind))
      void w.owner.openSidebarMenu(
        action.kind,
        sanitizeAnchor(action.anchor),
        action.footer ? sanitizeAnchor(action.footer) : null,
      );
  },
  'set-sidebar-footer-items': (w, action) => {
    w.app.updateSettings({ sidebarFooterItems: sanitizeSidebarFooterItems(action.items, []) });
  },
  'open-profile-menu': (w) => {
    w.popup(
      profileMenuTemplate(
        {
          newWindow: () => w.app.openWindow({ from: w.owner }),
          newPrivateWindow: () => w.app.openWindow({ isPrivate: true, from: w.owner }),
          newPrivateTab: () => w.tabs.open(NEW_TAB_URL, { isPrivate: true }),
          newDeveloperWindow: () => w.app.openWindow({ developer: true, from: w.owner }),
          openSettings: () => w.tabs.openSettings(),
        },
        {
          currentId: w.app.persistentProfiles.id,
          profiles: w.app.persistentProfiles.view().profiles,
          open: (id) => {
            void w.app.persistentProfiles.run('open', id, undefined).then(({ error }) => {
              if (error) void dialog.showMessageBox(w.owner.window, { type: 'error', message: t(`profiles.${error}`) });
            });
          },
          manage: () => w.tabs.openSettings('advanced#profiles'),
        },
        {
          current: w.owner.profile,
          switch: (profile) => {
            if (profile !== w.owner.profile) w.app.switchProfile(profile, w.owner);
          },
        },
      ),
    );
  },
  'toggle-bookmark': (w) => {
    const page = w.tabs.activePage();
    if (page) w.app.toggleBookmark(page.url, page.title, w.tabs.activeSpaceId);
  },
  'toggle-site-dark': (w) => {
    const url = w.tabs.activeUrl;
    if (w.owner.isPrivate || !/^https?:/.test(url)) return;
    const settings = w.app.settings.get(),
      dark = !darkApplies(settings, url),
      patch = darkChoicePatch(settings, url, dark === settings.darkSites ? 'default' : dark ? 'always' : 'never');
    if (patch) w.app.updateSettings(patch);
  },
  'toggle-bookmarks-panel': (w) => {
    w.owner.toggleBookmarksPanel();
  },
  'open-bookmark': (w, action) => {
    if (typeof action.url === 'string' && canBookmark(action.url)) w.tabs.openPage(action.url);
  },
  'edit-bookmark': (w, action) => {
    if ([action.id, action.title, action.url].every((value) => typeof value === 'string'))
      w.app.runBookmarksCommand(
        'rename',
        new URLSearchParams({ id: action.id, title: action.title, url: action.url.trim() }),
        w.tabs.activeSpaceId,
      );
  },
  'rename-bookmark-folder': (w, action) => {
    if (typeof action.id === 'string' && typeof action.title === 'string' && action.title.trim())
      w.app.runBookmarksCommand(
        'rename-folder',
        new URLSearchParams({ id: action.id, title: action.title }),
        w.tabs.activeSpaceId,
      );
  },
  'open-bookmarks-page': (w) => {
    w.tabs.openBookmarks();
  },
  'open-bookmarks-menu': (w) => {
    if (w.app.settings.get().bookmarksPanel && !w.owner.webApp) {
      w.owner.toggleBookmarksPanel();
      return;
    }
    w.popup(
      libraryMenuTemplate(w.app.library(w.tabs.activeSpaceId).bookmarks, {
        open: (url) => w.tabs.navigate(url),
        showAll: () => w.tabs.openBookmarks(),
        importBookmarks: (file) =>
          void importBookmarksWithDialog(
            w.owner.window,
            (source) => w.app.importBookmarks(source, w.tabs.activeSpaceId),
            file,
          ),
        importHistory: (file) =>
          void importHistoryWithDialog(
            w.owner.window,
            (source) => w.app.importHistory(source, w.tabs.activeSpaceId),
            file,
          ),
        exportBookmarks: () =>
          void exportBookmarksWithDialog(w.owner.window, w.app.library(w.tabs.activeSpaceId).bookmarks),
      }),
    );
  },
  'open-extensions-menu': (w, action) => {
    w.openExtensionsMenu(sanitizeAnchor(action.anchor));
  },
  'open-site-prompt': (w, action) => {
    w.app.sitePrompts.open(w.tabs.activeContents(), sanitizeAnchor(action.anchor), action.auto === true);
  },
  'close-site-prompt': (w) => {
    w.app.sitePrompts.close(w.owner.window);
  },
  'set-titlebar-tone': (w, action) => {
    w.setTitleBarTone(action.tone === 'light' || action.tone === 'dark' ? action.tone : null);
  },
  'open-history': (w) => {
    w.tabs.openHistory();
  },
  'toggle-translation': (w) => {
    w.tabs.toggleTranslation();
  },
  'open-app-menu': (w) => {
    if (IS_MAC) return;
    const menu = Menu.getApplicationMenu();
    if (menu && !w.owner.window.isDestroyed()) menu.popup({ window: w.owner.window });
  },
  'open-settings': (w) => {
    w.tabs.openSettings();
  },
};

// The renderer can send any type, and one that no handler names is ignored.
const ORGANIZE_REASONS: Record<OrganizeReason, MessageKey> = {
  opener: 'tabOrganize.reason.opener',
  words: 'tabOrganize.reason.words',
  site: 'tabOrganize.reason.site',
  together: 'tabOrganize.reason.together',
};

const MAX_NOTICE_FOLDERS = 3;

async function organizeTabs(w: WindowActionContext): Promise<void> {
  const groups = w.tabs.organizeSuggestions(t('window.newFolderName'));
  if (groups.length === 0) {
    w.notice.show([t('tabOrganize.nothing')]);
    return;
  }
  const confirmed = await w.app.confirmDialog.confirm(
    w.owner.window,
    {
      icon: 'folder',
      title: t('tabOrganize.title'),
      message: t('tabOrganize.message'),
      items: groups.map(({ name, tabIds, reason }) =>
        t('tabOrganize.item', { name, count: tabIds.length, reason: t(ORGANIZE_REASONS[reason]) }),
      ),
      confirmLabel: t('tabOrganize.apply'),
      cancelLabel: t('window.cancel'),
    },
    w.tabs.activeContents() ?? undefined,
  );
  if (!confirmed || w.owner.window.isDestroyed()) return;
  let applied: OrganizeMotion['groups'] = [];
  const count = w.tabs.applyOrganize(groups, (motion) => {
    applied = motion.groups;
    w.announceOrganize(motion);
  });
  if (count === 0) return;
  const folders = applied
    .slice(0, MAX_NOTICE_FOLDERS)
    .map(({ name, tabIds }) => ({ text: name, icons: w.tabs.faviconsOf(tabIds) }));
  w.notice.show([t('tabOrganize.done', { count }), ...folders, t('tabOrganize.undoHint')]);
}

export function runWindowAction(context: WindowActionContext, action: UiAction): void {
  if (!Object.hasOwn(HANDLERS, action.type)) return;
  const handler = HANDLERS[action.type] as (w: WindowActionContext, action: UiAction) => void;
  handler(context, action);
}
