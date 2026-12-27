import type { ElectronBlocker } from '@ghostery/adblocker-electron';
import { ipcMain, powerMonitor, type OnBeforeRequestListenerDetails, type Session, type WebContents } from 'electron';
import { ADBLOCK_SCRIPTLETS_CHANNEL } from '../../shared/adblock.js';
import { browserFetch } from '../app/browser-fetch.js';
import { preloadPath } from '../app/paths.js';
import type { NetRequestVerdict } from '../extensions/net-request.js';
import { HEADER_STAGE, setReceiveStage } from './header-stages.js';
import { applyAdBlockExceptions } from './adblock-exceptions.js';
import { BlockedRequests } from './blocked-requests.js';

const CACHE_REFRESH_DELAY_MS = 30_000;
const MIN_IDLE_SECONDS = 10;
const COSMETIC_FILTERS_CHANNEL = '@ghostery/adblocker/inject-cosmetic-filters';
const MUTATION_OBSERVER_CHANNEL = '@ghostery/adblocker/is-mutation-observer-enabled';

function engineModule(): typeof import('./adblock-engine.js') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- load only when blocking is requested
  return require('./adblock-engine.js') as typeof import('./adblock-engine.js');
}

export class AdBlocker {
  readonly blockedRequests = new BlockedRequests();
  private blocker: ElectronBlocker | null = null;
  private loading: Promise<void> | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;
  private readonly scriptletSessions = new WeakSet<Session>();
  private servingScriptlets = false;
  private refreshing = false;
  private stale = false;
  private wanted = false;
  private destroyed = false;

  constructor(
    private readonly sessions: Session[],
    private readonly cacheFile: string,
    private readonly allowed: (session: Session, url: string) => boolean = () => false,
    private readonly blocked: (details: OnBeforeRequestListenerDetails) => boolean = () => false,
    private readonly extensionRules: (
      session: Session,
      details: OnBeforeRequestListenerDetails,
    ) => NetRequestVerdict | null | Promise<NetRequestVerdict | null> = () => null,
    private readonly localFile: (
      session: Session,
      details: OnBeforeRequestListenerDetails,
    ) => { redirectURL: string } | { cancel: true } | null = () => null,
  ) {}

  setEnabled(enabled: boolean): void {
    if (this.destroyed) return;
    this.wanted = enabled;
    if (!enabled && this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.blocker) this.apply(this.blocker);
    else {
      this.applyRequestGate();
      if (enabled) this.loading ??= this.load();
    }
    if (enabled && this.stale) this.scheduleRefresh();
  }

  addSession(session: Session): void {
    this.sessions.push(session);
    if (this.blocker) this.apply(this.blocker);
    else this.applyRequestGate();
  }

  whenReady(): Promise<void> {
    return this.loading ?? Promise.resolve();
  }

  destroy(): void {
    this.destroyed = true;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }

  // The preload blocks on this answer, so the listener must exist before any session gets the preload.
  private serveScriptlets(session: Session): void {
    if (!this.servingScriptlets) {
      ipcMain.on(ADBLOCK_SCRIPTLETS_CHANNEL, (event, url: unknown) => {
        event.returnValue = this.scriptlets(event.sender, url);
      });
      this.servingScriptlets = true;
    }
    if (this.scriptletSessions.has(session)) return;
    this.scriptletSessions.add(session);
    session.registerPreloadScript({ type: 'frame', filePath: preloadPath('adblock-scriptlets') });
  }

  private scriptlets(contents: WebContents, url: unknown): string {
    const blocker = this.blocker;
    if (!blocker || !this.wanted || this.destroyed || typeof url !== 'string' || !/^https?:/.test(url)) return '';
    if (!blocker.isBlockingEnabled(contents.session) || this.allowed(contents.session, url)) return '';
    try {
      return engineModule().pageScriptlets(blocker, url);
    } catch (error) {
      console.warn('[adblock] scriptlets could not be prepared:', error);
      return '';
    }
  }

