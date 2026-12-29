import type { WebContentsView } from 'electron';
import { NEW_TAB_URL } from '../../shared/types.js';
import type { Tab } from './tab.js';
import { edgeColor } from './page-color.js';

// Lets the page paint its top edge before the toolbar samples it.
const PAGE_COLOR_DELAYS_MS = [300, 1500];

export class PageColorSampler {
  constructor(
    private readonly width: () => number,
    private readonly changed: () => void,
    private readonly isShown: (tab: Tab) => boolean,
  ) {}

  samplePageColor(tab: Tab, view: WebContentsView): void {
    for (const delay of PAGE_COLOR_DELAYS_MS) this.samplePageColorAfter(tab, view, delay);
  }

  private samplePageColorAfter(tab: Tab, view: WebContentsView, delay: number): void {
    setTimeout(() => void this.capturePageColor(tab, view), delay);
  }

  private async capturePageColor(tab: Tab, view: WebContentsView): Promise<void> {
    // A page that loaded behind is read when its tab is shown, which happens to tabs without a color.
    if (!this.isShown(tab)) tab.pageColor = null;
    const color = await this.readPageColor(tab, view);
    if (color !== undefined) this.setPageColor(tab, color);
  }

  async readPageColor(tab: Tab, view: WebContentsView): Promise<string | null | undefined> {
    const contents = view.webContents;
    if (tab.view !== view || contents.isDestroyed() || tab.url === NEW_TAB_URL) return undefined;
    // Electron makes a page visible while it is captured, and the capture of a page never shown does not end: the page
    // would wait for frames that never come instead of building itself behind.
    if (!this.isShown(tab)) return undefined;
    const width = this.width();
    if (width <= 0) return undefined;
    // Without stayHidden, a capture tells a page in the background that it is visible.
    const image = await contents.capturePage({ x: 0, y: 0, width, height: 8 }, { stayHidden: true }).catch(() => null);
    if (!image || image.isEmpty() || tab.view !== view) return undefined;
    const size = image.getSize();
    const bitmap = image.toBitmap();
    const scale = Math.sqrt(bitmap.length / 4 / (size.width * size.height)) || 1;
    return edgeColor(bitmap, Math.round(size.width * scale), Math.round(size.height * scale));
  }

  setPageColor(tab: Tab, color: string | null): void {
    if (color === tab.pageColor) return;
    tab.pageColor = color;
    this.changed();
  }
}
