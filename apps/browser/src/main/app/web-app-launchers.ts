import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { app, shell } from 'electron';
import type { WebAppInfo } from '../../shared/web-apps.js';
import { bench } from '../bench/bench.js';
import { writeFileAtomic } from '../storage/json-file.js';
import { UUID, WEB_APP_FLAG } from './launch.js';
import { PROFILE_FLAG } from './profiles.js';

const BUNDLE_ID = 'com.yalqen.browser';
const APPS_FOLDER = 'Yalqen Apps';
const MAC_SCRIPT = 'Contents/MacOS/launcher';
const ICNS_IMAGES: [type: string, size: number][] = [
  ['ic11', 32],
  ['ic12', 64],
  ['ic07', 128],
  ['ic13', 256],
  ['ic08', 256],
  ['ic14', 512],
  ['ic09', 512],
];

/** The icon as PNG, at the given width and height. */
export type IconPng = (size: number) => Buffer;

interface LauncherSystem {
  platform: NodeJS.Platform;
  folder: string;
  /** Windows and Linux launchers point to an icon file, which stays with the profile. */
  iconFolder: string;
  executable: string;
  profileId: string;
  shortcuts: Pick<Electron.Shell, 'writeShortcutLink' | 'readShortcutLink'>;
}

export function launcherFolder(
  platform: NodeJS.Platform,
  folders: { home: string; appData: string },
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (platform === 'darwin') return path.join(folders.home, 'Applications', APPS_FOLDER);
  if (platform === 'win32')
    return path.join(folders.appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', APPS_FOLDER);
  const data = env.XDG_DATA_HOME;
  return path.join(data && path.isAbsolute(data) ? data : path.join(folders.home, '.local', 'share'), 'applications');
}

// Development and benchmark runs, and Flatpak, which cannot reach the app list of the system, make no launchers.
export function systemLaunchers(profileId: string): WebAppLaunchers | null {
  if (!app.isPackaged || bench || process.env.FLATPAK_ID) return null;
  return new WebAppLaunchers({
    platform: process.platform,
    folder: launcherFolder(process.platform, { home: app.getPath('home'), appData: app.getPath('appData') }),
    iconFolder: path.join(app.getPath('userData'), 'web-app-icons'),
    // An AppImage runs from a mount that is gone after it quits.
    executable: process.env.APPIMAGE || process.execPath,
    profileId,
    shortcuts: shell,
  });
}

export function launcherName(name: string): string {
  const characters = name.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFE\uFFFF/\\:*?"<>|]/gu, ' ').replace(/\s+/g, ' ');
  const safe = [...characters]
    .slice(0, 50)
    .join('')
    .replace(/^[ .]+|[ .]+$/g, '');
  return !safe || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe) ? `App ${safe}`.trim() : safe;
}

export function icns(png: IconPng): Buffer {
  const images = ICNS_IMAGES.map(([type, size]) => {
    const data = png(size);
    const header = Buffer.alloc(8, type, 'latin1');
    header.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([header, data]);
  });
  const body = Buffer.concat(images);
  const header = Buffer.alloc(8, 'icns', 'latin1');
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

export function ico(png: IconPng): Buffer {
  const data = png(256);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  // A width and height of 0 mean 256.
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(data.length, 14);
  header.writeUInt32LE(header.length, 18);
  return Buffer.concat([header, data]);
}

function xmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function infoPlist(id: string, name: string): string {
  const texts = {
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundlePackageType: 'APPL',
    CFBundleIdentifier: `${BUNDLE_ID}.app.${id}`,
    CFBundleName: name,
    CFBundleDisplayName: name,
    CFBundleExecutable: path.basename(MAC_SCRIPT),
    CFBundleIconFile: 'icon',
    CFBundleShortVersionString: '1.0',
    CFBundleVersion: '1',
  };
  // LSUIElement keeps the launcher itself out of the Dock. Without LSArchitecturePriority macOS can ask for Rosetta,
  // because a script does not say which processor it is for.
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${Object.entries(texts)
  .map(([key, value]) => `  <key>${key}</key>\n  <string>${xmlText(value)}</string>`)
  .join('\n')}
  <key>LSUIElement</key>
  <true/>
  <key>LSArchitecturePriority</key>
  <array>
    <string>arm64</string>
    <string>x86_64</string>
  </array>
</dict>
</plist>
`;
}

// A new instance hands its arguments to the running one of the same profile, or becomes it.
function macScript(yalqen: string, args: string): string {
  return `#!/bin/sh
yalqen='${yalqen.replace(/'/g, String.raw`'\''`)}'
if [ -d "$yalqen" ]; then
  exec /usr/bin/open -n -a "$yalqen" --args ${args}
fi
exec /usr/bin/open -n -b ${BUNDLE_ID} --args ${args}
`;
}

export function desktopEntry(name: string, executable: string, args: string, icon: string): string {
  const text = (value: string) => value.replace(/\\/g, String.raw`\\`);
  const quoted = executable.replace(/["`$\\]/g, String.raw`\$&`).replace(/%/g, '%%');
  return `[Desktop Entry]
Type=Application
Name=${text(name)}
Exec=${text(`"${quoted}"`)} ${args}
Icon=${text(icon)}
Terminal=false
Categories=Network;
`;
}

function freePath(folder: string, name: string, extension: string): string {
  for (let number = 1; ; number++) {
    const file = path.join(folder, `${name}${number > 1 ? ` ${number}` : ''}${extension}`);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) return file;
  }
}

