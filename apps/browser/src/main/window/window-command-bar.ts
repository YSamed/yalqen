import { getLocale, t } from '../../shared/i18n.js';
import {
  NEW_TAB_URL,
  IpcChannel,
  placeSidebarFooterItem,
  type AddressSuggestion,
  type AnchorRect,
  type SidebarMenu,
  type SidebarMenuCommand,
  type SidebarMenuKind,
  type UiAction,
  type WindowMaterial,
} from '../../shared/types.js';
import type { ProfileData } from '../privacy/profile-stores.js';
import type { CommandBarHost } from '../address-bar/command-bar.js';
import { isDevCommandId, isDevCommandInput, matchCommands } from '../devtools/dev-commands.js';
import { isZoomCommand } from '../../shared/sidebar-menu.js';
import { downloadCommands, downloadStatus } from '../library/downloads.js';
import { Preconnector } from '../address-bar/preconnect.js';
import { SEARCH_ENGINES, buildSearchUrl, resolveSearchEngine, type SearchEngine } from '../address-bar/search.js';
import { chatgptPrompt, sendChatgptPrompt } from '../address-bar/chatgpt-prompt.js';
import { EMPTY_HISTORY_INDEX, suggest } from '../address-bar/suggestions.js';
import { answerFor, conversionOf } from '../address-bar/answers.js';
import { focusNewTabSearch } from '../tabs/tab-listeners.js';
import { resolveInput } from '../address-bar/url.js';
import { browserCommands } from './window-browser-commands.js';
import type { AppContext } from './window-context.js';
import type { YalqenWindow } from './window.js';

const SIDEBAR_MENU_LINKS = 8;

export class WindowCommandBar {
  private readonly commandHost: CommandBarHost;
  private readonly preconnector: Preconnector;
  private sidebarMenuAnchor: AnchorRect = { x: 0, y: 0, width: 0, height: 0 };
  private sidebarMenuFooter: AnchorRect | null = null;

  constructor(
    private readonly owner: YalqenWindow,
    private readonly app: AppContext,
    private readonly material: () => WindowMaterial,
  ) {
    // TabManager is constructed next. Resolve the active session when a request is made.
    this.preconnector = new Preconnector((origin) => this.owner.tabs.activeSession().preconnect({ url: origin }));

    this.commandHost = {
      window: this.owner.window,
      onSubmit: (input, mode, engine) => {
        this.preconnector.cancel();
        if (!engine && !this.owner.isPrivate && app.extensionBridge.omniboxSubmit(input, mode === 'new-tab')) return;
        if (engine) {
          this.openInput(input, resolveSearchEngine(engine, null), mode === 'new-tab');
          return;
        }
        if (isDevCommandInput(input)) {
          const command = this.commandsFor(input)[0]?.commandId;
          if (command) this.runCommand(command);
          return;
        }
        this.openInput(input, null, mode === 'new-tab');
      },
      onDismiss: () => {
        this.preconnector.cancel();
        app.extensionBridge.omniboxCancel();
        if (!this.owner.tabs.focusActive()) this.owner.uiContents.focus();
      },
      onInput: (input) => {
        if (
          !this.owner.isPrivate &&
          app.extensionBridge.omniboxInput(input, (list) =>
            this.app.commandBar.showSuggestions(this.owner.window, input, list),
          )
        ) {
          this.preconnector.cancel();
          return;
        }
        if (isDevCommandInput(input)) {
          this.preconnector.cancel();
          this.app.commandBar.showSuggestions(this.owner.window, input, this.commandsFor(input));
          return;
        }
        this.preconnector.typed(input, app.searchEngine());
        const matches = suggest(input, {
          tabs: this.owner.tabs.suggestionTabs(),
          bookmarks: this.library.bookmarks.suggestions(),
          history: this.owner.tabs.activeIsPrivate ? EMPTY_HISTORY_INDEX : this.library.history.index(),
        });
        const show = () => {
          const answer = answerFor(input, app.exchangeRates.table(), getLocale());
          this.app.commandBar.showSuggestions(this.owner.window, input, answer ? [answer, ...matches] : matches);
        };
        show();
        if (conversionOf(input, getLocale()))
          void app.exchangeRates.refresh().then((loaded) => {
            if (loaded) show();
          });
      },
      onSwitchTab: (id) => this.owner.tabs.activate(id),
      onRunCommand: (id) => this.runCommand(id),
      onDragDownload: (id, contents) => app.runDownloadsCommand('drag', new URLSearchParams({ id }), contents),
      onSidebarMenu: (action) => {
        if (action.type === 'switch-tab') this.owner.tabs.activate(action.id);
        else if (action.type === 'switch-space' || action.type === 'open-space-menu') this.owner.handleAction(action);
        else if (action.type === 'open-link') this.owner.tabs.open(action.url);
        else if (action.type === 'download-action') this.runDownloadAction(action.id);
        else if (action.type === 'place-footer-item')
          this.app.updateSettings({
            sidebarFooterItems: placeSidebarFooterItem(
              this.app.settings.get().sidebarFooterItems,
              action.item,
              action.index,
            ),
          });
        else if (action.type === 'run-extension')
          this.owner.extensionActions.runExtension(action.id, this.sidebarMenuAnchor);
        else if (action.type === 'open-extension-menu')
          this.owner.extensionActions.openExtensionMenu(action.id, this.sidebarMenuAnchor);
        else if (action.type === 'pin-extension') this.owner.extensionActions.pinExtension(action.id);
        else if (action.type === 'open-chat')
          void this.owner.agentChat.open(action.id, false).finally(() => this.owner.openAgentPanel());
        else if (action.type === 'sidebar-command') this.runSidebarCommand(action.command);
      },
    };
  }

