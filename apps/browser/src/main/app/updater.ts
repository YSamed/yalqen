import type { AppUpdater } from 'electron-updater';
import type { UpdateStatus } from '../../shared/types.js';
import { answerProxyLogin } from './browser-fetch.js';

export const FIRST_CHECK_DELAY_MS = 30_000;
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

type UpdaterBackend = Pick<
  AppUpdater,
  'autoDownload' | 'autoInstallOnAppQuit' | 'logger' | 'on' | 'checkForUpdates' | 'quitAndInstall'
>;

interface UpdaterOptions {
  load: (() => UpdaterBackend) | null;
  // Set when a package manager such as pacman or Flatpak installed Yalqen, so it updates the app instead.
  managed?: boolean;
  automatic(): boolean;
  onChange(): void;
  beforeInstall(): void | boolean | Promise<void | boolean>;
}

export function loadAutoUpdater(): UpdaterBackend {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred to keep it off the startup path
  return (require('electron-updater') as { autoUpdater: AppUpdater }).autoUpdater;
}

// electron-updater only replaces a Linux build that runs as an AppImage.
// A distribution package, such as the AUR or Flatpak one, is updated by its package manager instead.
export function updatedByPackageManager(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === 'linux' && !env.APPIMAGE;
}

export function installWithAppImageEnvironment(
  install: () => void,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform !== 'linux' || !env.APPIMAGE) {
    install();
    return;
  }
  // Replaying the old browser's desktop selector crashes the new Chromium zygote before JavaScript starts.
  const desktop = env.CHROME_DESKTOP;
  delete env.CHROME_DESKTOP;
  try {
    install();
  } finally {
    if (desktop !== undefined) env.CHROME_DESKTOP = desktop;
  }
}

export class Updater {
  private current: UpdateStatus;
  private backend: UpdaterBackend | null = null;
  private timer: NodeJS.Timeout | null = null;
  private installing = false;

  constructor(private readonly options: UpdaterOptions) {
    this.current = options.load ? { state: 'idle' } : { state: options.managed ? 'managed' : 'unavailable' };
    this.schedule();
  }

  status(): UpdateStatus {
    return this.current;
  }

  check(): void {
    const { state } = this.current;
    if (!this.options.load || state === 'checking' || state === 'downloading' || state === 'ready') return;
    const backend = this.connect();
    void backend
      .checkForUpdates()
      .then((result) => result?.downloadPromise?.catch(() => {}))
      .catch(() => {});
  }

  async install(): Promise<void> {
    if (!this.backend || this.current.state !== 'ready' || this.installing) return;
    this.installing = true;
    try {
      if ((await this.options.beforeInstall()) !== false) {
        // Silent: the installer shows no window and opens Yalqen again when it finishes.
        installWithAppImageEnvironment(() => this.backend!.quitAndInstall(true, true));
      }
    } catch (error) {
      console.warn('[updater] could not prepare restart:', error);
    } finally {
      this.installing = false;
    }
  }

  schedule(): void {
    this.stop();
    if (this.options.load && this.options.automatic()) this.checkAfter(FIRST_CHECK_DELAY_MS);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private checkAfter(delay: number): void {
    this.timer = setTimeout(() => {
      this.check();
      this.checkAfter(CHECK_INTERVAL_MS);
    }, delay);
  }

  private connect(): UpdaterBackend {
    if (this.backend) return this.backend;
    const backend = this.options.load!();
    backend.autoDownload = true;
    backend.autoInstallOnAppQuit = true;
    backend.logger = null;
    // Its type asks for both, but only a call without them ends a login nobody can answer.
    backend.on('login', (info, callback) => answerProxyLogin(info, callback as Parameters<typeof answerProxyLogin>[1]));
    backend.on('checking-for-update', () => this.set({ state: 'checking' }));
    backend.on('update-not-available', () => this.set({ state: 'up-to-date' }));
    backend.on('update-available', (info) => this.set({ state: 'downloading', version: info.version, percent: 0 }));
    backend.on('download-progress', (progress) => {
      if (this.current.state === 'downloading') this.set({ ...this.current, percent: Math.floor(progress.percent) });
    });
    backend.on('update-downloaded', (info) => this.set({ state: 'ready', version: info.version }));
    backend.on('error', (error) => {
      console.warn('[updater]', error.message);
      this.set({ state: 'failed' });
    });
    this.backend = backend;
    return backend;
  }

  private set(next: UpdateStatus): void {
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    this.current = next;
    this.options.onChange();
  }
}