  private async load(): Promise<void> {
    try {
      const { blocker, stale } = await loadEngine(this.cacheFile);
      if (this.destroyed) return;
      applyAdBlockExceptions(blocker, this.allowed);
      this.blocker = blocker;
      this.stale = stale;
      this.apply(this.blocker);
      if (this.wanted && stale) this.scheduleRefresh();
    } catch (error) {
      console.warn('[adblock] filters could not be loaded:', error);
      this.applyRequestGate();
    } finally {
      this.loading = null;
    }
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer || this.refreshing || this.destroyed) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (!this.wanted || this.destroyed) return;
      if (powerMonitor.getSystemIdleTime() < MIN_IDLE_SECONDS) {
        this.scheduleRefresh();
        return;
      }
      void this.refresh();
    }, CACHE_REFRESH_DELAY_MS);
  }

  private async refresh(): Promise<void> {
    this.refreshing = true;
    try {
      const next = await engineModule().fetchEngine(this.cacheFile, browserFetch);
      if (this.destroyed) return;
      for (const session of this.sessions) {
        if (this.blocker?.isBlockingEnabled(session)) this.blocker.disableBlockingInSession(session);
      }
      applyAdBlockExceptions(next, this.allowed);
      this.blocker = next;
      this.stale = false;
      this.apply(next);
    } catch (error) {
      console.warn('[adblock] filter refresh failed:', error);
    } finally {
      this.refreshing = false;
    }
  }

  private apply(blocker: ElectronBlocker): void {
    const changing = this.sessions.filter((session) => blocker.isBlockingEnabled(session) !== this.wanted);
    for (const session of changing) {
      if (this.wanted) {
        ipcMain.removeHandler(COSMETIC_FILTERS_CHANNEL);
        ipcMain.removeHandler(MUTATION_OBSERVER_CHANNEL);
        blocker.enableBlockingInSession(session);
        this.serveScriptlets(session);
      } else {
        blocker.disableBlockingInSession(session);
      }
    }
    this.applyRequestGate();
    if (!this.wanted) {
      ipcMain.removeHandler(COSMETIC_FILTERS_CHANNEL);
      ipcMain.removeHandler(MUTATION_OBSERVER_CHANNEL);
      ipcMain.handle(COSMETIC_FILTERS_CHANNEL, () => undefined);
      ipcMain.handle(MUTATION_OBSERVER_CHANNEL, () => false);
    }
  }

  private applyRequestGate(): void {
    for (const session of this.sessions) {
      session.webRequest.onBeforeRequest((details, callback) => {
        const local = this.localFile(session, details);
        if (local) {
          callback(local);
          return;
        }
        const finish = (verdict: NetRequestVerdict | null) => {
          if (verdict) callback(verdict);
          else if (this.wanted && this.blocker)
            this.blocker.onBeforeRequest(details, (response) => {
              // A redirect is a harmless stand-in that the blocker serves in place of an ad script.
              if (response.cancel || response.redirectURL) this.blockedRequests.add(details);
              callback(response);
            });
          else callback({});
        };
        const verdict = this.blocked(details) ? { cancel: true as const } : this.extensionRules(session, details);
        if (!(verdict instanceof Promise)) return finish(verdict);
        verdict.then(finish, (error: unknown) => {
          console.warn('[adblock] an extension could not decide on a request:', error);
          finish(null);
        });
      });
      // Ghostery registers its own onHeadersReceived for CSP; run it as one stage beside the others.
      const blocker = this.wanted ? this.blocker : null;
      setReceiveStage(
        session,
        HEADER_STAGE.adBlock,
        blocker ? (details) => new Promise((resolve) => blocker.onHeadersReceived(details, resolve)) : null,
      );
    }
  }
}

export function loadEngine(cacheFile: string): Promise<{ blocker: ElectronBlocker; stale: boolean }> {
  return engineModule().loadEngine(cacheFile, browserFetch);
}
