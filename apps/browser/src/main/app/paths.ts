import path from 'node:path';
import { app } from 'electron';

const DIST = path.join(__dirname, '../..');

export function preloadPath(
  name:
    | 'preload'
    | 'page-preload'
    | 'command-preload'
    | 'find-preload'
    | 'confirm-preload'
    | 'prompt-preload'
    | 'autofill-picker-preload'
    | 'import-preload'
    | 'peek-preload'
    | 'whats-new-preload'
    | 'extension-apis'
    | 'google-sign-in'
    | 'media-permissions'
    | 'app-badge'
    | 'system-passkeys'
    | 'adblock-scriptlets',
): string {
  return path.join(DIST, 'preload', `${name}.js`);
}

export function pageScriptPath(
  name: 'component-inspector' | 'reader' | 'dark-reader' | 'mini-player' | 'link-hints',
): string {
  return path.join(DIST, 'page-scripts', `${name}.js`);
}

export function rendererPath(file: string): string {
  return path.join(DIST, 'renderer', file);
}

export function appIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'brand/icon-512.png')
    : path.resolve(app.getAppPath(), 'resources/icon-512.png');
}
