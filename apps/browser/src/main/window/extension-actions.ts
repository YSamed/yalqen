import { Menu, dialog, type MenuItemConstructorOptions, type NativeImage, type WebContents } from 'electron';
import type { AnchorRect } from '../../shared/types.js';
import { STORE_HOME } from '../extensions/chrome-web-store.js';
import { t } from '../../shared/i18n.js';
import {
  actionTarget,
  extensionItems,
  extensionPinsMenuTemplate,
  extensionsMenuTemplate,
  ownItemsFirst,
  pinnedExtensionMenuTemplate,
  runAction,
} from '../extensions/action-menu.js';
import { pinExtensionFirst, toggleExtensionPin, type PinnedExtensionView } from '../../shared/extension-pins.js';
import type { SidebarMenu } from '../../shared/types.js';
import { withBadgeDot } from '../extensions/action-api.js';
import type { YalqenWindow } from './window.js';
import type { AppContext } from './window-context.js';

interface ActionsOwner extends Pick<YalqenWindow, 'window' | 'isPrivate' | 'isDeveloper' | 'sidePanelExtension'> {
  tabs: {
    activeContents(): WebContents | null;
    readonly activeUrl: string;
    open(url: string, options: { isPrivate: boolean }): unknown;
    openSettings(pane?: string): void;
  };
  /** The mini window has no side panel and no place for the site access question. */
  mini?: boolean;
}

export class ExtensionActions {
  private readonly iconUrls = new WeakMap<NativeImage, string>();

  constructor(
    private readonly owner: ActionsOwner,
    private readonly app: Pick<
      AppContext,
      'daily' | 'extensions' | 'extensionBridge' | 'extensionAccess' | 'extensionPopup' | 'settings' | 'updateSettings'
    >,
    private readonly anchor: () => AnchorRect,
  ) {}

  private toggleExtensionSidePanel(extensionId: string): void {
    this.app.extensionBridge.toggleSidePanel(extensionId, this.owner.window.id, this.owner.tabs.activeContents());
  }

  openExtensionAction(extensionId: string): void {
    const action = this.extensionActions().find((candidate) => candidate.id === extensionId);
    if (this.owner.isPrivate || !action) return;
    runAction(action, this.extensionActionHandlers(this.extensionActionAnchor()));
  }

  openExtensionActionPopup(url: string): void {
    if (!this.owner.isPrivate) this.openExtensionPopup(url, this.extensionActionAnchor());
  }

  private extensionActionAnchor(): AnchorRect {
    const { width } = this.owner.window.getContentBounds();
    const anchor = this.anchor();
    return anchor.width > 0 ? anchor : { x: width, y: 0, width: 0, height: 0 };
  }

  private extensionActions() {
    const tab = this.owner.tabs.activeContents();
    const bridge = this.app.extensionBridge;
    return this.app.extensions.actions().map((action) => {
      const state = action.id ? bridge.actionState(action.id, tab) : null;
      return {
        ...action,
        ...(state && { ...state, icon: withBadgeDot(state.icon ?? action.icon, state.badge, state.badgeColor) }),
        sidePanel: !this.owner.mini && action.id && bridge.sidePanelUrl(action.id, tab) ? action.id : null,
      };
    });
  }

  private extensionActionHandlers(anchor: AnchorRect) {
    return {
      openPopup: (url: string) => {
        this.app.extensionBridge.invoked(new URL(url).hostname, this.owner.tabs.activeContents());
        this.openExtensionPopup(url, anchor);
      },
      openOptions: (url: string) => this.owner.tabs.open(url, { isPrivate: false }),
      clickAction: (id: string) => this.app.extensionBridge.actionClicked(id, this.owner.tabs.activeContents()),
      toggleSidePanel: (id: string) => this.toggleExtensionSidePanel(id),
    };
  }

  private openExtensionPopup(url: string, anchor: AnchorRect): void {
    this.app.extensionPopup.open({
      window: this.owner.window,
      session: this.app.daily,
      url,
      anchor,
      onOpenUrl: (target) => this.owner.tabs.open(target, { isPrivate: false }),
    });
  }

  // Pinned extensions in pin order, skipping any that were removed or are not loaded.
  private pinnedExtensionActions() {
    const pins = this.app.settings.get().pinnedExtensions;
    if (this.owner.isPrivate || pins.length === 0) return [];
    const actions = this.extensionActions();
    return pins.flatMap((id) => actions.find((action) => action.id === id) ?? []);
  }

  pinnedExtensionViews(): PinnedExtensionView[] {
    return this.pinnedExtensionActions().map((action) => ({
      id: action.id!,
      title: action.title,
      icon: this.iconUrl(action.icon),
      badge: action.badge || null,
    }));
  }

  private iconUrl(icon: NativeImage | null): string | null {
    if (!icon || icon.isEmpty()) return null;
    const url = this.iconUrls.get(icon) ?? icon.toDataURL();
    this.iconUrls.set(icon, url);
    return url;
  }

  runPinnedExtension(id: string, anchor: AnchorRect): void {
    const action = this.pinnedExtensionActions().find((candidate) => candidate.id === id);
    if (action) runAction(action, this.extensionActionHandlers(anchor));
  }