  get anchor(): AnchorRect {
    return this.sidebarMenuAnchor;
  }

  cancelPreconnect(): void {
    this.preconnector.cancel();
  }

  private get library(): ProfileData {
    return this.app.library(this.owner.tabs.activeSpaceId);
  }

  private commandsFor(input: string): AddressSuggestion[] {
    return matchCommands(input, browserCommands(this.owner, this.app), this.app.settings.get().shortcuts);
  }

  // The id comes from the command bar page: only a command this window offers now, or a developer command, runs.
  private runCommand(id: string): void {
    const command = browserCommands(this.owner, this.app).find((entry) => entry.id === id);
    if (!command && isDevCommandId(id)) {
      this.owner.runDevCommand(id);
      return;
    }
    if (!this.owner.tabs.focusActive()) this.owner.uiContents.focus();
    command?.run();
  }

  openAddress(): void {
    const url = this.owner.tabs.activeUrl;
    if (url === NEW_TAB_URL && this.focusNewTabSearch()) return;
    this.preconnector.opened(this.app.searchEngine());
    this.app.commandBar.open(this.commandHost, {
      placeholder: this.app.searchEngine().placeholder,
      mode: 'navigate',
      value:
        url === NEW_TAB_URL || url === 'about:blank' || url === this.app.extensionBridge.newTabOverride() ? '' : url,
      engines: SEARCH_ENGINES.map(({ id, label }) => ({ id, label })),
      material: this.material(),
      accent: this.owner.accent(),
      tint: this.owner.menuTint(),
      area: this.owner.pageBounds,
    });
    if (!this.owner.tabs.activeIsPrivate) setImmediate(() => this.library.history.index());
  }

  async openSidebarMenu(kind: SidebarMenuKind, anchor: AnchorRect, footer: AnchorRect | null): Promise<void> {
    const state = this.owner.state();
    const persistent = this.owner.profile !== 'private';
    this.sidebarMenuAnchor = anchor;
    this.sidebarMenuFooter = footer;
    const chats = kind === 'chats' ? await this.owner.agentChat.history().catch(() => []) : [];
    this.app.commandBar.open(this.commandHost, {
      placeholder: t('sidebarMenu.search'),
      mode: 'sidebar-menu',
      engines: [],
      material: this.material(),
      accent: this.owner.accent(),
      menu: {
        kind,
        anchor,
        tint: this.owner.menuTint(),
        // Pinned tabs already sit in the tiles above the list.
        tabs: state.tabs
          .filter((tab) => !tab.pinned)
          .map(({ id, title, url, faviconUrl }) => ({ id, title, url, faviconUrl })),
        spaces: state.spaces.map(({ id, name, icon }) => ({ id, name, icon, active: id === state.activeSpaceId })),
        chats,
        commands: [
          'history',
          'bookmarks',
          'downloads',
          'extensions',
          ...(state.activeTabId ? (['screenshot', 'zoom-in', 'zoom-out', 'zoom-reset'] as const) : []),
          'clean-tabs',
          'organize-tabs',
          ...(this.owner.tabs.canUndoOrganize ? (['undo-organize-tabs'] as const) : []),
          'settings',
          'profile',
          ...(state.spaces.length > 0 ? (['create-space', 'edit-space'] as const) : []),
          ...(persistent ? (['import-space', 'export-spaces', 'add-live-folder'] as const) : []),
          ...(kind === 'downloads' ? (['downloads-all', 'downloads-folder'] as const) : []),
          ...(kind === 'extensions' ? (['extensions-store', 'extensions-manage'] as const) : []),
        ],
        downloadsActive: state.downloads.active,
        zoom: state.zoom,
        ...(kind === 'tabs' ? this.sidebarMenuLinks() : { history: [], bookmarks: [] }),
        // Private windows show no pinned extensions, so their extension rows have nowhere to go.
        footer:
          footer && !(kind === 'extensions' && this.owner.isPrivate)
            ? { rect: footer, items: this.app.settings.get().sidebarFooterItems }
            : null,
        downloads:
          kind === 'downloads'
            ? this.app.downloads
                .list(this.app.spaceProfile(this.owner.tabs.activeSpaceId))
                .slice(0, SIDEBAR_MENU_LINKS)
                .map((entry) => ({ id: entry.id, filename: entry.filename, status: downloadStatus(entry) }))
            : [],
        extensions: kind === 'extensions' ? this.owner.extensionActions.menuRows() : [],
      },
    });
  }

