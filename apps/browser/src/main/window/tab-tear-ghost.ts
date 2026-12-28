import {
  app,
  BrowserWindow,
  screen,
  systemPreferences,
  type BaseWindow,
  type Display,
  type NativeImage,
  type Rectangle,
} from 'electron';
import { ghostSize, GHOST_INSET, type Point } from '../../shared/tab-tear-off.js';
import type { TooltipTheme } from '../../shared/tooltip.js';
import { closeWhenIdle } from './overlay-view.js';
import { GHOST_LAND_MS, GHOST_LEAVE_MS, GHOST_OPEN_MS, GHOST_PAGE, GHOST_SETTLE_MS } from './tab-ghost-page.js';

const FOLLOW_MS = 8;
const LAND_TIMEOUT_MS = 2000;
// Wide enough to stay readable while the picture grows into the new window.
const SNAPSHOT_WIDTH = 1280;
// Leaving the sidebar again within a few seconds reuses the snapshot instead of encoding a new one on the main thread.
const SNAPSHOT_REUSE_MS = 5000;

export interface CarriedTab {
  id: string;
  title: string;
  icon: string | null;
  photograph: () => Promise<NativeImage | null>;
  theme: TooltipTheme;
  /** The row the tab was lifted from, on the screen, and where in it the pointer holds it. */
  row: Rectangle;
  grab: Point;
}

interface Layer {
  window: BrowserWindow;
  origin: Point;
  ready: Promise<void>;
}

type Call = [name: string, argument?: unknown];

// Wayland does not let an app place its windows, so the tab could not follow the cursor there.
export function canFollowCursor(
  platform: NodeJS.Platform = process.platform,
  session = process.env.XDG_SESSION_TYPE,
  ozone = app.commandLine.getSwitchValue('ozone-platform'),
): boolean {
  return platform !== 'linux' || ozone === 'x11' || (session !== 'wayland' && ozone !== 'wayland');
}

const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function local({ x, y }: Point, origin: Point): Point {
  return { x: x - origin.x, y: y - origin.y };
}

// The dragged tab once it leaves the sidebar: a small copy of its row that follows the cursor over the page, opens into
// a picture of the new window outside this one, and grows into that window on release.
//
// It is drawn in still, see-through windows that cover one display each. Moving a window to the cursor instead ties the
// motion to a main process timer, which Windows runs about every 30 ms and which stops while a new window opens.
export class TabTearGhost {
  private layers: Layer[] = [];
  private displays = '';
  private timer: NodeJS.Timeout | null = null;
  private idle: NodeJS.Timeout | null = null;
  private token = 0;
  private phase: 'idle' | 'carried' | 'leaving' = 'idle';
  private pictured = false;
  private source: { width: number; height: number } | null = null;
  private taken: () => boolean = () => false;
  private grab: Point = { x: 0, y: 0 };
  private snapshot: { id: string; at: number; image: string } | null = null;

  get carrying(): boolean {
    return this.phase === 'carried';
  }

  carry({ id, title, icon, photograph, theme, row, grab }: CarriedTab): void {
    const token = ++this.token;
    this.phase = 'carried';
    this.pictured = false;
    this.source = null;
    this.grab = grab;
    if (this.idle) clearTimeout(this.idle);
    this.cover();
    const calm = reducedMotion();
    const { width, height } = row;
    this.draw((origin) => ['carry', { title, icon, theme, width, height, grab, calm, from: local(row, origin) }]);
    this.follow();
    for (const { window, ready } of this.layers) {
      void ready.then(() => {
        if (token === this.token && !window.isDestroyed()) window.showInactive();
      });
    }
    this.timer ??= setInterval(() => this.follow(), FOLLOW_MS);
    void this.snapshotOf(id, photograph).then((image) => {
      if (image && token === this.token) this.draw(() => ['shot', image]);
    });
  }

  // Opens the picture of the window the tab would get, shaped like `source`; null folds it back into the tab, and so does
  // the cursor over a window that takes the tab itself.
  picture(source: { width: number; height: number } | null, taken: () => boolean = () => false): void {
    if (this.phase !== 'carried') return;
    this.source = source;
    this.taken = taken;
    this.turn();
  }

  private turn(): void {
    const size = this.source && !this.taken() ? this.source : null;
    if (this.pictured === (size !== null)) return;
    this.pictured = size !== null;
    this.draw(() => (size ? ['open', ghostSize(size)] : ['fold']));
  }

  // The top left of the picture, where a window dropped now should open; null when no picture is showing.
  origin(): Point | null {
    if (this.phase !== 'carried' || !this.pictured) return null;
    const { x, y } = screen.getCursorScreenPoint();
    return { x: x - this.grab.x - GHOST_INSET, y: y - this.grab.y - GHOST_INSET };
  }

