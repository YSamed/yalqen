import { dialog, type MessageBoxSyncOptions } from 'electron';
import { t } from '../../shared/i18n.js';
import { IpcChannel } from '../../shared/types.js';
import { isLiveFolderKind, LIVE_FOLDER_KINDS, liveFolderSource } from '../../shared/live-folders.js';
import { colorSwatch } from './menu-swatch.js';
import { shortcutAccelerator, type ShortcutId } from '../../shared/shortcuts.js';
import { spaceFileText } from '../library/workspaces.js';
import { DEFAULT_SPACE_ID, SPACE_ICONS, type SpaceView } from '../../shared/workspaces.js';
import type { PageNotice } from './page-notice.js';
import { exportSpaceWithDialog } from './import-dialogs.js';
import { folderMenuTemplate } from './window-menus.js';
import { ACCENT_COLORS, accentHex, type AccentColorId } from '../../shared/accent.js';
import { frameAccent, withAccent } from '../../shared/frame-theme.js';
import type { YalqenWindow } from './window.js';
import type { AppContext } from './window-context.js';

const LIVE_FOLDER_LABELS = {
  feed: 'liveFolders.kindFeed',
  releases: 'liveFolders.kindReleases',
  commits: 'liveFolders.kindCommits',
  tags: 'liveFolders.kindTags',
} as const;

export function defaultSpace(): SpaceView {
  return { id: DEFAULT_SPACE_ID, name: t('spaces.default'), icon: null };
}

