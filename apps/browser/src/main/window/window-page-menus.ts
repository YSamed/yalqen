import { clipboard } from 'electron';
import { t } from '../../shared/i18n.js';
import type { AnchorRect, TabId, TabSnapshot } from '../../shared/types.js';
import { modeFlags } from '../../shared/tab-modes.js';
import { contextMenuTemplate } from './context-menu.js';
import { canViewSource, type AddressFormat } from '../devtools/page-export.js';
import { showCertificateDetails } from '../privacy/certificate-details.js';
import { siteInfoMenu, tabMenuTemplate } from './window-menus.js';
import { passwordOrigin } from '../privacy/passwords.js';
import { buildSearchUrl } from '../address-bar/search.js';
import { MAX_SPLIT_PANES } from '../tabs/tab-splits.js';
import type { AppContext } from './window-context.js';
import type { YalqenWindow } from './window.js';

interface MenuActions {
  popup(template: Electron.MenuItemConstructorOptions[]): void;
  peekLink(url: string, isPrivate: boolean, developer: boolean): void;
  copyAddress(format: AddressFormat, page: { url: string; title: string }): void;
}

export class WindowPageMenus {
  constructor(
    private readonly owner: YalqenWindow,
    private readonly app: AppContext,
    private readonly actions: MenuActions,
  ) {}

  async openSiteInfo(anchor: AnchorRect | null): Promise<void> {
    const template = await siteInfoMenu({
      tabs: this.owner.tabs,
      permissions: (browsing, isPrivate) => this.app.permissionsFor(browsing, isPrivate),
      session: () => this.owner.tabs.activeSession(),
      certificates: this.app.certificates,
      protections:
        this.owner.isDeveloper || this.owner.tabs.activeMode === 'developer'
          ? undefined
          : {
              preferences: this.app.siteProtections,
              settings: () => this.app.settings.get(),
              blockedHosts: () => {
                const contents = this.owner.tabs.activeContents();
                return contents ? this.app.blockedRequests.on(contents) : [];
              },
            },
      dark:
        this.owner.isPrivate || this.owner.isDeveloper
          ? undefined
          : { settings: () => this.app.settings.get(), update: (patch) => this.app.updateSettings(patch) },
      keepAwake:
        this.owner.isPrivate || this.owner.isDeveloper
          ? undefined
          : { settings: () => this.app.settings.get(), update: (patch) => this.app.updateSettings(patch) },
      showCertificateDetails: () => {
        const id = this.owner.tabs.activeTabId;
        const url = this.owner.tabs.activeUrl;
        const current = () => this.owner.tabs.activeTabId === id && this.owner.tabs.activeUrl === url;
        void showCertificateDetails(this.owner.window, url, this.owner.tabs.certificateChain(), current);
      },
      clearSiteData: () => this.owner.runDevCommand('clear-site-data'),
    });
    if (!template || this.owner.window.isDestroyed()) return;
    if (!anchor || !this.app.sitePrompts.menu(this.owner.tabs.activeContents(), anchor, template))
      this.actions.popup(template);
  }

  openTabMenu(id: TabId): void {
    const tabs = this.owner.tabs;
    const tab = tabs.snapshotFor(id);
    if (!tab) return;
    this.actions.popup(
      tabMenuTemplate(
        tab,
        tabs.isShown(id),
        {
          togglePin: () => tabs.togglePin(id),
          toggleFavorite: () => this.toggleFavorite(tab.url, tab.title, tab.faviconUrl),
          installApp: this.canInstall(tab)
            ? () => {
                tabs.activate(id);
                this.app.installWebApp(this.owner);
              }
            : undefined,
          toggleMute: () => tabs.toggleMute(id),
          discard: () => tabs.discard(id),
          close: () => tabs.close(id),
          duplicate: () => {
            tabs.duplicate(id);
          },
          closeOthers: () => {
            void tabs.closeRelated(id, 'others');
          },
          closeRight: () => {
            void tabs.closeRelated(id, 'right');
          },
          closeSelected: () => {
            void tabs.closeSelected();
          },
          muteSelected: () => tabs.toggleSelectedMute(),
          pinSelected: () => tabs.toggleSelectedPin(),
          discardSelected: () => tabs.discardSelected(),
          splitWithActive: () => tabs.splitWithActive(id),
          unsplit: () => tabs.unsplit(id),
          splitSelected: () => tabs.splitSelected(),
          moveToFolder: (name) => tabs.setTabGroup(id, name),
          moveToNewFolder: () => tabs.setTabGroup(id, tabs.newGroupName(t('window.newFolderName'))),
          moveToNewWindow: this.owner.canTearOff(id) ? () => this.owner.moveTabToNewWindow(id) : undefined,
        },
        {
          favorite: !this.owner.isPrivate && this.app.favorites.has(tab.url),
          others: tabs.canCloseRelated(id, 'others'),
          right: tabs.canCloseRelated(id, 'right'),
          selected: tabs.selectedTabIds.includes(id) ? tabs.selectedTabIds.length : 0,
          splitWithActive: tabs.canSplitWithActive(id),
          inSplit: tabs.splitTabIds.includes(id),
          splitSelected: tabs.selectedTabIds.includes(id) && tabs.selectedTabIds.length <= MAX_SPLIT_PANES,
          folders: tabs.groupView().flatMap((group) => (group.name === tab.group ? [] : [group.name])),
        },
      ),
    );
  }