  // Grows the picture to where the new window will be. Called before that window opens, which keeps the main process
  // busy for a moment, so the motion starts right on release.
  land(target: Rectangle): void {
    if (this.phase !== 'carried' || !this.pictured) return this.hide();
    this.stopFollowing();
    this.phase = 'leaving';
    this.draw((origin) => ['land', { ...target, ...local(target, origin) }]);
  }

  // Gives way to `opened` once it is on screen.
  uncover(opened: BaseWindow): void {
    if (this.phase !== 'leaving') return;
    const token = this.token;
    const visible = opened.isVisible()
      ? Promise.resolve()
      : new Promise<void>((resolve) => opened.once('show', () => resolve()));
    void Promise.race([Promise.all([visible, later(GHOST_LAND_MS)]), later(LAND_TIMEOUT_MS)]).then(() => {
      if (token === this.token) this.finish(GHOST_LEAVE_MS, () => ['leave']);
    });
  }

  // The tab was let go inside the window: it glides into `to`, or fades where it is. When its page `opens` there, a cover
  // hides the page's first frames and dissolves.
  settle(to: Rectangle | null = null, opens = false): void {
    if (this.phase !== 'carried') return;
    this.stopFollowing();
    this.finish(opens ? GHOST_OPEN_MS : GHOST_SETTLE_MS, (origin) => [
      'settle',
      to && { ...to, ...local(to, origin), opens },
    ]);
  }

  hide(): void {
    this.reset();
    this.draw(() => ['clear']);
    for (const { window } of this.layers) if (!window.isDestroyed()) window.hide();
    if (this.layers.length > 0) this.idle = closeWhenIdle(this.idle, () => this.destroy());
  }

  destroy(): void {
    this.reset();
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.snapshot = null;
    for (const { window } of this.layers) if (!window.isDestroyed()) window.destroy();
    this.layers = [];
    this.displays = '';
  }

  private reset(): void {
    this.token++;
    this.stopFollowing();
    this.phase = 'idle';
    this.pictured = false;
  }

  private finish(ms: number, call: (origin: Point) => Call): void {
    const token = ++this.token;
    this.phase = 'leaving';
    this.draw(call);
    void later(ms + 40).then(() => {
      if (token === this.token) this.hide();
    });
  }

  private follow(): void {
    const cursor = screen.getCursorScreenPoint();
    this.draw((origin) => ['follow', local(cursor, origin)]);
    this.turn();
  }

  private stopFollowing(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private draw(call: (origin: Point) => Call): void {
    for (const { window, origin, ready } of this.layers) {
      const [name, argument = null] = call(origin);
      const script = `ghost.${name}(${JSON.stringify(argument)})`;
      void ready
        .then(() => (window.isDestroyed() ? undefined : window.webContents.executeJavaScript(script)))
        .catch(() => undefined);
    }
  }

  private cover(): void {
    const displays = screen.getAllDisplays();
    const key = JSON.stringify(displays.map(({ bounds, scaleFactor }) => [bounds, scaleFactor]));
    if (key === this.displays && this.layers.every(({ window }) => !window.isDestroyed())) return;
    for (const { window } of this.layers) if (!window.isDestroyed()) window.destroy();
    this.displays = key;
    this.layers = displays.map(createLayer);
  }

  private async snapshotOf(id: string, photograph: CarriedTab['photograph']): Promise<string | null> {
    const cached = this.snapshot;
    if (cached?.id === id && Date.now() - cached.at < SNAPSHOT_REUSE_MS) return cached.image;
    const shot = await photograph();
    if (!shot) return null;
    const image = `data:image/jpeg;base64,${shot.resize({ width: SNAPSHOT_WIDTH }).toJPEG(75).toString('base64')}`;
    this.snapshot = { id, at: Date.now(), image };
    return image;
  }
}

function createLayer({ bounds }: Display): Layer {
  const window = new BrowserWindow({
    ...bounds,
    // One pixel short of the display, or Windows takes it for a full-screen app.
    height: bounds.height - 1,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    // Without it, macOS moves the window below the menu bar and beside Stage Manager when it shows.
    enableLargerThanScreen: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  window.setIgnoreMouseEvents(true);
  window.setAlwaysOnTop(true, 'pop-up-menu');
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  const ready = window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(GHOST_PAGE)}`).catch(() => undefined);
  return { window, origin: { x: bounds.x, y: bounds.y }, ready };
}

export function reducedMotion(): boolean {
  return systemPreferences.getAnimationSettings().prefersReducedMotion;
}