  private sidebarMenuLinks(): Pick<SidebarMenu, 'history' | 'bookmarks'> {
    const store = this.owner.profile === 'private' ? null : this.library.history;
    const history = (store?.recentPages(SIDEBAR_MENU_LINKS) ?? []).map(({ url, title, faviconUrl }) => ({
      url,
      title,
      faviconUrl: faviconUrl ?? null,
    }));
    const bookmarks = this.library.bookmarks
      .bookmarks()
      .slice(0, SIDEBAR_MENU_LINKS)
      .map(({ url, title }) => ({ url, title, faviconUrl: store?.pageAt(url)?.faviconUrl ?? null }));
    return { history, bookmarks };
  }

  private runSidebarCommand(command: SidebarMenuCommand): void {
    if (command === 'downloads' || command === 'downloads-all' || command === 'downloads-folder') {
      const actions = this.app.downloadActions(this.owner);
      if (command === 'downloads-all') actions.showAll();
      else if (command === 'downloads-folder') actions.openFolder();
      else void this.openSidebarMenu('downloads', this.sidebarMenuAnchor, null);
      return;
    }
    if (command === 'extensions') {
      void this.openSidebarMenu('extensions', this.sidebarMenuAnchor, this.sidebarMenuFooter);
      return;
    }
    if (command === 'extensions-store' || command === 'extensions-manage') {
      if (command === 'extensions-store') this.owner.extensionActions.openStore();
      else this.owner.tabs.openSettings('extensions');
      return;
    }
    if (isZoomCommand(command)) {
      this.owner.tabs.zoom(command === 'zoom-in' ? 1 : command === 'zoom-out' ? -1 : 0);
      this.app.commandBar.updateZoom(this.owner.window, this.owner.tabs.state().zoom);
      return;
    }
    if (command === 'add-live-folder') {
      if (!this.owner.uiContents.isDestroyed()) this.owner.uiContents.send(IpcChannel.addLiveFolder);
      return;
    }
    const actions: Record<
      Exclude<
        SidebarMenuCommand,
        | 'add-live-folder'
        | 'downloads'
        | 'downloads-all'
        | 'downloads-folder'
        | 'extensions'
        | 'extensions-store'
        | 'extensions-manage'
        | 'zoom-in'
        | 'zoom-out'
        | 'zoom-reset'
      >,
      UiAction
    > = {
      history: { type: 'open-history' },
      bookmarks: { type: 'toggle-bookmarks-panel' },
      screenshot: { type: 'dev-command', id: 'full-page-screenshot' },
      'clean-tabs': { type: 'clean-tabs' },
      'organize-tabs': { type: 'organize-tabs' },
      'undo-organize-tabs': { type: 'undo-organize-tabs' },
      settings: { type: 'open-settings' },
      profile: { type: 'open-profile-menu' },
      'create-space': { type: 'create-space' },
      'edit-space': { type: 'open-space-menu', id: this.owner.tabs.activeSpaceId },
      'import-space': { type: 'import-space' },
      'export-spaces': { type: 'export-spaces' },
    };
    this.owner.handleAction(actions[command]);
  }

  private runDownloadAction(id: string): void {
    const entry = this.app.downloads.get(id);
    const command = entry && downloadCommands(entry)[0];
    if (command) (this.app.downloadActions(this.owner)[command[0]] as (id: string) => void)(id);
  }

  private focusNewTabSearch(): boolean {
    const contents = this.owner.tabs.activeContents();
    if (!contents || contents.isDestroyed()) return false;
    focusNewTabSearch(contents);
    return true;
  }

  openInput(input: string, engine: SearchEngine | null = null, newTab = false): void {
    const url = engine ? buildSearchUrl(engine, input.trim()) : resolveInput(input, this.app.searchEngine());
    if (newTab) this.owner.tabs.open(url);
    else this.owner.tabs.navigate(url);
    const prompt = chatgptPrompt(input, url);
    const contents = this.owner.tabs.activeContents();
    if (prompt && contents) sendChatgptPrompt(contents, prompt);
  }
}
