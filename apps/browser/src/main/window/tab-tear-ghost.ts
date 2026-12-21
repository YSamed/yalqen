import { app, BrowserWindow, nativeTheme, screen, type WebContents } from 'electron';
import { ghostSize, GHOST_GRAB, type Point } from '../../shared/tab-tear-off.js';

const FRAME_MS = 16;
const PAD = 24;
// Crossing the tear-off line back and forth in one drag reuses the snapshot instead of encoding a new one on the main thread.
const SNAPSHOT_REUSE_MS = 5000;

// Wayland ignores setPosition, so the picture could not follow the cursor there.
export function canFollowCursor(
  platform: NodeJS.Platform = process.platform,
  session = process.env.XDG_SESSION_TYPE,
  ozone = app.commandLine.getSwitchValue('ozone-platform'),
): boolean {
  return platform !== 'linux' || ozone === 'x11' || (session !== 'wayland' && ozone !== 'wayland');
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function page(title: string, image: string | null, dark: boolean): string {
  return `<!doctype html><html class="${dark ? 'dark' : ''}"><head><meta charset="UTF-8"><style>
  :root { --surface: #f7f7f8; --text: #1a1b1e; --border: rgb(16 18 24 / 0.14); --drop: rgb(16 18 24 / 0.22); }
  :root.dark { --surface: #2a2b2f; --text: #ececef; --border: rgb(255 255 255 / 0.12); --drop: rgb(0 0 0 / 0.5); }
  html, body { margin: 0; background: transparent; overflow: hidden; }
  body { padding: ${PAD}px; box-sizing: border-box; width: 100vw; height: 100vh; }
  .card {
    width: 100%; height: 100%; box-sizing: border-box; border-radius: 12px; overflow: hidden;
    display: flex; flex-direction: column; background: var(--surface); color: var(--text);
    box-shadow: 0 0 0 0.5px var(--border), 0 12px 28px var(--drop);
    font: 600 12px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
    opacity: 0; transform: scale(0.88) rotate(-1.5deg); transform-origin: ${GHOST_GRAB.x}px ${GHOST_GRAB.y}px;
    transition: opacity 120ms ease-out, transform 260ms cubic-bezier(0.34, 1.4, 0.64, 1);
  }
  .card.on { opacity: 0.96; transform: none; }
  .title { flex: none; padding: 8px 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .shot { flex: 1; background: center top / cover no-repeat ${image ? `url("${image}")` : 'transparent'}; }
</style></head><body><div class="card"><div class="title">${escapeHtml(title)}</div><div class="shot"></div></div>
<script>requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector('.card').classList.add('on')));</script>
</body></html>`;
}

// A small floating picture of the tab that follows the cursor once a drag leaves the window, so the tab reads as pulled out.
export class TabTearGhost {
  private window: BrowserWindow | null = null;
  private timer: NodeJS.Timeout | null = null;
  private token = 0;
  private snapshot: { contentsId: number; at: number; image: string | null } | null = null;

  async show(source: { width: number; height: number }, title: string, contents: WebContents | null): Promise<void> {
    const token = ++this.token;
    if (this.window) return;
    const size = ghostSize(source);
    const image = await this.snapshotOf(contents, size.width);
    if (token !== this.token) return;
    const window = new BrowserWindow({
      width: size.width + PAD * 2,
      height: size.height + PAD * 2,
      ...this.positionFor(screen.getCursorScreenPoint()),
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    this.window = window;
    window.setIgnoreMouseEvents(true);
    window.setAlwaysOnTop(true, 'pop-up-menu');
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    await window
      .loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(page(title, image, nativeTheme.shouldUseDarkColors))}`,
      )
      .catch(() => undefined);
    if (window.isDestroyed() || this.window !== window) return;
    window.showInactive();
    this.timer = setInterval(() => this.follow(), FRAME_MS);
  }

  // The top left of the picture, where a window dropped now should open; null when no picture is showing.
  origin(): Point | null {
    if (!this.window || this.window.isDestroyed()) return null;
    const { x, y } = this.window.getBounds();
    return { x: x + PAD, y: y + PAD };
  }

  hide(): void {
    this.token++;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const window = this.window;
    this.window = null;
    if (window && !window.isDestroyed()) window.destroy();
  }

  private async snapshotOf(contents: WebContents | null, width: number): Promise<string | null> {
    if (!contents || contents.isDestroyed()) return null;
    const cached = this.snapshot;
    if (cached && cached.contentsId === contents.id && Date.now() - cached.at < SNAPSHOT_REUSE_MS) return cached.image;
    const shot = await contents.capturePage().catch(() => null);
    const image =
      shot && !shot.isEmpty()
        ? `data:image/jpeg;base64,${shot
            .resize({ width: width * 2 })
            .toJPEG(75)
            .toString('base64')}`
        : null;
    this.snapshot = { contentsId: contents.id, at: Date.now(), image };
    return image;
  }

  private follow(): void {
    if (!this.window || this.window.isDestroyed()) return this.hide();
    const { x, y } = this.positionFor(screen.getCursorScreenPoint());
    this.window.setPosition(x, y);
  }

  private positionFor(cursor: Point): Point {
    return { x: cursor.x - GHOST_GRAB.x - PAD, y: cursor.y - GHOST_GRAB.y - PAD };
  }
}
