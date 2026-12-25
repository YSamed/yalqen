import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import { getLocale, t } from '../../shared/i18n.js';
import { pageScriptPath } from '../app/paths.js';
import {
  DEFAULT_READER_STYLE,
  READER_LABELS,
  READER_OPEN_CHANNEL,
  READER_WORLD,
  type ReaderLabels,
  type ReaderReport,
  type ReaderSetup,
} from '../../shared/reader.js';
import type { ReaderStore } from './reader-store.js';

const pending = new WeakSet<WebContents>();
let script: string | undefined;

export interface ReaderHost {
  store?: ReaderStore;
  speaking?(on: boolean): void;
}

const run = (contents: WebContents, code: string): Promise<unknown> =>
  contents.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code: `globalThis.__yalqenReader?.${code}` }]);

/** Follows an open reader until it closes. The page script lives in its own world, which the page cannot reach. */
async function follow(contents: WebContents, token: string, url: string, host: ReaderHost): Promise<void> {
  // The token keeps a reader of the next page out, because a call can wait for that page to load.
  const next = () =>
    contents.isDestroyed()
      ? null
      : (run(contents, `nextReport(${JSON.stringify(token)})`) as Promise<ReaderReport | null>);
  let speaking = false;
  try {
    for (let report = await next(); report; report = await next()) {
      speaking = report.speaking === true;
      host.speaking?.(speaking);
      host.store?.set(url, report.style);
    }
  } catch {
  } finally {
    if (speaking) host.speaking?.(false);
  }
}

function prepareCode(token: string, once: boolean): string {
  script ??= fs.readFileSync(pageScriptPath('reader'), 'utf8');
  return `(() => {
      if(!globalThis.__yalqenReader){${script}\nglobalThis.__yalqenReader=YalqenReader;}
      return globalThis.__yalqenReader.prepare(${JSON.stringify(token)},${once});
    })()`;
}

function applyCall(token: string, url: string, host: ReaderHost): string {
  const setup: ReaderSetup = {
    labels: Object.fromEntries(
      READER_LABELS.map((key) => [
        key,
        t(key === 'noVoice' && process.platform === 'linux' ? 'reader.noVoiceLinux' : `reader.${key}`),
      ]),
    ) as ReaderLabels,
    style: host.store?.get(url) ?? DEFAULT_READER_STYLE,
    language: getLocale(),
  };
  return `apply(${JSON.stringify(token)},${JSON.stringify(setup)})`;
}

/** Opens an article right after its text arrived. Electron holds scripts sent from here until the page has loaded, so the preload runs them. */
export function openReaderEarly(contents: WebContents, host: ReaderHost): void {
  const url = contents.getURL(),
    token = randomUUID();
  contents.send(
    READER_OPEN_CHANNEL,
    `${prepareCode(token, true)} && globalThis.__yalqenReader.${applyCall(token, url, host)}`,
  );
  void follow(contents, token, url, host);
}

/** With `once` it only opens, and only if the reader was not open on this page before. */
export async function toggleReader(
  contents: WebContents,
  allowed: () => boolean = () => true,
  host: ReaderHost = {},
  once = false,
): Promise<boolean | null> {
  if (pending.has(contents) || !allowed()) return null;
  if (contents.isDestroyed() || !/^https?:/.test(contents.getURL())) return false;
  const url = contents.getURL(),
    frame = contents.mainFrame,
    token = randomUUID();
  let navigated = false;
  const navigation = (event: Electron.Event & { isMainFrame: boolean }) => {
    if (event.isMainFrame) navigated = true;
  };
  contents.on('did-start-navigation', navigation);
  pending.add(contents);
  const current = () =>
    !contents.isDestroyed() && !navigated && contents.mainFrame === frame && contents.getURL() === url && allowed();
  try {
    const ready = await contents.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code: prepareCode(token, once) }]);
    if (!current()) return null;
    if (!ready) return false;
    const applied = !!(await run(contents, applyCall(token, url, host)));
    if (applied) void follow(contents, token, url, host);
    return current() ? applied : null;
  } catch {
    return current() ? false : null;
  } finally {
    contents.off('did-start-navigation', navigation);
    pending.delete(contents);
  }
}