  // An app opens in the shared session, so a tab that keeps its data elsewhere cannot become one.
  private canInstall(tab: TabSnapshot): boolean {
    const { isPrivate, isDeveloper, webApp, tabs } = this.owner;
    return (
      !(isPrivate || isDeveloper || webApp || tab.isPrivate || tab.developer) &&
      tab.live &&
      passwordOrigin(tab.url) !== null &&
      !this.app.certificates.hasException(tab.url) &&
      this.app.spaceProfile(tabs.activeSpaceId) === null
    );
  }

  toggleFavorite(url: string, title = url, faviconUrl: string | null = null): void {
    if (this.owner.isPrivate || this.owner.webApp) return;
    if (this.app.favorites.toggle({ url, title, faviconUrl })) this.app.favoritesChanged();
  }

  showContextMenu(contents: Electron.WebContents, params: Electron.ContextMenuParams): void {
    const tabs = this.owner.tabs;
    const history = contents.navigationHistory;
    const mode = modeFlags(tabs.modeOfContents(contents));
    const translation = tabs.snapshotFor()?.translation;
    if (params.selectionText.trim() && !params.isEditable) tabs.warmSelectionTranslation();
    const template = contextMenuTemplate(params, {
      translation:
        translation?.available && translation.status !== 'translating'
          ? {
              label: translation.status === 'translated' ? t('window.showOriginalPage') : t('window.translatePage'),
              run: () => tabs.toggleTranslation(),
            }
          : undefined,
      translateSelection: tabs.canTranslateSelection() ? () => tabs.translateSelection(contents) : undefined,
      canGoBack: history.canGoBack(),
      canGoForward: history.canGoForward(),
      canViewSource: canViewSource(contents.getURL()),
      openInNewTab: (url) => tabs.open(url, { activate: false, ...mode }),
      openInNewWindow: (url) =>
        this.app.openWindow({
          url,
          isPrivate: mode.isPrivate,
          developer: mode.developer || (this.owner.isDeveloper && !mode.isPrivate),
          from: this.owner,
        }),
      peekLink: (url) => this.actions.peekLink(url, mode.isPrivate, mode.developer),
      copyText: (text) => clipboard.writeText(text),
      copyImage: () => contents.copyImageAt(params.x, params.y),
      download: (url) => contents.downloadURL(url),
      search: (text) => tabs.open(buildSearchUrl(this.app.searchEngine(), text), mode),
      goBack: () => history.goBack(),
      goForward: () => history.goForward(),
      reload: () => contents.reload(),
      inspect: () => this.owner.tabs.inspect(contents, params.x, params.y),
      print: () => this.owner.print(contents),
      fullPageScreenshot: () => void this.owner.saveScreenshot(true),
      viewSource: () => {
        if (canViewSource(contents.getURL())) tabs.open(`view-source:${contents.getURL()}`, mode);
      },
      copyAddress: (format) => this.actions.copyAddress(format, { url: contents.getURL(), title: contents.getTitle() }),
      replaceMisspelling: (word) => contents.replaceMisspelling(word),
      addToDictionary: (word) => contents.session.addWordToSpellCheckerDictionary(word),
      extensionItems: this.app.extensionBridge.menuItems(contents, params),
    });
    this.actions.popup(template);
  }
}
