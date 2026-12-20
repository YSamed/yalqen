import type { MenuItemConstructorOptions, Session } from 'electron';
import { t } from '../../shared/i18n.js';
import type { ProfileKind, TabSnapshot } from '../../shared/types.js';
import { bookmarksMenuTemplate, type BookmarkStore } from '../library/bookmarks.js';
import { arcSidebarSources, chromiumProfiles, firefoxProfiles, historyImportMenu } from '../library/browser-import.js';
import type { CertificateExceptions } from '../privacy/certificates.js';
import { permissionOrigin, type PermissionStore } from '../privacy/permissions.js';
import { sharedDomain, siteCookies } from '../privacy/site-data.js';
import { siteInfoTemplate } from '../privacy/site-info.js';
import { darkChoice, darkChoicePatch } from '../library/boosts.js';
import { keepAwakePatch, keepsAwake } from '../tabs/keep-awake.js';
import type { TabManager } from '../tabs/tabs.js';
import type { SiteProtections } from '../privacy/site-protections.js';
import type { SettingsValues } from '../../shared/types.js';

interface TabMenuActions {
  togglePin(): void;
  toggleFavorite(): void;
  toggleMute(): void;
  discard(): void;
  close(): void;
  duplicate(): void;
  closeOthers(): void;
  closeRight(): void;
  closeSelected?(): void;
  splitWithActive?(): void;
  unsplit?(): void;
  splitSelected?(): void;
  moveToFolder?(name: string | null): void;
  moveToNewFolder?(): void;
  moveToNewWindow?(): void;
  muteSelected?(): void;
  pinSelected?(): void;
  discardSelected?(): void;
}

interface TabMenuAvailability {
  favorite: boolean;
  others: boolean;
  right: boolean;
  selected?: number;
  splitWithActive?: boolean;
  inSplit?: boolean;
  splitSelected?: boolean;
  folders?: string[];
}

interface FolderMenuActions {
  moveTo(parent: string | null): void;
  remove(): void;
}

export function folderMenuTemplate(
  folder: { parent: string | null },
  targets: string[],
  actions: FolderMenuActions,
): MenuItemConstructorOptions[] {
  return [
    ...(targets.length || folder.parent
      ? [
          {
            label: t('window.moveToFolder'),
            submenu: [
              ...(folder.parent ? [{ label: t('window.moveOutOfFolder'), click: () => actions.moveTo(null) }] : []),
              ...targets.map((name) => ({ label: name, click: () => actions.moveTo(name) })),
            ],
          },
        ]
      : []),
    { label: t('window.removeFolder'), click: actions.remove },
  ];
}

export function tabMenuTemplate(
  tab: TabSnapshot,
  isActive: boolean,
  actions: TabMenuActions,
  availability: TabMenuAvailability,
): MenuItemConstructorOptions[] {
  const template: MenuItemConstructorOptions[] = [];
  template.push({ label: t('window.duplicateTab'), click: actions.duplicate });
  if (actions.moveToNewWindow) template.push({ label: t('menu.moveTabToNewWindow'), click: actions.moveToNewWindow });
  if (tab.pinned || (!tab.isPrivate && /^https?:/.test(tab.url))) {
    template.push({ label: tab.pinned ? t('window.unpinTab') : t('window.pinTab'), click: actions.togglePin });
  }
  if (availability.favorite || (!tab.isPrivate && /^https?:/.test(tab.url))) {
    template.push({
      label: availability.favorite ? t('window.removeFavorite') : t('window.addFavorite'),
      click: actions.toggleFavorite,
    });
  }
  if (tab.audible || tab.muted) {
    template.push({ label: tab.muted ? t('window.unmuteTab') : t('window.muteTab'), click: actions.toggleMute });
  }
  if (actions.moveToFolder && actions.moveToNewFolder && availability.folders)
    template.push({
      label: t('window.moveToFolder'),
      submenu: [
        { label: t('window.newFolder'), click: actions.moveToNewFolder },
        ...(tab.group ? [{ label: t('window.moveOutOfFolder'), click: () => actions.moveToFolder!(null) }] : []),
        ...availability.folders.map((name) => ({ label: name, click: () => actions.moveToFolder!(name) })),
      ],
    });
  if (tab.live && !isActive) template.push({ label: t('window.unloadTab'), click: actions.discard });
  if (availability.inSplit) template.push({ label: t('window.exitSplitView'), click: actions.unsplit });
  else if (availability.splitWithActive)
    template.push({ label: t('window.openInSplitView'), click: actions.splitWithActive });
  if (template.length > 0) template.push({ type: 'separator' });
  template.push({ label: t('window.closeTab'), click: actions.close });
  template.push(
    { label: t('window.closeOtherTabs'), enabled: availability.others, click: actions.closeOthers },
    { label: t('window.closeTabsRight'), enabled: availability.right, click: actions.closeRight },
  );
  if ((availability.selected ?? 0) > 1)
    template.push(
      { type: 'separator' },
      { label: t('window.closeSelectedTabs', { count: availability.selected! }), click: actions.closeSelected },
      { label: t('window.muteSelectedTabs'), click: actions.muteSelected },
      { label: t('window.pinSelectedTabs'), click: actions.pinSelected },
      ...(actions.discardSelected ? [{ label: t('window.unloadSelectedTabs'), click: actions.discardSelected }] : []),
      ...(availability.splitSelected
        ? [{ label: t('window.splitSelectedTabs', { count: availability.selected! }), click: actions.splitSelected }]
        : []),
    );
  return template;
}

