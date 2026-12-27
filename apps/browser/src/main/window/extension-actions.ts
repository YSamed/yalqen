import { Menu, dialog, type WebContents } from 'electron';
import type { AnchorRect } from '../../shared/types.js';
import { STORE_HOME } from '../extensions/chrome-web-store.js';
import { extensionsMenuTemplate, runAction } from '../extensions/action-menu.js';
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
  constructor(
    private readonly owner: ActionsOwner,
    private readonly app: Pick<
      AppContext,
      'daily' | 'extensions' | 'extensionBridge' | 'extensionAccess' | 'extensionPopup'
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
        sidePanelOnAction: action.id ? bridge.opensSidePanelOnAction(action.id) : false,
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

  openExtensionsMenu(anchor: AnchorRect): void {
    const openTab = (url: string) => this.owner.tabs.open(url, { isPrivate: false });
    const template = extensionsMenuTemplate(this.extensionActions(), {
      ...this.extensionActionHandlers(anchor),
      sidePanelOpen: this.owner.sidePanelExtension,
      canRequestAccess:
        !this.owner.mini &&
        !this.owner.isPrivate &&
        !this.owner.isDeveloper &&
        /^https?:/.test(this.owner.tabs.activeUrl),
      requestAccess: (directory) => {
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
      openStore: () => openTab(STORE_HOME),
      manage: () => this.owner.tabs.openSettings('extensions'),
    });
    Menu.buildFromTemplate(template).popup({
      window: this.owner.window,
      x: Math.round(anchor.x),
      y: Math.round(anchor.y + anchor.height + 4),
    });
  }
}