export function deleteSpacePrompt(name: string): MessageBoxSyncOptions {
  return {
    type: 'question',
    message: t('spaces.deleteConfirm', { name }),
    detail: t('spaces.deleteDetail'),
    buttons: [t('spaces.cancel'), t('spaces.delete')],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
}

export class SpaceMenus {
  constructor(
    private readonly owner: Pick<
      YalqenWindow,
      'tabs' | 'window' | 'isPrivate' | 'webApp' | 'uiContents' | 'handleAction' | 'reportProblem'
    >,
    private readonly app: Pick<
      AppContext,
      | 'settings'
      | 'closedTabs'
      | 'workspaces'
      | 'spacesChanged'
      | 'updateSettings'
      | 'bookmarkTabs'
      | 'liveFolders'
      | 'liveFoldersChanged'
      | 'liveFolderRefresher'
    >,
    private readonly spaces: () => SpaceView[],
    private readonly notice: PageNotice,
    private readonly popup: (template: Electron.MenuItemConstructorOptions[]) => void,
  ) {}

  private spaceFileText(id: string): string | null {
    const live = this.owner.tabs.toSavedWindow(id);
    return this.app.workspaces.exportText(id, live.tabs.length ? live : null);
  }

  spaceFiles(): { name: string; text: string | null }[] {
    const main = defaultSpace();
    return [
      {
        name: main.name,
        text: spaceFileText({
          name: main.name,
          icon: null,
          isolated: false,
          isDefault: true,
          window: this.owner.tabs.toSavedWindow(main.id),
        }),
      },
      ...this.spaces().map(({ id, name }) => ({ name, text: this.spaceFileText(id) })),
    ];
  }

  createSpace(): void {
    const names = new Set(this.spaces().map((space) => space.name));
    let number = 1;
    while (names.has(t('spaces.newName', { number }))) number++;
    const id = this.app.workspaces.create(t('spaces.newName', { number }));
    if (!id) {
      this.notice.show([t('spaces.failed')]);
      return;
    }
    this.app.spacesChanged();
    this.owner.tabs.switchSpace(id);
  }

  private profileMenu(id: string): Electron.MenuItemConstructorOptions {
    const { workspaces } = this.app;
    const current = workspaces.profile(id);
    const names = new Map([defaultSpace(), ...this.spaces()].map((space) => [space.id, space.name]));
    const choose = (profile: string | null | 'new') => {
      if (workspaces.setProfile(id, profile)) this.app.spacesChanged();
    };
    return {
      label: t('spaces.profile'),
      submenu: [
        { label: t('spaces.defaultProfile'), type: 'radio', checked: current === null, click: () => choose(null) },
        ...workspaces.profiles().map((profile): Electron.MenuItemConstructorOptions => ({
          label: profile.spaceIds.map((spaceId) => names.get(spaceId) ?? '').join(', '),
          type: 'radio',
          checked: profile.id === current,
          click: () => choose(profile.id),
        })),
        { type: 'separator' },
        { label: t('spaces.newProfile'), click: () => choose('new') },
      ],
    };
  }

  private spaceIconMenu(space: SpaceView): Electron.MenuItemConstructorOptions {
    return {
      label: t('spaces.icon'),
      submenu: SPACE_ICONS.map((icon) => ({
        label: icon,
        type: 'radio',
        checked: icon === space.icon,
        click: () => {
          if (this.app.workspaces.setIcon(space.id, icon)) this.app.spacesChanged();
        },
      })),
    };
  }

  // Changes only the accent: a window color the user chose stays until they choose another.
  private setSpaceColor(space: SpaceView, color: AccentColorId): void {
    const { frameTheme, accentColor } = this.app.settings.get();
    const hex = accentHex(color);
    if (space.id === DEFAULT_SPACE_ID) {
      this.app.updateSettings({ accentColor: color, frameTheme: withAccent(frameTheme, accentHex(accentColor), hex) });
      return;
    }
    const current = space.theme ?? frameTheme;
    const theme = { ...withAccent(current, frameAccent(space.theme, accentHex(accentColor)), hex), accent: hex };
    if (this.app.workspaces.setTheme(space.id, theme)) this.app.spacesChanged();
  }

  private spaceEditMenu(space: SpaceView): Electron.MenuItemConstructorOptions[] {
    const color =
      space.id === DEFAULT_SPACE_ID
        ? accentHex(this.app.settings.get().accentColor)
        : frameAccent(space.theme, accentHex(this.app.settings.get().accentColor));
    const openProfile = () => this.owner.tabs.openSettings(`profiles#profile=${encodeURIComponent(space.id)}`);
    const own = space.id !== DEFAULT_SPACE_ID;
    return [
      ...ACCENT_COLORS.map(({ id, hex }): Electron.MenuItemConstructorOptions => ({
        label: t(`accent.${id}`),
        type: 'radio',
        checked: hex === color,
        icon: colorSwatch(hex),
        click: () => this.setSpaceColor(space, id),
      })),
      { type: 'separator' },
      ...(own ? [this.spaceIconMenu(space)] : []),
      { label: t('sidebarContext.rename'), enabled: own, click: openProfile },
      { label: t('sidebarContext.profileSettings'), click: openProfile },
    ];
  }

  openSidebarContextMenu(): void {
    const tabs = this.owner.tabs;
    const { shortcuts, panelCollapsed } = this.app.settings.get();
    const shortcut = (id: ShortcutId) => ({
      accelerator: shortcutAccelerator(id, shortcuts),
      registerAccelerator: false,
    });
    const persistent = !this.owner.isPrivate && !this.owner.webApp;
    const space = persistent
      ? [defaultSpace(), ...this.spaces()].find(({ id }) => id === tabs.activeSpaceId)
      : undefined;
    const open = tabs.state().tabs.filter((tab) => !tab.pinned);
    const separator = { type: 'separator' } as const;
    this.popup([
      { label: t('menu.newTab'), ...shortcut('newTab'), click: () => this.owner.handleAction({ type: 'new-tab' }) },
      {
        label: t('menu.reopenClosedTab'),
        ...shortcut('reopenClosedTab'),
        enabled: persistent && this.app.closedTabs.length > 0,
        click: () => tabs.reopenClosed(),
      },
      separator,
      {
        label: t('sidebarContext.newGroup'),
        enabled: tabs.activeTabId !== null,
        click: () => {
          if (tabs.activeTabId) tabs.setTabGroup(tabs.activeTabId, tabs.newGroupName(t('window.newFolderName')));
        },
      },
      ...(persistent
        ? [
            {
              label: t('sidebarContext.newLiveGroup'),
              submenu: LIVE_FOLDER_KINDS.map((kind) => ({
                label: t(LIVE_FOLDER_LABELS[kind]),
                click: () => {
                  if (!this.owner.uiContents.isDestroyed()) this.owner.uiContents.send(IpcChannel.addLiveFolder, kind);
                },
              })),
            },
          ]
        : []),
      separator,
      ...(space
        ? [
            { label: t('spaces.theme'), submenu: this.spaceEditMenu(space) },
            { label: t('sidebarContext.newProfile'), click: () => this.createSpace() },
            separator,
          ]
        : []),
      {
        label: t('sidebarContext.bookmarkAll'),
        enabled: persistent && open.length > 0,
        click: () =>
          this.app.bookmarkTabs(
            open.map(({ url, title }) => ({ url, title })),
            this.owner.tabs.activeSpaceId,
          ),
      },
      separator,
      {
        label: t('sidebarContext.showTabs'),
        type: 'checkbox',
        checked: !panelCollapsed,
        ...shortcut('togglePanel'),
        click: () => this.owner.handleAction({ type: 'toggle-panel' }),
      },
      separator,
      {
        label: t('sidebarContext.closeAll'),
        enabled: open.length > 0,
        click: () => {
          for (const tab of open) tabs.close(tab.id);
        },
      },
      separator,
      { label: t('menu.reportProblem'), click: () => this.owner.reportProblem() },
    ]);
  }

  openSpaceMenu(id: string): void {
    if (id === DEFAULT_SPACE_ID) {
      if (this.spaces().length > 0) this.popup([this.profileMenu(id)]);
      return;
    }
    const space = this.spaces().find((item) => item.id === id);
    if (!space) return;
    this.popup([
      this.spaceIconMenu(space),
      {
        label: t('spaces.theme'),
        click: () => this.owner.tabs.openSettings(`profiles#profile=${encodeURIComponent(id)}`),
      },
      this.profileMenu(id),
      {
        label: t('spaces.export'),
        click: () => {
          void exportSpaceWithDialog(this.owner.window, space.name, this.spaceFileText(id));
        },
      },
      {
        label: t('spaces.delete'),
        click: () => {
          const confirmed = dialog.showMessageBoxSync(this.owner.window, deleteSpacePrompt(space.name)) === 1;
          if (confirmed && this.app.workspaces.remove(id)) this.app.spacesChanged();
        },
      },
    ]);
  }

  openFolderMenu(name: string): void {
    const tabs = this.owner.tabs;
    const folder = tabs.groupView().find((group) => group.name === name);
    if (!folder) return;
    this.popup(
      folderMenuTemplate(folder, tabs.groupTargets(name), {
        moveTo: (parent) => tabs.moveGroup(name, parent),
        remove: () => tabs.removeGroup(name),
      }),
    );
  }

  addLiveFolder(kind: unknown, input: unknown): void {
    const source = isLiveFolderKind(kind) ? liveFolderSource(kind, input) : null;
    const id = this.owner.isPrivate || !source ? null : this.app.liveFolders.add(source);
    if (!id) {
      this.notice.show([t('liveFolders.failed')]);
      return;
    }
    this.app.liveFoldersChanged();
    void this.app.liveFolderRefresher.refresh([id]);
  }

  openLiveFolderMenu(id: string): void {
    if (this.owner.isPrivate) return;
    const store = this.app.liveFolders;
    this.popup([
      { label: t('liveFolders.refresh'), click: () => void this.app.liveFolderRefresher.refresh([id]) },
      {
        label: t('liveFolders.markRead'),
        click: () => store.readAll(id) && this.app.liveFoldersChanged(),
      },
      { type: 'separator' },
      { label: t('liveFolders.remove'), click: () => store.remove(id) && this.app.liveFoldersChanged() },
    ]);
  }
}
