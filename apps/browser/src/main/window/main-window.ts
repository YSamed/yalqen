import type { SavedWindow } from '../tabs/persistence.js';
import type { WindowOptions } from './window-context.js';

// A request for just another window, with nothing of its own to show.
export function isPlainWindow(options: WindowOptions): boolean {
  return Object.entries(options).every(([key, value]) => key === 'from' || value === undefined || value === false);
}

// The main window opens last, so it ends up in front. Sessions saved before there was one use the oldest window.
export function mainWindowLast(windows: readonly SavedWindow[]): SavedWindow[] {
  const regular = windows.filter((window) => !window.webAppId);
  const main = regular.find((window) => window.main === true) ?? regular[0];
  if (!main) return [...windows];
  return [...windows.filter((window) => window !== main), { ...main, main: true }];
}

// One regular window is the main one. When it closes while others stay open it waits here, with its tabs, and
// the next plain window that opens is this one again.
export class MainWindow<W> {
  private window: W | null = null;
  private closed: SavedWindow | null = null;
  private sharedPins: ReadonlySet<string> = new Set();

  // `openPins` has the links of the pinned tabs every window shares, or null when no open window shares them.
  constructor(private readonly openPins: () => ReadonlySet<string> | null) {}

  is(window: W): boolean {
    return this.window === window;
  }

  get canChoose(): boolean {
    return this.closed === null;
  }

  choose(window: W): void {
    if (this.canChoose) this.window = window;
  }

  opened(window: W, saved?: SavedWindow): void {
    if (saved?.main || (!this.window && !this.closed)) this.window = window;
  }

  closing(window: W, saved: SavedWindow): void {
    if (!this.is(window)) return;
    this.window = null;
    this.closed = { ...saved, main: true };
    const open = this.openPins();
    this.sharedPins = new Set(saved.tabs.flatMap(({ link }) => (link && open?.has(link) ? [link] : [])));
  }

  // A shared pin that was removed from the open windows in the meantime must not come back with this one.
  waiting(): SavedWindow | null {
    const open = this.closed && this.openPins();
    if (this.closed && open) {
      const tabs = this.closed.tabs.filter(({ link }) => !link || !this.sharedPins.has(link) || open.has(link));
      this.closed = { ...this.closed, tabs };
    }
    return this.closed;
  }

  take(): SavedWindow | null {
    const saved = this.waiting();
    this.closed = null;
    return saved;
  }

  forgetHistory(): void {
    if (!this.closed) return;
    this.closed = { ...this.closed, tabs: this.closed.tabs.map((tab) => ({ ...tab, history: null })) };
  }
}
