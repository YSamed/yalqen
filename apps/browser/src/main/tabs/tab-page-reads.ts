import type { WebContents } from 'electron';
import type { TabId } from '../../shared/types.js';
import { previewKind } from '../../shared/previews.js';
import { PREVIEW_WORLD_ID, type PreviewTab } from './previews.js';
import { captureFullPage } from '../devtools/page-debugger.js';
import { pngOf } from '../devtools/png-encoder.js';
import { MEASURE_STORAGE_SCRIPT, parseStorageUsage, type StorageUsage } from '../privacy/site-data.js';
import { liveContents, type Tab } from './tab.js';
import type { TabFreezer } from './tab-freezer.js';
import { releaseDebugger } from './tab-overrides.js';
import { PAGE_TEXT_SCRIPT, PAGE_TEXT_WORLD_ID, parsePageText, type PageText } from '../agent-bridge/page-text.js';

const STORAGE_WORLD_ID = 1001;

interface PageReadHost {
  tabs: readonly Tab[];
  active(): Tab | undefined;
  activeContents(): WebContents | null;
  find(id: TabId): Tab | undefined;
  freezer: Pick<TabFreezer, 'unfreeze' | 'maybeFreeze'>;
}

export class TabPageReads {
  constructor(private readonly host: PageReadHost) {}

  previewTab(id: TabId | null, url: string): PreviewTab | null {
    const kind = previewKind(url);
    if (!id && !kind) return null;
    const tab = id
      ? this.host.find(id)
      : this.host.tabs.find(
          (candidate) => previewKind(candidate.url) === kind && new URL(candidate.url).host === new URL(url).host,
        );
    if (tab?.isPrivate || (id && !tab)) return null;
    return tab ? { id: tab.id, url: tab.url, contents: liveContents(tab) } : { id: null, url, contents: null };
  }

  async readForPreview(contents: WebContents, code: string): Promise<unknown> {
    const tab = this.host.tabs.find((candidate) => liveContents(candidate) === contents);
    if (!tab || contents.isDestroyed()) return null;
    const wasFrozen = tab.frozen;
    this.host.freezer.unfreeze(tab);
    try {
      return await contents.executeJavaScriptInIsolatedWorld(PREVIEW_WORLD_ID, [{ code }]);
    } finally {
      if (wasFrozen) this.host.freezer.maybeFreeze(tab);
    }
  }

  async pageText(id: TabId, timeoutMs: number): Promise<PageText | null> {
    const tab = this.host.find(id);
    const contents = tab?.view?.webContents;
    if (!tab || !contents || contents.isDestroyed()) return null;
    const wasFrozen = tab.frozen;
    this.host.freezer.unfreeze(tab);
    const read = contents
      .executeJavaScriptInIsolatedWorld(PAGE_TEXT_WORLD_ID, [{ code: PAGE_TEXT_SCRIPT }])
      .then(parsePageText, () => null);
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
    const text = await Promise.race([read, timeout]);
    if (wasFrozen) this.host.freezer.maybeFreeze(tab);
    return text;
  }

  async measureActiveStorage(timeoutMs: number): Promise<StorageUsage | null> {
    const contents = this.host.activeContents();
    if (!contents) return null;
    const measured = contents
      .executeJavaScriptInIsolatedWorld(STORAGE_WORLD_ID, [{ code: MEASURE_STORAGE_SCRIPT }])
      .then(parseStorageUsage, () => null);
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
    return Promise.race([measured, timeout]);
  }

  async captureActive(fullPage: boolean): Promise<{ png: Buffer; title: string; url: string } | null> {
    const tab = this.host.active();
    const contents = liveContents(tab);
    if (!tab || !contents) return null;
    const { title, url } = tab;
    try {
      const png = fullPage ? await captureFullPage(contents) : await pngOf(await contents.capturePage());
      return { png, title, url };
    } finally {
      if (fullPage) releaseDebugger(tab, contents);
    }
  }
}
