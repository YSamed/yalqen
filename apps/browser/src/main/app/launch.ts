import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isPeekable } from '../tabs/popups.js';

export const WEB_APP_FLAG = '--yalqen-web-app=';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The id of the installed web app that a launcher asks for. It never carries an address. */
export function launchedWebApp(args: readonly string[]): string | null {
  const ids = args.filter((arg) => arg.startsWith(WEB_APP_FLAG)).map((arg) => arg.slice(WEB_APP_FLAG.length));
  return ids.length === 1 && UUID.test(ids[0]) ? ids[0] : null;
}

export function externalUrls(args: readonly string[], cwd: string, isFile: (file: string) => boolean): string[] {
  const urls: string[] = [];
  for (const arg of args) {
    if (arg.startsWith('-')) continue;
    if (/^(https?|file):/i.test(arg)) {
      try {
        urls.push(new URL(arg).toString());
      } catch {}
      continue;
    }
    const file = path.resolve(cwd, arg);
    if (isFile(file)) urls.push(pathToFileURL(file).toString());
  }
  return urls;
}

export function miniWindowUrl(urls: readonly string[], enabled: boolean): string | null {
  return enabled && urls.length === 1 && isPeekable(urls[0]) ? urls[0] : null;
}

// The installer opens links through wscript.exe (build/open-link.js), so the handler is that host, named after Yalqen.
export function opensWithYalqen(executable: string, name: string, execPath: string, appName: string): boolean {
  const normalized = path.win32.normalize(executable).toLowerCase();
  if (normalized === path.win32.normalize(execPath).toLowerCase()) return true;
  return path.win32.basename(normalized) === 'wscript.exe' && name === appName;
}
