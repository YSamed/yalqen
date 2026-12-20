import type { WebContentsView, Rectangle, WebContents } from 'electron';
import type { TabId } from '../../shared/types.js';
import { attachDebugger } from '../devtools/page-debugger.js';
import { liveContents, type Tab } from './tab.js';
import { releaseDebugger } from './tab-overrides.js';
import { captureReference, captureSelection, startPicking, type PickSession } from './tab-picker.js';
import type { ReferenceCapture } from '../agent-bridge/reference.js';
import { isDevelopmentUrl } from '../../shared/hosts.js';
import type { ElementSelection } from '../agent-bridge/selection.js';

export type PageReader<T> = (contents: WebContents, backendNodeId: number, view: Rectangle) => Promise<T>;

export type PagePick<T> =
  { status: 'picked'; url: string; value: T } | { status: 'cancelled' | 'failed' | 'unavailable' };

export type PickOutcome =
  | { status: 'picked'; selection: ElementSelection }
  | { status: 'referenced'; tabId: TabId; reference: ReferenceCapture }
  | { status: 'cancelled' | 'failed' | 'agent-off' | 'not-local' };

export class PagePicker {
  private picking: PickSession | null = null;

  constructor(private readonly active: () => Tab | undefined) {}

  get isPicking(): boolean {
    return this.picking !== null;
  }

  cancelPicking(): void {
    this.picking?.cancel();
  }

  async pickElement(agentOn: boolean): Promise<PickOutcome> {
    const tab = this.active();
    const contents = liveContents(tab);
    if (!tab || !contents) return { status: 'cancelled' };
    if (!tab.agent) {
      if (!agentOn && isDevelopmentUrl(tab.url)) return { status: 'agent-off' };
      return this.pickReference(tab, contents);
    }
    this.picking?.cancel();
    const session = startPicking(contents);
    this.picking = session;
    contents.focus();
    const backendNodeId = await session.result;
    if (this.picking === session) this.picking = null;
    const runtime = tab.agent;
    if (backendNodeId === null || !runtime || contents.isDestroyed()) return { status: 'cancelled' };
    try {
      const selection = await captureSelection(contents, backendNodeId, tab);
      runtime.selections.push(selection);
      return { status: 'picked', selection };
    } catch (error) {
      console.warn(`[picker] could not read the element: ${(error as Error).message}`);
      return { status: 'failed' };
    }
  }

  private async pickReference(tab: Tab, contents: WebContents): Promise<PickOutcome> {
    if (tab.isPrivate || !/^https?:/.test(tab.url)) return { status: 'not-local' };
    return this.pickOnPage(tab, contents, 'reference', async (backendNodeId) => ({
      status: 'referenced',
      tabId: tab.id,
      reference: await captureReference(contents, backendNodeId, { url: tab.url, title: tab.title }),
    }));
  }

  async pickPage<T>(read: PageReader<T>): Promise<PagePick<T>> {
    const tab = this.active();
    const contents = liveContents(tab);
    if (!tab?.view || !contents) return { status: 'cancelled' };
    if (tab.isPrivate || !/^https?:/.test(tab.url)) return { status: 'unavailable' };
    return this.pickOnPage(tab, contents, 'page', async (backendNodeId) => ({
      status: 'picked',
      url: tab.url,
      value: await read(contents, backendNodeId, (tab.view as WebContentsView).getBounds()),
    }));
  }

  // Lets the user pick an element with the page's debugger attached, then reads it while the debugger is still held.
  private async pickOnPage<R>(
    tab: Tab,
    contents: WebContents,
    what: string,
    read: (backendNodeId: number) => Promise<R>,
  ): Promise<R | { status: 'cancelled' | 'failed' }> {
    this.picking?.cancel();
    try {
      attachDebugger(contents);
    } catch {
      return { status: 'failed' };
    }
    const session = startPicking(contents);
    this.picking = session;
    contents.focus();
    try {
      const backendNodeId = await session.result;
      if (backendNodeId === null || contents.isDestroyed()) return { status: 'cancelled' };
      return await read(backendNodeId);
    } catch (error) {
      console.warn(`[picker] could not read the ${what}: ${(error as Error).message}`);
      return { status: 'failed' };
    } finally {
      if (this.picking === session) this.picking = null;
      if (!contents.isDestroyed()) releaseDebugger(tab, contents);
    }
  }
}