/** The entries outside Yalqen that open an installed web app. A launcher is recognized by the app id it starts. */
export class WebAppLaunchers {
  readonly platform: NodeJS.Platform;

  constructor(private readonly system: LauncherSystem) {
    this.platform = system.platform;
  }

  async create(webApp: WebAppInfo, png: IconPng): Promise<boolean> {
    if (!UUID.test(webApp.id)) return false;
    const { platform, folder } = this.system;
    try {
      if (this.owned(WEB_APP_FLAG + webApp.id).length > 0) return true;
      fs.mkdirSync(folder, { recursive: true });
      if (platform === 'darwin') await this.createBundle(webApp, png);
      else {
        const icon = this.iconFile(webApp.id);
        fs.mkdirSync(path.dirname(icon), { recursive: true });
        fs.writeFileSync(icon, platform === 'win32' ? ico(png) : png(512));
        if (!(platform === 'win32' ? this.createShortcut(webApp, icon) : this.writeDesktopEntry(webApp))) {
          fs.rmSync(icon, { force: true });
          return false;
        }
      }
      return true;
    } catch (error) {
      console.warn('[web-apps] could not create the launcher:', error);
      return false;
    }
  }

  remove(id: string): boolean {
    return UUID.test(id) && this.discard(WEB_APP_FLAG + id, this.iconFile(id));
  }

  removeProfile(id: string): boolean {
    return UUID.test(id) && this.discard(PROFILE_FLAG + id);
  }

  /** An AppImage gets a new file name with an update, so its launchers have to follow. */
  refresh(webApps: readonly WebAppInfo[]): void {
    if (this.system.platform !== 'linux') return;
    for (const webApp of webApps) {
      const current = UUID.test(webApp.id) && this.command(this.desktopFile(webApp.id));
      if (current && current !== this.desktopText(webApp)) this.writeDesktopEntry(webApp);
    }
  }

  private args(id: string): string {
    return `${PROFILE_FLAG}${this.system.profileId} ${WEB_APP_FLAG}${id}`;
  }

  private iconFile(id: string): string {
    return path.join(this.system.iconFolder, `${id}.${this.system.platform === 'win32' ? 'ico' : 'png'}`);
  }

  private desktopFile(id: string): string {
    return path.join(this.system.folder, `yalqen-app-${id}.desktop`);
  }

  private desktopText({ id, name }: WebAppInfo): string {
    return desktopEntry(launcherName(name), this.system.executable, this.args(id), this.iconFile(id));
  }

  private writeDesktopEntry(webApp: WebAppInfo): boolean {
    return writeFileAtomic(this.desktopFile(webApp.id), this.desktopText(webApp));
  }

  private createShortcut({ id, name }: WebAppInfo, icon: string): boolean {
    const file = freePath(this.system.folder, launcherName(name), '.lnk');
    return this.system.shortcuts.writeShortcutLink(file, 'create', {
      target: this.system.executable,
      args: this.args(id),
      icon,
      iconIndex: 0,
    });
  }

  private async createBundle({ id, name }: WebAppInfo, png: IconPng): Promise<void> {
    const { folder, executable } = this.system;
    const staging = fs.mkdtempSync(path.join(folder, '.yalqen-'));
    try {
      const bundle = path.join(staging, 'launcher.app');
      const script = path.join(bundle, MAC_SCRIPT);
      const resources = path.join(bundle, 'Contents/Resources');
      fs.mkdirSync(path.dirname(script), { recursive: true });
      fs.mkdirSync(resources);
      fs.writeFileSync(path.join(bundle, 'Contents/Info.plist'), infoPlist(id, launcherName(name)));
      fs.writeFileSync(path.join(resources, 'icon.icns'), icns(png));
      fs.writeFileSync(script, macScript(path.resolve(executable, '../../..'), this.args(id)), { mode: 0o755 });
      await promisify(execFile)('/usr/bin/codesign', ['--force', '--sign', '-', bundle]);
      fs.renameSync(bundle, freePath(folder, launcherName(name), '.app'));
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  }

  private discard(flag: string, icon?: string): boolean {
    try {
      for (const file of this.owned(flag)) fs.rmSync(file, { recursive: true });
      if (icon) fs.rmSync(icon, { force: true });
      return true;
    } catch (error) {
      console.warn('[web-apps] could not remove the launcher:', error);
      return false;
    }
  }

  private owned(flag: string): string[] {
    const { folder } = this.system;
    if (!fs.existsSync(folder)) return [];
    return fs
      .readdirSync(folder)
      .map((name) => path.join(folder, name))
      .filter((file) => this.command(file)?.split(/\s+/).includes(flag));
  }

  /** What the file starts, or null when it cannot be a launcher. */
  private command(file: string): string | null {
    const { platform, shortcuts } = this.system;
    try {
      const entry = fs.lstatSync(file);
      if (platform === 'darwin')
        return file.endsWith('.app') && entry.isDirectory()
          ? fs.readFileSync(path.join(file, MAC_SCRIPT), 'utf8')
          : null;
      if (!entry.isFile()) return null;
      if (platform === 'win32') return file.endsWith('.lnk') ? (shortcuts.readShortcutLink(file).args ?? null) : null;
      return /^yalqen-app-.+\.desktop$/.test(path.basename(file)) ? fs.readFileSync(file, 'utf8') : null;
    } catch {
      return null;
    }
  }
}
