import fs from 'node:fs';
import type { WebContents, WebFrameMain } from 'electron';
import type { TabId } from '../../shared/types.js';
import { liveContents, type Tab } from './tab.js';
import type { MediaInfo, MediaSkip } from '../../shared/sidebar-widgets.js';
import {
  MEDIA_READ_SCRIPT,
  MEDIA_TOGGLE_SCRIPT,
  MEDIA_WORLD_ID,
  pipEnterScript,
  PIP_EXIT_SCRIPT,
  pipSwitch,
  mediaSeekScript,
  mediaSkipScript,
  parsePageMedia,
  pickFrameMedia,
  type PageMedia,
} from './media.js';
import { pageScriptPath } from '../app/paths.js';

let miniPlayerScript: string | undefined;

interface MediaHost {
  find(id: TabId): Tab | undefined;
  unfreeze(tab: Tab): Promise<void>;
  pictureInPicture(): boolean;
  changed(): void;
}

export class TabMedia {
  private media: { tabId: TabId; info: PageMedia | null; updatedAt: number } | null = null;

  constructor(private readonly host: MediaHost) {}

  forget(id: TabId): void {
    if (this.media?.tabId === id) this.media = null;
  }

  audioChanged(id: TabId, audible: boolean): Promise<void> {
    if (audible) this.media = { tabId: id, info: null, updatedAt: Date.now() };
    return this.refreshIfCurrent(id);
  }

  refreshIfCurrent(id: TabId): Promise<void> {
    return this.media?.tabId === id ? this.refreshMedia(id) : Promise.resolve();
  }

  toggleMedia(id: TabId): void {
    this.runMedia(id, MEDIA_TOGGLE_SCRIPT);
  }

  seekMedia(id: TabId, seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    this.runMedia(id, mediaSeekScript(Math.max(-3600, Math.min(3600, Math.round(seconds)))));
  }

  skipMedia(id: TabId, direction: MediaSkip): void {
    if (direction === 'previous' || direction === 'next') this.runMedia(id, mediaSkipScript(direction));
  }

  mediaState(): MediaInfo | null {
    const tab = this.media ? this.host.find(this.media.tabId) : undefined;
    const contents = liveContents(tab);
    if (!this.media || !tab || !contents) return null;
    const info = this.media.info;
    const audible = contents.isCurrentlyAudible();
    const host = URL.canParse(tab.url) ? new URL(tab.url).hostname.replace(/^www\./, '') : '';
    return {
      tabId: tab.id,
      title: info?.title || tab.title || host,
      site: host,
      faviconUrl: tab.faviconUrl,
      duration: info?.duration ?? null,
      position: info?.position ?? null,
      playing: info && info.position !== null ? !info.paused : audible,
      canPrevious: info?.canPrevious ?? false,
      canNext: info?.canNext ?? false,
      updatedAt: this.media.updatedAt,
    };
  }

  switchPip(previous: Tab | undefined, next: Tab): void {
    const { enter, exit } = pipSwitch(this.host.pictureInPicture(), previous, next);
    if (exit) {
      next.pip = false;
      void liveContents(next)
        ?.executeJavaScriptInIsolatedWorld(MEDIA_WORLD_ID, [{ code: PIP_EXIT_SCRIPT }], false)
        .catch(() => {});
    }
    const contents = enter ? liveContents(previous) : undefined;
    if (!previous || !contents) return;
    miniPlayerScript ??= fs.readFileSync(pageScriptPath('mini-player'), 'utf8');
    previous.pip = true;
    void contents
      .executeJavaScriptInIsolatedWorld(MEDIA_WORLD_ID, [{ code: pipEnterScript(miniPlayerScript) }], true)
      .then((entered) => {
        if (entered !== true) previous.pip = false;
      })
      .catch(() => {
        previous.pip = false;
      });
  }

  private runMedia(id: TabId, code: string): void {
    const tab = this.host.find(id);
    const contents = liveContents(tab);
    if (!tab || !contents) return;
    void this.host
      .unfreeze(tab)
      .then(() => this.runInMediaFrame(contents, tab.mediaFrame, code, true))
      .then(() => setTimeout(() => void this.refreshMedia(id), 150))
      .catch(() => {});
  }

  private runInMediaFrame(
    contents: WebContents,
    frame: WebFrameMain | null,
    code: string,
    userGesture: boolean,
  ): Promise<unknown> {
    if (frame && !frame.isDestroyed() && frame !== contents.mainFrame)
      return frame.executeJavaScript(code, userGesture);
    return contents.executeJavaScriptInIsolatedWorld(MEDIA_WORLD_ID, [{ code }], userGesture);
  }

  private refreshMedia(id: TabId): Promise<void> {
    const tab = this.host.find(id);
    const contents = liveContents(tab);
    if (!tab || !contents || this.media?.tabId !== id) return Promise.resolve();
    const read = async (frame: WebFrameMain) => ({
      frame,
      // A frame that blocks scripts or is going away may never answer.
      raw: await Promise.race([
        this.runInMediaFrame(contents, frame, MEDIA_READ_SCRIPT, false).catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000)),
      ]),
    });
    return Promise.all(contents.mainFrame.framesInSubtree.map(read))
      .then((found) => {
        if (this.media?.tabId !== id || contents.isDestroyed()) return;
        const picked = pickFrameMedia(found, tab.mediaFrame);
        const info = parsePageMedia(picked?.raw);
        tab.mediaFrame = info && info.position !== null ? (picked?.frame ?? null) : null;
        if (info && info.position === null && info.paused && !contents.isCurrentlyAudible()) this.media = null;
        else this.media = { tabId: id, info, updatedAt: Date.now() };
        this.host.changed();
      })
      .catch(() => {});
  }
}
