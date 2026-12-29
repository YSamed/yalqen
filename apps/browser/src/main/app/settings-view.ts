import { app } from 'electron';
import { t } from '../../shared/i18n.js';
import type { SettingsView } from '../../shared/types.js';
import { DEFAULT_SPACE_ID } from '../../shared/workspaces.js';
import { SEARCH_ENGINES, isValidSearchTemplate } from '../address-bar/search.js';
import type { WorkspaceStore } from '../library/workspaces.js';
import type { ProxyControl } from '../privacy/proxy.js';
import type { LocalThreatLists } from '../privacy/threat-lists.js';
import { isDefaultBrowser } from './default-browser.js';
import type { createPrivacyServices } from './privacy-services.js';
import type { SettingsStore } from './settings.js';
import type { Updater } from './updater.js';

interface SettingsViewOptions {
  settings: Pick<SettingsStore, 'get'>;
  updater: Pick<Updater, 'status'>;
  threatLists: Pick<LocalThreatLists, 'view'>;
  workspaces: Pick<WorkspaceStore, 'spaces' | 'profiles'>;
  privacyServices: Pick<ReturnType<typeof createPrivacyServices>, 'controllers'>;
  proxy: Pick<ProxyControl, 'status'>;
  proxyExtension(): string | null;
}

export function settingsViewOf({
  settings,
  updater,
  threatLists,
  workspaces,
  privacyServices,
  proxy,
  proxyExtension,
}: SettingsViewOptions): SettingsView {
  const { version: _version, ...values } = settings.get();
  return {
    values,
    downloadDirectory: values.downloadDirectory ?? app.getPath('downloads'),
    defaultBrowser: isDefaultBrowser(),
    engines: SEARCH_ENGINES.map(({ id, label }) => ({ id, label })),
    customTemplateValid: isValidSearchTemplate(values.customSearchTemplate),
    version: app.getVersion(),
    update: updater.status(),
    threatLists: threatLists.view(),
    spaces: [{ id: DEFAULT_SPACE_ID, name: t('spaces.default'), icon: null }, ...workspaces.spaces()],
    spaceShares: workspaces.profiles(),
    privacyControllers: privacyServices.controllers(values.privacyOverrides),
    proxyStatus: proxy.status(),
    proxyExtension: proxyExtension(),
  };
}
