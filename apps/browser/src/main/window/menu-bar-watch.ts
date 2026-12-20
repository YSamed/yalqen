import { type BaseWindow, screen } from 'electron';
import { IS_MAC } from '../platform.js';
import { menuBarEdge } from './fullscreen-titlebar.js';
import { RESTING_SLIDE, slideMenuBar } from './menu-bar-slide.js';

// Polled at frame rate so the content follows the menu bar while it slides.
const MENU_BAR_POLL_MS = 16;

export class MenuBarWatch {
  private menuBarHeight = 0;
  private menuBarSlide = RESTING_SLIDE;
  private menuBarInset = 0;
  private menuBarTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly window: BaseWindow,
    private readonly applyLayout: () => void,
  ) {}

  get inset(): number {
    return this.menuBarInset;
  }

  // Full screen hides the menu bar and drops it from the work area, so measure it beforehand.
  rememberHeight(): void {
    if (!IS_MAC || this.window.isDestroyed() || this.window.isFullScreen()) return;
    const display = screen.getDisplayMatching(this.window.getBounds());
    const height = display.workArea.y - display.bounds.y;
    if (height > 0) this.menuBarHeight = height;
  }

  // How far the window slides when the menu bar is down; a notched display already keeps it above the window.
  private menuBarGoal(edge: number | null): number {
    const bounds = this.window.getBounds();
    const covered = bounds.y - screen.getDisplayMatching(bounds).bounds.y;
    return Math.max(0, this.menuBarHeight - covered, edge ?? 0);
  }

  watch(): void {
    // Not gated on focus: the screenshot tool takes focus while the menu bar is still down.
    if (!IS_MAC || this.window.isDestroyed() || !this.window.isFullScreen() || this.window.isMinimized()) {
      this.stop();
      return;
    }
    this.menuBarTimer ??= setInterval(() => {
      if (this.window.isDestroyed()) return this.stop();
      const edge = menuBarEdge(this.window);
      this.menuBarSlide = slideMenuBar(this.menuBarSlide, edge, this.menuBarGoal(edge));
      const inset = Math.round(this.menuBarSlide.inset);
      if (inset === this.menuBarInset) return;
      this.menuBarInset = inset;
      this.applyLayout();
    }, MENU_BAR_POLL_MS);
  }

  stop(): void {
    if (this.menuBarTimer) clearInterval(this.menuBarTimer);
    this.menuBarTimer = null;
    this.menuBarSlide = RESTING_SLIDE;
    if (this.menuBarInset === 0) return;
    this.menuBarInset = 0;
    if (!this.window.isDestroyed()) this.applyLayout();
  }
}
