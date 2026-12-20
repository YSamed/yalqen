import { WebContentsView, type WebContents } from 'electron';
import { type PagePlacement, devToolsSizeAt } from './page-placement.js';
import { DOCK_SIDE_HOOK, dockSideFromMessage } from './devtools-dock.js';
import { liveContents, type Tab } from './tab.js';

interface DevToolsHost {
  window: Electron.BaseWindow;
  placement: PagePlacement;
  shown(): readonly Tab[];
  maybeFreeze(tab: Tab): void;
  changed(): void;
}

export class TabDevTools {
  constructor(private readonly host: DevToolsHost) {}

  open(tab: Tab | undefined): void {
    const contents = liveContents(tab);
    if (!tab || !contents) return;
    if (!tab.devTools) {
      const tools = new WebContentsView();
      tab.devTools = tools;
      contents.setDevToolsWebContents(tools.webContents);
      const gone = () => {
        if (tab.devTools === tools) this.ended(tab);
      };
      tools.webContents.once('destroyed', gone);
      tools.webContents.on('render-process-gone', gone);
      tools.webContents.on(
        'did-finish-load',
        () => void tools.webContents.executeJavaScript(DOCK_SIDE_HOOK).catch(() => undefined),
      );
      tools.webContents.on('console-message', (event) => this.devToolsDockChanged(event.message));
    }
    if (tab.devToolsShown) return;
    tab.devToolsShown = true;
    contents.openDevTools({ mode: this.host.placement.devToolsSide, activate: false });
    this.showDevTools(tab);
    this.host.changed();
  }

  close(tab: Tab | undefined): void {
    if (!tab?.devToolsShown) return;
    liveContents(tab)?.closeDevTools();
    // A closed frontend stays detached: reopening it shows empty panels, so the next open needs a new view.
    this.ended(tab);
  }

  resize(tab: Tab | undefined, position: number): void {
    if (!tab?.devToolsShown || !Number.isFinite(position)) return;
    const side = this.host.placement.devToolsSide;
    this.host.placement.devToolsSizes[side] = devToolsSizeAt(this.host.placement.area(tab), side, position);
    for (const shown of this.host.shown()) if (shown.view) void this.host.placement.place(shown, shown.view, true);
    this.host.changed();
  }

  private devToolsDockChanged(message: string): void {
    const side = dockSideFromMessage(message);
    if (!side || side === this.host.placement.devToolsSide) return;
    this.host.placement.devToolsSide = side;
    for (const shown of this.host.shown()) if (shown.view) void this.host.placement.place(shown, shown.view, true);
    this.host.changed();
  }

  ended(tab: Tab): void {
    if (!tab.devTools) return;
    const wasShown = tab.devToolsShown;
    this.destroy(tab);
    if (!wasShown || this.host.window.isDestroyed()) return;
    if (tab.view) void this.host.placement.place(tab, tab.view, true);
    this.host.maybeFreeze(tab);
    this.host.changed();
  }

  destroy(tab: Tab): void {
    const tools = tab.devTools;
    tab.devTools = null;
    tab.devToolsShown = false;
    if (!tools || this.host.window.isDestroyed()) return;
    this.host.window.contentView.removeChildView(tools);
    const contents = tools.webContents as WebContents | undefined;
    if (contents && !contents.isDestroyed()) contents.close();
  }

  private showDevTools(tab: Tab): void {
    if (!tab.devTools || !tab.view || !this.host.shown().includes(tab)) return;
    void this.host.placement.place(tab, tab.view, true);
    this.host.window.contentView.addChildView(tab.devTools);
  }

  openWhenReady(tab: Tab, view: WebContentsView): void {
    tab.devToolsOnLoad = false;
    const open = () => {
      if (tab.view === view) this.open(tab);
    };
    if (view.webContents.getURL()) setImmediate(open);
    else view.webContents.once('dom-ready', open);
  }
}