interface ProfileMenuActions {
  newWindow(): void;
  newPrivateWindow(): void;
  newPrivateTab(): void;
  newDeveloperWindow(): void;
  openSettings(): void;
}

const PROFILE_KINDS: { id: ProfileKind; label: Parameters<typeof t>[0] }[] = [
  { id: 'personal', label: 'tabPanel.profilePersonal' },
  { id: 'developer', label: 'tabPanel.profileDeveloper' },
  { id: 'private', label: 'tabPanel.profilePrivate' },
];

export function profileMenuTemplate(
  actions: ProfileMenuActions,
  persistent?: {
    currentId: string;
    profiles: { id: string; name: string }[];
    open(id: string): void;
    manage(): void;
  },
  kind?: { current: ProfileKind; switch(kind: ProfileKind): void },
): MenuItemConstructorOptions[] {
  return [
    { label: t('window.profileMenuTitle'), enabled: false },
    ...(persistent
      ? [
          ...persistent.profiles.map((profile) => ({
            label: profile.name,
            type: 'checkbox' as const,
            checked: profile.id === persistent.currentId,
            click: () => persistent.open(profile.id),
          })),
          { label: t('profiles.manage'), click: persistent.manage },
        ]
      : []),
    ...(kind
      ? [
          { type: 'separator' as const },
          ...PROFILE_KINDS.map((item) => ({
            label: t(item.label),
            type: 'radio' as const,
            checked: item.id === kind.current,
            click: () => kind.switch(item.id),
          })),
        ]
      : []),
    { type: 'separator' },
    { label: t('window.newWindow'), click: actions.newWindow },
    { label: t('window.newPrivateWindow'), click: actions.newPrivateWindow },
    { label: t('window.newPrivateTab'), click: actions.newPrivateTab },
    { label: t('window.newDeveloperWindow'), click: actions.newDeveloperWindow },
    { type: 'separator' },
    { label: t('window.settings'), click: actions.openSettings },
  ];
}

interface LibraryMenuActions {
  open(url: string): void;
  showAll(): void;
  importBookmarks(file?: string): void;
  importHistory(file?: string): void;
  exportBookmarks(): void;
}

export function libraryMenuTemplate(
  bookmarks: BookmarkStore,
  actions: LibraryMenuActions,
): MenuItemConstructorOptions[] {
  const firefox = firefoxProfiles();
  const template = bookmarksMenuTemplate(
    bookmarks.folders(),
    bookmarks.bookmarks(),
    { open: actions.open, showAll: actions.showAll, importFrom: actions.importBookmarks },
    [...chromiumProfiles('Bookmarks'), ...arcSidebarSources(), ...firefox],
  );
  template.push(
    { label: t('bookmarks.menuExport'), click: actions.exportBookmarks },
    historyImportMenu([...chromiumProfiles('History'), ...firefox], actions.importHistory),
  );
  return template;
}

