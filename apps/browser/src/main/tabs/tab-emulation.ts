import type { WebContents } from 'electron';
import type { DeviceId, PageOverrides, TabId } from '../../shared/types.js';
import {
  applyDeviceMetrics,
  resizeEmulation,
  rotateEmulation,
  scaleEmulation,
  type Emulation,
} from '../devtools/devices.js';
import { NO_OVERRIDES, hasOverrides } from '../devtools/page-overrides.js';
import type { PagePlacement } from './page-placement.js';
import { liveContents, type Tab } from './tab.js';
import { pushOverrides } from './tab-overrides.js';
import type { TabManagerOptions } from './tab-manager-options.js';

interface EmulationHost {
  active(): Tab | undefined;
  tabs: readonly Tab[];
  placement: Pick<PagePlacement, 'deviceFrame' | 'place' | 'clearDevice'>;
  changed(): void;
}

export class TabEmulation {
  constructor(
    private readonly options: Pick<TabManagerOptions, 'agentTracing' | 'requestRules'>,
    private readonly host: EmulationHost,
  ) {}

  toggleEmulation(deviceId: DeviceId): void {
    const tab = this.host.active();
    if (!tab) return;
    this.setEmulation(tab, tab.emulation ? null : { deviceId, landscape: false });
  }

  toggleResponsive(): void {
    const tab = this.host.active();
    if (!tab) return;
    const responsive = tab.emulation?.deviceId === 'responsive';
    this.setEmulation(tab, responsive ? null : { deviceId: 'responsive', landscape: false });
  }

  selectDevice(deviceId: DeviceId): void {
    const tab = this.host.active();
    if (!tab) return;
    this.setEmulation(tab, { deviceId, landscape: tab.emulation?.landscape ?? false });
  }

  rotateDevice(): void {
    const tab = this.host.active();
    if (!tab?.emulation) return;
    this.setEmulation(tab, rotateEmulation(tab.emulation));
  }

  resizeDevice(size: { width: number; height: number }): void {
    const tab = this.host.active();
    if (tab?.emulation) this.updateDeviceMetrics(tab, resizeEmulation(tab.emulation, size));
  }

  setDeviceScaleFactor(scaleFactor: number): void {
    const tab = this.host.active();
    if (tab?.emulation) this.updateDeviceMetrics(tab, scaleEmulation(tab.emulation, scaleFactor));
  }

  async restoreViewport(tabId: TabId, contents: WebContents): Promise<void> {
    if (contents.isDestroyed() || !contents.debugger.isAttached()) return;
    const tab = this.host.tabs.find((entry) => entry.id === tabId);
    if (tab && liveContents(tab) === contents && tab.emulation) {
      const frame = this.host.placement.deviceFrame(tab)!;
      await applyDeviceMetrics(contents, tab.emulation, frame.scale);
    } else {
      await contents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    }
  }

  activeOverrides(): PageOverrides {
    return this.host.active()?.overrides ?? NO_OVERRIDES;
  }

  updateOverrides(patch: Partial<PageOverrides>): void {
    const tab = this.host.active();
    const contents = liveContents(tab);
    if (!tab || !contents) return;
    const previous = tab.overrides;
    const next = { ...previous, ...patch };
    if ((Object.keys(next) as (keyof PageOverrides)[]).every((key) => next[key] === previous[key])) return;
    tab.overrides = next;
    this.host.changed();
    this.applyOverrides(tab, contents)
      .then(() => {
        const userAgentChanged = next.userAgent !== previous.userAgent;
        if (userAgentChanged && tab.overrides === next && !contents.isDestroyed() && contents.getURL() !== '') {
          contents.reload();
        }
      })
      .catch((error: unknown) => {
        console.warn('[overrides] could not apply page overrides:', error);
        if (tab.overrides !== next) return;
        tab.overrides = previous;
        this.host.changed();
        this.applyOverrides(tab, contents).catch(() => undefined);
      });
  }

  refreshRequestRules(): void {
    for (const tab of this.host.tabs) {
      const contents = liveContents(tab);
      if ((!tab.overrides.requestRules && !tab.agent) || !contents) continue;
      this.applyOverrides(tab, contents).catch((error: unknown) => {
        console.warn('[request-rules] could not refresh interception:', error);
      });
    }
  }

  applyOverrides(tab: Tab, contents: WebContents): Promise<void> {
    return pushOverrides(tab, contents, this.options.requestRules(), this.options.agentTracing());
  }

  private updateDeviceMetrics(tab: Tab, emulation: Emulation): void {
    if (emulation === tab.emulation) return;
    tab.emulation = emulation;
    if (tab.view) void this.host.placement.place(tab, tab.view, true);
    this.host.changed();
  }

  private setEmulation(tab: Tab, emulation: Emulation | null): void {
    const wasEmulated = tab.emulation !== null;
    tab.emulation = emulation;
    const view = tab.view;
    if (view) {
      const applied = emulation ? this.host.placement.place(tab, view) : this.host.placement.clearDevice(tab, view);
      void (applied ?? Promise.resolve()).then(async () => {
        const contents = view.webContents;
        if (hasOverrides(tab.overrides) && tab.view === view && !contents.isDestroyed()) {
          await this.applyOverrides(tab, contents).catch((error: unknown) => {
            console.warn('[overrides] could not restore page overrides:', error);
          });
        }
        if (wasEmulated !== (emulation !== null) && !contents.isDestroyed() && contents.getURL() !== '') {
          contents.reload();
        }
      });
    }
    this.host.changed();
  }
}
