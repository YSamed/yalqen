import { app, nativeTheme } from 'electron';
import { accentHex } from '../../shared/accent.js';
import { HISTORY_URL } from '../../shared/types.js';
import type { AgentBridge } from '../agent-bridge/bridge.js';
import type { ExtensionBridge } from '../extensions/extension-bridge.js';
import type { ExtensionManager } from '../extensions/extensions.js';
import type { installBoosts } from '../library/boost-handlers.js';
import type { FolderSync } from '../library/folder-sync.js';
import type { ScreenshotWatcher } from '../library/screenshot-watcher.js';
import { setPageAccent } from '../pages/responses.js';
import type { AdBlocker } from '../privacy/adblock.js';
import { hostResolverOptions } from '../privacy/https-only.js';
import type { ProfileStores } from '../privacy/profile-stores.js';
import type { ProxyControl } from '../privacy/proxy.js';
import type { LocalThreatLists } from '../privacy/threat-lists.js';
import type { SharedTabs } from '../tabs/shared-tabs.js';
import type { TabManager } from '../tabs/tabs.js';
import { refreshAppBadge } from './app-badge.js';
import type { createPrivacyServices } from './privacy-services.js';
import type { Settings, SettingsStore } from './settings.js';
import type { Updater } from './updater.js';
import type { WindowRegistry } from './window-registry.js';

interface SettingsEffects {
  settings: Pick<SettingsStore, 'get' | 'update'>;
  registry: Pick<WindowRegistry, 'each' | 'pushState' | 'reloadPages'>;
  threatLists: Pick<LocalThreatLists, 'update'>;
  proxy: Pick<ProxyControl, 'apply'>;
  boosts: Pick<ReturnType<typeof installBoosts>, 'refreshAll'>;
  profileStores: Pick<ProfileStores, 'loaded'>;
  sharedTabs: Pick<SharedTabs<TabManager>, 'join' | 'leave'>;
  updater: Pick<Updater, 'schedule'>;
  extensions: Pick<ExtensionManager, 'scheduleUpdates'> | null;
  screenshots: Pick<ScreenshotWatcher, 'setEnabled'>;
  agentBridge: Pick<AgentBridge, 'sync'>;
  adBlocker: Pick<AdBlocker, 'setEnabled'>;
  extensionBridge: Pick<ExtensionBridge, 'privacyChanged' | 'proxy'>;
  privacyServices: Pick<ReturnType<typeof createPrivacyServices>, 'changed'>;
  folderSync(): Pick<FolderSync, 'start' | 'changed'> | null;
  blockCookies(blocked: boolean): void;
  refreshAppMenu(): void;
  broadcast(): void;
}

const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

function applyLook(previous: Settings, next: Settings, { registry, boosts, refreshAppMenu }: SettingsEffects): void {
  nativeTheme.themeSource = next.theme;
  if (next.darkSites !== previous.darkSites) refreshAppMenu();
  if (next.siteBadges !== previous.siteBadges) refreshAppBadge();
  if (
    next.darkSites !== previous.darkSites ||
    differs([next.darkSitesAlways, next.darkSitesNever], [previous.darkSitesAlways, previous.darkSitesNever])
  ) {
    boosts.refreshAll();
    registry.each((window) => window.tabs.refreshPageColors());
  }
  if (next.accentColor !== previous.accentColor) {
    setPageAccent(accentHex(next.accentColor));
    registry.each((window) => window.tabs.syncNewTabMarkColors());
  }
}

function applyTabs(previous: Settings, next: Settings, { registry, profileStores, sharedTabs }: SettingsEffects): void {
  if (
    next.discardAfterMinutes > 0 !== previous.discardAfterMinutes > 0 ||
    differs(next.keepAwakeSites, previous.keepAwakeSites)
  )
    registry.each((window) => window.tabs.applyFreezeSetting());
  if (next.historyMonths !== previous.historyMonths) {
    for (const library of profileStores.loaded()) library.history.expire();
    registry.reloadPages(HISTORY_URL);
  }
  if (next.sameTabsEveryWindow && !previous.sameTabsEveryWindow) sharedTabs.join();
  if (!next.sameTabsEveryWindow && previous.sameTabsEveryWindow) sharedTabs.leave();
}

function applyServices(previous: Settings, next: Settings, effects: SettingsEffects): void {
  const { registry, updater, extensions, screenshots, agentBridge, adBlocker, extensionBridge } = effects;
  if (next.autoUpdate !== previous.autoUpdate) updater.schedule();
  if (next.autoUpdateExtensions !== previous.autoUpdateExtensions) extensions?.scheduleUpdates();
  if (process.platform === 'darwin') screenshots.setEnabled(next.screenshotsInDownloads);
  if (next.agentBridge !== previous.agentBridge) void agentBridge.sync();
  else if (next.agentOrigins !== previous.agentOrigins) registry.each((window) => window.tabs.syncAgent());
  if (next.agentTracing !== previous.agentTracing) registry.each((window) => window.tabs.refreshRequestRules());
  adBlocker.setEnabled(next.adBlocking);
  effects.blockCookies(next.blockThirdPartyCookies);
  for (const service of effects.privacyServices.changed(previous, next)) extensionBridge.privacyChanged(service);
  if (differs(next.proxy, previous.proxy)) extensionBridge.proxy.changed();
}

// Saves a settings change and brings everything that follows a setting in line with it.
export function createSettingsUpdater(effects: SettingsEffects): (patch: unknown) => Settings | null {
  const { settings, registry, threatLists, proxy, folderSync, refreshAppMenu, broadcast } = effects;
  return (patch) => {
    const previous = settings.get();
    const next = settings.update(patch);
    if (!next || next === previous) return next;
    if (differs(next.shortcuts, previous.shortcuts)) refreshAppMenu();
    if (next.threatProtection && !previous.threatProtection) void threatLists.update();
    if (next.defaultZoom !== previous.defaultZoom) registry.each((window) => window.tabs.applyDefaultZoom());
    if (next.secureDns !== previous.secureDns) app.configureHostResolver(hostResolverOptions(next.secureDns));
    proxy.apply(next.proxy);
    applyLook(previous, next, effects);
    applyTabs(previous, next, effects);
    applyServices(previous, next, effects);
    registry.pushState();
    broadcast();
    if (next.syncFolder !== previous.syncFolder) folderSync()?.start();
    else folderSync()?.changed();
    return next;
  };
}