interface SiteInfoHost {
  tabs: TabManager;
  permissions(browsing: Session, isPrivate: boolean): PermissionStore | null;
  session(isPrivate: boolean): Session;
  certificates: CertificateExceptions;
  clearSiteData(): void;
  showCertificateDetails?(): void;
  protections?: { preferences: SiteProtections; settings(): SettingsValues };
  dark?: { settings(): SettingsValues; update(patch: Partial<SettingsValues>): void };
  keepAwake?: { settings(): SettingsValues; update(patch: Partial<SettingsValues>): void };
}

export async function siteInfoMenu(host: SiteInfoHost): Promise<MenuItemConstructorOptions[] | null> {
  const { tabs } = host;
  const tab = tabs.snapshotFor();
  if (!tab) return null;
  const origin = permissionOrigin(tab.url);
  const browsing = host.session(tab.isPrivate);
  const store = host.permissions(browsing, tab.isPrivate);
  const [cookies, storage] = origin
    ? await Promise.all([
        browsing.cookies.get({}).then(
          (all) => siteCookies(all, new URL(origin).hostname),
          () => ({ own: [], shared: [] }),
        ),
        tabs.measureActiveStorage(),
      ])
    : [{ own: [], shared: [] }, null];
  if (tabs.activeTabId !== tab.id || tabs.snapshotFor()?.url !== tab.url) return null;
  return siteInfoTemplate(
    {
      url: tab.url,
      security: tab.security,
      protections:
        origin && host.protections
          ? {
              adBlocking:
                host.protections.settings().adBlocking &&
                !host.protections.preferences.isAllowed('adBlocking', tab.url, tab.isPrivate),
              blockThirdPartyCookies:
                host.protections.settings().blockThirdPartyCookies &&
                !host.protections.preferences.isAllowed('blockThirdPartyCookies', tab.url, tab.isPrivate),
              adBlockingEnabled: host.protections.settings().adBlocking,
              cookieBlockingEnabled: host.protections.settings().blockThirdPartyCookies,
            }
          : undefined,
      dark: origin && host.dark ? darkChoice(host.dark.settings(), tab.url) : undefined,
      keepAwake: origin && host.keepAwake ? keepsAwake(host.keepAwake.settings().keepAwakeSites, tab.url) : undefined,
      permissions: origin ? (store?.list(origin) ?? []) : [],
      data: origin
        ? {
            cookies: cookies.own.length,
            shared: cookies.shared.length
              ? { domain: sharedDomain(cookies.shared) ?? '', count: cookies.shared.length }
              : null,
            storage,
          }
        : undefined,
    },
    {
      showCertificateDetails: host.showCertificateDetails
        ? () => {
            if (tabs.activeTabId === tab.id && tabs.snapshotFor()?.url === tab.url) host.showCertificateDetails?.();
          }
        : undefined,
      setProtection: (kind, blocked) => {
        if (!host.protections || tabs.activeTabId !== tab.id || tabs.snapshotFor()?.url !== tab.url) return;
        host.protections.preferences.setAllowed(kind, tab.url, tab.isPrivate, !blocked);
        tabs.reload();
      },
      setDark: (choice) => {
        const patch = host.dark && darkChoicePatch(host.dark.settings(), tab.url, choice);
        if (patch) host.dark?.update(patch);
      },
      setKeepAwake: (awake) => {
        const sites = host.keepAwake && keepAwakePatch(host.keepAwake.settings().keepAwakeSites, tab.url, awake);
        if (sites) host.keepAwake?.update({ keepAwakeSites: sites });
      },
      setPermission: (kind, decision) => {
        if (origin) store?.set(origin, [kind], decision);
      },
      revokeCertificateException: () => {
        host.certificates.revoke(tab.url);
        void browsing.closeAllConnections().then(() => tabs.reload());
      },
      clearSiteData: host.clearSiteData,
    },
  );
}
