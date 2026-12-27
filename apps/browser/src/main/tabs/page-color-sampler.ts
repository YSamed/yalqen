import type { BaseWindow, WebContentsView } from 'electron';
import { NEW_TAB_URL, type TabId } from '../../shared/types.js';
import type { Tab } from './tab.js';
import { edgeColor } from './page-color.js';

// Lets the page paint its top edge before the toolbar samples it.
const PAGE_COLOR_DELAYS_MS = [300, 1500];
const PAGE_COLOR_RECHECK_MS = 3000;

export class PageColorSampler {
  private pageColorCandidate: { tabId: TabId; color: string | null } | null = null;
  private pageColorRecheck: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly width: () => number,
    private readonly changed: () => void,
    private readonly window: () => BaseWindow,
    private readonly active: () => Tab | undefined,
  ) {}

  samplePageColor(tab: Tab, view: WebContentsView): void {
    this.startPageColorRecheck();
    for (const delay of PAGE_COLOR_DELAYS_MS) this.samplePageColorAfter(tab, view, delay);
  }

  stopRecheck(): void {
    clearInterval(this.pageColorRecheck ?? undefined);
    this.pageColorRecheck = null;
  }

  private samplePageColorAfter(tab: Tab, view: WebContentsView, delay: number): void {
    setTimeout(() => void this.capturePageColor(tab, view), delay);
  }

  private async capturePageColor(tab: Tab, view: WebContentsView): Promise<void> {
    const color = await this.readPageColor(tab, view);
    if (color !== undefined) this.setPageColor(tab, color);
  }

  async readPageColor(tab: Tab, view: WebContentsView): Promise<string | null | undefined> {
    const contents = view.webContents;
    if (tab.view !== view || contents.isDestroyed() || tab.url === NEW_TAB_URL) return undefined;
    const width = this.width();
    if (width <= 0) return undefined;
    // Without stayHidden, a capture tells a page in the background that it is visible.
    const image = await contents.capturePage({ x: 0, y: 0, width, height: 4 }, { stayHidden: true }).catch(() => null);
    if (!image || image.isEmpty() || tab.view !== view) return undefined;
    const size = image.getSize();
    const bitmap = image.toBitmap();
    const scale = Math.sqrt(bitmap.length / 4 / (size.width * size.height)) || 1;
    return edgeColor(bitmap, Math.round(size.width * scale), Math.round(size.height * scale));
  }

  // Starts with the first page sampled and stops with the window's tabs; it never keeps the app running on its own.
  private startPageColorRecheck(): void {
    if (this.pageColorRecheck) return;
    this.pageColorRecheck = setInterval(() => void this.recheckPageColor(), PAGE_COLOR_RECHECK_MS);
    this.pageColorRecheck.unref();
  }

  // Pages repaint their top on their own later (a video loading, a header changing), so the active tab is read again
  // now and then. A new color must show in two reads in a row, so a passing repaint does not flicker the toolbar.
  private async recheckPageColor(): Promise<void> {
    const window = this.window();
    if (window.isDestroyed() || !window.isVisible() || window.isMinimized()) return;
    const tab = this.active();
    if (!tab?.view || tab.loading) return;
    const color = await this.readPageColor(tab, tab.view);
    if (color === undefined || tab !== this.active()) return;
    const seen = this.pageColorCandidate;
    this.pageColorCandidate = color === tab.pageColor ? null : { tabId: tab.id, color };
    if (seen?.tabId === tab.id && seen.color === color && color !== tab.pageColor) {
      this.pageColorCandidate = null;
      this.setPageColor(tab, color);
    }
  }

  setPageColor(tab: Tab, color: string | null): void {
    if (color === tab.pageColor) return;
    tab.pageColor = color;
    this.changed();
  }
}
