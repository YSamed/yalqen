import {
  Menu,
  dialog,
  nativeImage,
  type BaseWindow,
  type WebContents,
  type MenuItemConstructorOptions,
} from 'electron';
import { t } from '../../shared/i18n.js';
import { objectOf } from '../../shared/untyped.js';
import type { WebAppInfo } from '../../shared/web-apps.js';
import { WebAppStore, pageWebApp, parseWebAppManifest, type WebAppManifest } from '../library/web-apps.js';
import { withDebugger } from '../devtools/page-debugger.js';
import type { AskMessage } from '../window/site-prompts.js';
import { siteIcon } from './web-app-icon.js';
import type { WebAppLaunchers } from './web-app-launchers.js';
interface Host {
  store: WebAppStore;
  launchers: WebAppLaunchers | null;
  /** The picture for a site without a readable icon. */
  icon: string;
  open(app: WebAppInfo): void;
  confirm?(parent: BaseWindow, app: WebAppManifest, remove: boolean, contents?: WebContents): Promise<boolean>;
  askMessage?: AskMessage;
}
const LAUNCHER_NOTES = {
  darwin: 'webApps.launcherMac',
  win32: 'webApps.launcherWindows',
  linux: 'webApps.launcherLinux',
} as const;
function shortAddress(url: string): string {
  const { host, pathname } = new URL(url);
  const address = host + (pathname === '/' ? '' : pathname);
  return address.length > 80 ? `${address.slice(0, 79)}…` : address;
}
export class WebAppController {
  private readonly pending = new WeakSet<WebContents>();
  private readonly confirm: NonNullable<Host['confirm']>;
  constructor(private readonly host: Host) {
    this.confirm =
      host.confirm ??
      (async (parent, app, remove, contents) => {
        const platform = host.launchers?.platform as keyof typeof LAUNCHER_NOTES | undefined;
        const note = platform && t(LAUNCHER_NOTES[platform]);
        const options: Electron.MessageBoxOptions = {
          type: 'question',
          message: t(remove ? 'webApps.removeQuestion' : 'webApps.installQuestion', { name: app.name }),
          detail: remove
            ? t('webApps.removeDetail')
            : [app.startUrl, t('webApps.installDetail'), note].filter(Boolean).join('\n\n'),
          buttons: [t('internalPages.cancel'), t(remove ? 'webApps.remove' : 'webApps.install')],
          defaultId: 1,
          cancelId: 0,
          noLink: true,
        };
        const asked = host.askMessage?.(contents, options, {
          badge: ['plus'],
          icons: ['close', remove ? 'trash' : 'plus'],
          detail: remove ? undefined : [shortAddress(app.startUrl), note].filter(Boolean).join(' · '),
          userStarted: true,
        });
        return (
          (asked ? await asked : (await dialog.showMessageBox(parent, { ...options, defaultId: 0 })).response) === 1
        );
      });
  }
  async install(parent: BaseWindow, contents: WebContents, allowed: () => boolean): Promise<boolean> {
    if (parent.isDestroyed() || contents.isDestroyed() || !allowed() || this.pending.has(contents)) return false;
    const url = contents.getURL(),
      frame = contents.mainFrame;
    let navigated = false;
    const navigation = (event: Electron.Event & { isMainFrame: boolean }) => {
      if (event.isMainFrame) navigated = true;
    };
    const current = () =>
      !parent.isDestroyed() &&
      !contents.isDestroyed() &&
      !navigated &&
      contents.mainFrame === frame &&
      contents.getURL() === url &&
      allowed();
    this.pending.add(contents);
    contents.on('did-start-navigation', navigation);
    try {
      const result: unknown = await withDebugger(contents, () =>
        contents.debugger.sendCommand('Page.getAppManifest'),
      ).catch(() => null);
      if (!current()) return false;
      const manifest = parseWebAppManifest(result, url) ?? pageWebApp(contents.getTitle(), url);
      if (!manifest) {
        await this.tell(parent, t('webApps.unavailable'));
        return false;
      }
      if (!(await this.confirm(parent, manifest, false, contents)) || !current()) return false;
      const saved = this.host.store.install(manifest);
      if (!saved) {
        await this.tell(parent, t('webApps.failed'));
        return false;
      }
      this.host.open(saved);
      if (!(await this.addLauncher(saved, contents, objectOf(objectOf(result).manifest).icons, current)))
        await this.tell(parent, t('webApps.launcherFailed', { name: saved.name }));
      return true;
    } catch {
      return false;
    } finally {
      if (!contents.isDestroyed()) contents.off('did-start-navigation', navigation);
      this.pending.delete(contents);
    }
  }
  menu(parent: BaseWindow): MenuItemConstructorOptions[] {
    const apps = this.host.store.list();
    return apps.length
      ? apps.map((app) => ({
          label: app.name,
          submenu: [
            { label: app.startUrl, enabled: false },
            { type: 'separator' },
            {
              label: t('webApps.open'),
              click: () => {
                if (!parent.isDestroyed()) this.host.open(app);
              },
            },
            {
              label: t('webApps.remove'),
              click: () => {
                void this.remove(parent, app);
              },
            },
          ],
        }))
      : [{ label: t('webApps.empty'), enabled: false }];
  }
  show(parent: BaseWindow): void {
    Menu.buildFromTemplate(this.menu(parent)).popup({ window: parent });
  }
  private async remove(parent: BaseWindow, app: WebAppInfo): Promise<void> {
    if (parent.isDestroyed() || !(await this.confirm(parent, app, true)) || parent.isDestroyed()) return;
    if (!this.host.store.remove(app.id)) await this.tell(parent, t('webApps.failed'));
    else if (this.host.launchers?.remove(app.id) === false)
      await this.tell(parent, t('webApps.launcherLeft', { name: app.name }));
  }
  private async addLauncher(
    app: WebAppInfo,
    contents: WebContents,
    manifestIcons: unknown,
    current: () => boolean,
  ): Promise<boolean> {
    const { launchers } = this.host;
    if (!launchers) return true;
    const image = (await siteIcon(contents, manifestIcons, current)) ?? nativeImage.createFromPath(this.host.icon);
    // The app may be gone again by the time its icon has arrived.
    if (!this.host.store.list().some((item) => item.id === app.id)) return true;
    return launchers.create(app, (size) => image.resize({ width: size, height: size, quality: 'best' }).toPNG());
  }
  private async tell(parent: BaseWindow, message: string): Promise<void> {
    if (!parent.isDestroyed()) await dialog.showMessageBox(parent, { type: 'info', message });
  }
}
