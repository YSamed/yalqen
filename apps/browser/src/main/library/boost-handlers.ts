import fs from 'node:fs';
import { app, ipcMain, webContents, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { BOOSTS_URL, BoostChannel, DARK_BACKGROUND, DARK_WORLD, type DarkStart } from '../../shared/boosts.js';
import { pageScriptPath } from '../app/paths.js';
import { isLibraryFrame } from './reading-list-handlers.js';
import { boostOrigin, boostStyles, fetchDarkResource, type BoostStore } from './boosts.js';

const MAX_TONES = 200;
let darkScript: string | undefined;

function darkCode(on: boolean): string {
  darkScript ??= fs.readFileSync(pageScriptPath('dark-reader'), 'utf8');
  return `(() => {
      if(!globalThis.__yalqenDark){${darkScript}\nglobalThis.__yalqenDark=YalqenDarkReader;}
      globalThis.__yalqenDark.apply(${on});
    })()`;
}

function setDark(contents: WebContents, on: boolean): Promise<unknown> {
  return contents.executeJavaScriptInIsolatedWorld(DARK_WORLD, [{ code: darkCode(on) }]).catch(() => {});
}

interface Host {
  store: BoostStore;
  owned(contents: WebContents): boolean;
  writable(contents: WebContents): boolean;
  styled(contents: WebContents): boolean;
  darkSite(url: string): boolean;
}

export function installBoosts(host: Host): { hide(origin: string, selector: string): boolean; refreshAll(): void } {
  const keys = new WeakMap<WebContents, string>();
  const darkened = new WeakSet<WebContents>();
  // The engine's tone for a site differs from the plain dark cover, so remember each site's last tone for its next load.
  const tones = new Map<string, string>();
  const pageState = (contents: WebContents, url: string) => {
    const styled = host.styled(contents) && /^https?:/.test(url),
      origin = boostOrigin(url),
      boost = styled && origin ? host.store.get(origin) : null;
    return { boost, dark: styled && host.darkSite(url) };
  };
  const apply = async (contents: WebContents, replace: boolean): Promise<void> => {
    const old = keys.get(contents);
    keys.delete(contents);
    if (replace && old) await contents.removeInsertedCSS(old).catch(() => {});
    if (contents.isDestroyed()) return;
    const { boost, dark } = pageState(contents, contents.getURL());
    if (dark !== darkened.has(contents)) {
      if (dark) darkened.add(contents);
      else darkened.delete(contents);
      void setDark(contents, dark);
    }
    const css = boost?.enabled ? boostStyles(boost) : '';
    if (css) keys.set(contents, await contents.insertCSS(css).catch(() => ''));
  };
  app.on('web-contents-created', (_event, contents) => {
    contents.on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) darkened.delete(contents);
    });
    contents.on('dom-ready', () => void apply(contents, false));
  });
  ipcMain.on(BoostChannel.darkStart, (event) => {
    const frame = event.senderFrame,
      dark = !!frame && frame === event.sender.mainFrame && pageState(event.sender, frame.url).dark;
    if (dark) darkened.add(event.sender);
    else darkened.delete(event.sender);
    const start: DarkStart | null = dark
      ? { code: darkCode(true), tone: tones.get(boostOrigin(frame.url) ?? '') ?? DARK_BACKGROUND }
      : null;
    event.returnValue = start;
  });
  ipcMain.on(BoostChannel.darkTone, (event, tone: unknown) => {
    const frame = event.senderFrame,
      origin = frame && frame === event.sender.mainFrame && darkened.has(event.sender) && boostOrigin(frame.url);
    if (!origin || typeof tone !== 'string' || !/^#[0-9a-f]{6}$/i.test(tone)) return;
    tones.delete(origin);
    tones.set(origin, tone);
    if (tones.size > MAX_TONES) tones.delete(tones.keys().next().value!);
  });
  ipcMain.handle(BoostChannel.darkFetch, (event, url: unknown) =>
    darkened.has(event.sender) && event.senderFrame === event.sender.mainFrame
      ? fetchDarkResource(event.sender, url)
      : null,
  );
  const refresh = (origin: string) => {
    for (const contents of webContents.getAllWebContents())
      if (boostOrigin(contents.getURL()) === origin) void apply(contents, true);
  };
  const refreshAll = () => {
    for (const contents of webContents.getAllWebContents()) void apply(contents, true);
  };
  const changed = () => {
    for (const contents of webContents.getAllWebContents())
      if (!contents.isDestroyed() && contents.getURL().startsWith(BOOSTS_URL)) contents.send(BoostChannel.changed);
  };
  const committed = (origin: unknown, saved: boolean) => {
    if (saved) {
      refresh(boostOrigin(origin)!);
      changed();
    }
    return saved;
  };
  const permitted = (event: IpcMainInvokeEvent) => isLibraryFrame(event, 'boosts') && host.owned(event.sender);
  ipcMain.handle(BoostChannel.list, (event) =>
    permitted(event) ? { sites: host.store.list(), writable: host.writable(event.sender) } : null,
  );
  ipcMain.handle(
    BoostChannel.save,
    (event, origin: unknown, boost: unknown) =>
      permitted(event) && host.writable(event.sender) && committed(origin, host.store.save(origin, boost)),
  );
  ipcMain.handle(
    BoostChannel.remove,
    (event, origin: unknown) =>
      permitted(event) && host.writable(event.sender) && committed(origin, host.store.remove(origin)),
  );
  return {
    hide: (origin: string, selector: string) => committed(origin, host.store.hide(origin, selector)),
    refreshAll,
  };
}