  /** Only the sidebar knows how many pins fit in its row, so it names the rest. */
  openPinnedExtensionsMenu(ids: readonly unknown[], anchor: AnchorRect): void {
    const overflow = this.pinnedExtensionActions().filter((action) => ids.includes(action.id));
    if (overflow.length === 0) return;
    const handlers = this.extensionActionHandlers(anchor);
    Menu.buildFromTemplate(
      overflow.map((action) => ({
        label: action.badge ? `${action.title} (${action.badge})` : action.title,
        icon: action.icon ?? undefined,
        enabled: actionTarget(action) !== null,
        click: () => runAction(action, handlers),
      })),
    ).popup({ window: this.owner.window, x: Math.round(anchor.x + anchor.width + 4), y: Math.round(anchor.y) });
  }

  private toggleExtensionPin(id: string): void {
    this.app.updateSettings({ pinnedExtensions: toggleExtensionPin(this.app.settings.get().pinnedExtensions, id) });
  }

  pinExtension(id: string): void {
    if (this.owner.isPrivate) return;
    this.app.updateSettings({ pinnedExtensions: pinExtensionFirst(this.app.settings.get().pinnedExtensions, id) });
  }

  menuRows(): SidebarMenu['extensions'] {
    return this.extensionActions()
      .flatMap((action) =>
        action.id
          ? {
              id: action.id,
              title: action.badge ? `${action.title} (${action.badge})` : action.title,
              icon: this.iconUrl(action.icon),
              enabled: actionTarget(action) !== null,
            }
          : [],
      )
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  runExtension(id: string, anchor: AnchorRect): void {
    const action = this.extensionActions().find((candidate) => candidate.id === id);
    if (action) runAction(action, this.extensionActionHandlers(anchor));
  }

  openExtensionMenu(id: string, anchor: AnchorRect): void {
    const action = this.extensionActions().find((candidate) => candidate.id === id);
    if (!action) return;
    const [, ...extras] = extensionItems(action, this.menuHandlers(anchor));
    const pinned = this.app.settings.get().pinnedExtensions.includes(id);
    const pin = {
      label: t(pinned ? 'extensions.unpinFromSidebar' : 'extensions.pinToSidebar'),
      enabled: !this.owner.isPrivate,
      click: () => this.toggleExtensionPin(id),
    };
    Menu.buildFromTemplate(ownItemsFirst(this.ownItems(id), [pin, ...extras])).popup({ window: this.owner.window });
  }

  openStore(): void {
    this.owner.tabs.open(STORE_HOME, { isPrivate: false });
  }

  openExtensionPinsMenu(anchor: AnchorRect): void {
    if (this.owner.isPrivate) return;
    const template = extensionPinsMenuTemplate(
      this.extensionActions(),
      new Set(this.app.settings.get().pinnedExtensions),
      (id) => this.toggleExtensionPin(id),
    );
    Menu.buildFromTemplate(template).popup({
      window: this.owner.window,
      x: Math.round(anchor.x),
      y: Math.round(anchor.y + anchor.height + 4),
    });
  }

  openPinnedExtensionMenu(id: string, anchor: AnchorRect): void {
    const action = this.pinnedExtensionActions().find((candidate) => candidate.id === id);
    if (!action) return;
    const template = pinnedExtensionMenuTemplate(action, this.ownItems(id), {
      unpin: () => this.toggleExtensionPin(id),
      openOptions: (url) => this.owner.tabs.open(url, { isPrivate: false }),
    });
    Menu.buildFromTemplate(template).popup({
      window: this.owner.window,
      x: Math.round(anchor.x + anchor.width + 4),
      y: Math.round(anchor.y),
    });
  }

  private ownItems(id: string): MenuItemConstructorOptions[] {
    return this.app.extensionBridge.buttonItems(id, this.owner.tabs.activeContents());
  }

  private menuHandlers(anchor: AnchorRect) {
    return {
      ...this.extensionActionHandlers(anchor),
      sidePanelOpen: this.owner.sidePanelExtension,
      canRequestAccess:
        !this.owner.mini &&
        !this.owner.isPrivate &&
        !this.owner.isDeveloper &&
        /^https?:/.test(this.owner.tabs.activeUrl),
      requestAccess: (directory: string) => {
        const contents = this.owner.tabs.activeContents();
        const url = this.owner.tabs.activeUrl;
        if (!contents || contents.session !== this.app.daily || this.owner.isPrivate || this.owner.isDeveloper) return;
        void this.app.extensionAccess
          .requestSite(
            directory,
            url,
            this.owner.window,
            () =>
              !this.owner.window.isDestroyed() &&
              !contents.isDestroyed() &&
              this.owner.tabs.activeContents() === contents &&
              this.owner.tabs.activeUrl === url,
          )
          .then((error) => {
            if (error && !this.owner.window.isDestroyed())
              void dialog.showMessageBox(this.owner.window, { type: 'info', message: error });
          });
      },
      openStore: () => this.openStore(),
      manage: () => this.owner.tabs.openSettings('extensions'),
    };
  }

  openExtensionsMenu(anchor: AnchorRect): void {
    const template = extensionsMenuTemplate(this.extensionActions(), {
      ...this.menuHandlers(anchor),
      ownItems: (id) => this.ownItems(id),
    });
    Menu.buildFromTemplate(template).popup({
      window: this.owner.window,
      x: Math.round(anchor.x),
      y: Math.round(anchor.y + anchor.height + 4),
    });
  }
}
