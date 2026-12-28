import { ClipboardItem, WebContentsView, clipboard, type BaseWindow, type WebContents } from 'electron';
import { t } from '../../shared/i18n.js';
import { canViewSource, formatAddress, type AddressFormat } from '../devtools/page-export.js';
import { pngDataUrl, pngOf } from '../devtools/png-encoder.js';
import { formatLocation } from '../agent-bridge/component-source.js';
import {
  CAPTURE_AREA_SCRIPT,
  CAPTURE_AREA_WORLD_ID,
  FROZEN_WINDOW_PAGE,
  captureRect,
  frozenWindowScript,
} from './capture-area.js';
import { createOverlayView, raiseToTop } from './overlay-view.js';
import type { PageReader } from '../tabs/tabs.js';
import type { AppContext } from './window-context.js';
import type { WindowAgentMessages } from './window-agent-messages.js';
import type { YalqenWindow } from './window.js';

const LAYER_CAPTURE_MS = 2000;

async function windowLayers(window: BaseWindow): Promise<Parameters<typeof frozenWindowScript>[0]> {
  const views = window.contentView.children.filter((view) => view instanceof WebContentsView && view.getVisible());
  const layers = await Promise.all(
    (views as WebContentsView[]).map(async (view) => {
      // A crashed or frozen page may never answer; the rest of the window is still worth a picture.
      const image = await Promise.race([
        view.webContents.capturePage().catch(() => null),
        new Promise<null>((resolve) => setTimeout(resolve, LAYER_CAPTURE_MS, null)),
      ]);
      return image && !image.isEmpty() ? [{ ...view.getBounds(), src: await pngDataUrl(image) }] : [];
    }),
  );
  return layers.flat();
}

export class WindowPageTools {
  private capturingArea = false;
  private frozen: WebContentsView | null = null;

  constructor(
    private readonly owner: Pick<YalqenWindow, 'tabs' | 'window' | 'showNotice'>,
    private readonly settings: AppContext['settings'],
    private readonly messages: Pick<WindowAgentMessages, 'addPickedElement' | 'addPickedReference'>,
  ) {}

  async captureArea(): Promise<void> {
    const contents = this.owner.tabs.activeContents();
    if (contents) await this.capture(() => this.copyArea(contents));
  }

  /** Lets the person mark part of the whole window, interface included; false when nothing was copied. */
  captureWindowArea(): Promise<boolean> {
    return this.capture(async () => {
      const { window } = this.owner;
      const view = createOverlayView();
      const contents = view.webContents;
      const close = () => {
        if (!window.isDestroyed()) window.contentView.removeChildView(view);
        if (!contents.isDestroyed()) contents.close();
      };
      // Windows crashes when a view goes away while its window is still closing.
      const closeSoon = () => setImmediate(close);
      try {
        const layers = await windowLayers(window);
        await contents.loadURL(FROZEN_WINDOW_PAGE);
        await contents.executeJavaScript(frozenWindowScript(layers));
        if (window.isDestroyed()) return false;
        const { width, height } = window.getContentBounds();
        view.setBounds({ x: 0, y: 0, width, height });
        window.contentView.addChildView(view);
        this.frozen = view;
        window.once('resize', closeSoon);
        window.once('closed', closeSoon);
        return await this.copyArea(contents);
      } finally {
        this.frozen = null;
        if (!window.isDestroyed()) {
          window.off('resize', closeSoon);
          window.off('closed', closeSoon);
          this.owner.tabs.focusActive();
        }
        close();
      }
    });
  }

  keepOnTop(): void {
    if (this.frozen) raiseToTop(this.owner.window, this.frozen);
  }

  private async capture(run: () => Promise<boolean>): Promise<boolean> {
    if (this.capturingArea) return false;
    this.capturingArea = true;
    try {
      return await run();
    } catch (error) {
      console.warn('[capture] could not capture the area:', error);
      this.owner.showNotice([t('capture.failed')]);
      return false;
    } finally {
      this.capturingArea = false;
    }
  }

  private async copyArea(contents: WebContents): Promise<boolean> {
    contents.focus();
    this.owner.showNotice([t('capture.start'), t('picker.cancelHint')]);
    // Rejects when the page goes away during the selection, which is a cancel.
    const selection: unknown = await contents
      .executeJavaScriptInIsolatedWorld(CAPTURE_AREA_WORLD_ID, [{ code: CAPTURE_AREA_SCRIPT }], true)
      .catch(() => null);
    const rect = contents.isDestroyed() ? null : captureRect(selection, contents.getZoomFactor());
    if (!rect) return false;
    const image = await contents.capturePage(rect);
    if (image.isEmpty()) return false;
    await clipboard.write([
      new ClipboardItem({ 'image/png': new Blob([new Uint8Array(await pngOf(image))], { type: 'image/png' }) }),
    ]);
    this.owner.showNotice([t('capture.copied')]);
    return true;
  }

  async pickElement(): Promise<void> {
    if (this.owner.tabs.isPicking) {
      this.owner.tabs.cancelPicking();
      return;
    }
    const picking = this.owner.tabs.pickElement(this.settings.get().agentBridge);
    if (this.owner.tabs.isPicking) this.owner.showNotice([t('picker.start'), t('picker.cancelHint')]);
    const outcome = await picking;
    switch (outcome.status) {
      case 'picked': {
        const { id, label, component: react } = outcome.selection;
        clipboard.writeText(id);
        this.messages.addPickedElement(outcome.selection);
        const detail = react.source ? formatLocation(react.source) : react.component ? label : null;
        this.owner.showNotice(
          [t('picker.selected', { label: react.component ?? label }), detail, t('picker.copied', { id })].filter(
            (line) => line !== null,
          ),
        );
        break;
      }
      case 'referenced':
        this.messages.addPickedReference(outcome.tabId, outcome.reference);
        this.owner.showNotice([t('picker.referenced', { label: outcome.reference.label }), t('picker.referenceHint')]);
        break;
      case 'agent-off':
        this.owner.showNotice([t('picker.off')]);
        break;
      case 'not-local':
        this.owner.showNotice([t('picker.notLocal')]);
        break;
      case 'failed':
        this.owner.showNotice([t('picker.failed')]);
        break;
    }
  }

  async pickOnPage<T>(read: PageReader<T>): Promise<{ url: string; value: T } | null> {
    if (this.owner.tabs.isPicking) {
      this.owner.tabs.cancelPicking();
      return null;
    }
    const picking = this.owner.tabs.pickPage(read);
    if (this.owner.tabs.isPicking) this.owner.showNotice([t('pagePicker.start'), t('picker.cancelHint')]);
    const outcome = await picking;
    if (outcome.status === 'picked') return outcome;
    if (outcome.status === 'failed') this.owner.showNotice([t('picker.failed')]);
    if (outcome.status === 'unavailable') this.owner.showNotice([t('pagePicker.unavailable')]);
    return null;
  }

  copyAddress(format: AddressFormat, page = this.owner.tabs.activePage()): void {
    if (page && canViewSource(page.url)) {
      clipboard.writeText(formatAddress(format, page.url, page.title, this.settings.get().stripTrackingOnCopy));
    }
  }
}
