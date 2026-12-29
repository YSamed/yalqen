import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isPeekable } from '../tabs/popups.js';
import { PROFILE_FLAG } from './profiles.js';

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

// Starting Yalqen again, as the taskbar menu does, asks for another window. A link or file goes to an open window, and
// choosing a profile that is already running only brings it to the front.
export function asksForWindow(args: readonly string[], cwd: string, isFile: (file: string) => boolean): boolean {
  return !args.some((arg) => arg.startsWith(PROFILE_FLAG)) && externalUrls(args, cwd, isFile).length === 0;
}

export function miniWindowUrl(urls: readonly string[], enabled: boolean): string | null {
  return enabled && urls.length === 1 && isPeekable(urls[0]) ? urls[0] : null;
}
