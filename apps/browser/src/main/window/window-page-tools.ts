import { ClipboardItem, clipboard } from 'electron';
import { t } from '../../shared/i18n.js';
import { canViewSource, formatAddress, type AddressFormat } from '../devtools/page-export.js';
import { formatLocation } from '../agent-bridge/component-source.js';
import { CAPTURE_AREA_SCRIPT, CAPTURE_AREA_WORLD_ID, captureRect } from './capture-area.js';
import type { PageReader } from '../tabs/tabs.js';
import type { AppContext } from './window-context.js';
import type { WindowAgentMessages } from './window-agent-messages.js';
import type { YalqenWindow } from './window.js';

export class WindowPageTools {
  private capturingArea = false;

  constructor(
    private readonly owner: Pick<YalqenWindow, 'tabs' | 'showNotice'>,
    private readonly settings: AppContext['settings'],
    private readonly messages: Pick<WindowAgentMessages, 'addPickedElement' | 'addPickedReference'>,
  ) {}

  async captureArea(): Promise<void> {
    const contents = this.owner.tabs.activeContents();
    if (!contents || this.capturingArea) return;
    this.capturingArea = true;
    try {
      contents.focus();
      this.owner.showNotice([t('capture.start'), t('picker.cancelHint')]);
      const selection: unknown = await contents.executeJavaScriptInIsolatedWorld(
        CAPTURE_AREA_WORLD_ID,
        [{ code: CAPTURE_AREA_SCRIPT }],
        true,
      );
      const rect = captureRect(selection, contents.getZoomFactor());
      if (!rect || contents.isDestroyed()) return;
      const image = await contents.capturePage(rect);
      if (image.isEmpty()) return;
      await clipboard.write([
        new ClipboardItem({ 'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' }) }),
      ]);
      this.owner.showNotice([t('capture.copied')]);
    } catch (error) {
      console.warn('[capture] could not capture the area:', error);
    } finally {
      this.capturingArea = false;
    }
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
