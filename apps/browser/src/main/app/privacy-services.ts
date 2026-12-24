import type { Session } from 'electron';
import {
  PRIVACY_SERVICES,
  levelOfControl,
  privacyServiceValue,
  type PrivacyOverrides,
  type PrivacyService,
} from '../../shared/privacy-services.js';
import type { SettingsValues } from '../../shared/types.js';
import type { PrivacyServicesHost } from '../extensions/extension-privacy.js';

interface PrivacyServiceOptions {
  daily: Session;
  settings: { get(): SettingsValues };
  updateSettings(patch: unknown): void;
  webRtcPolicy(): string;
}

// The browser features an extension may switch off through chrome.privacy, and who holds each switch.
export function createPrivacyServices({ daily, settings, updateSettings, webRtcPolicy }: PrivacyServiceOptions) {
  const loaded = (id: string) => !!daily.extensions.getExtension(id);
  const enabled = (service: PrivacyService) => privacyServiceValue(settings.get(), service, loaded);
  const host: PrivacyServicesHost = {
    get: (id, service) => ({
      value: enabled(service),
      levelOfControl: levelOfControl(settings.get().privacyOverrides, service, id, loaded),
    }),
    set: (id, service, value) => {
      const { [service]: current, ...rest } = settings.get().privacyOverrides;
      if (value === null && current?.extensionId !== id) return;
      updateSettings({ privacyOverrides: value === null ? rest : { ...rest, [service]: { extensionId: id, value } } });
    },
    webRtcPolicy,
  };
  return {
    enabled,
    host,
    forget: (id: string) => {
      const overrides = settings.get().privacyOverrides;
      const kept = Object.fromEntries(Object.entries(overrides).filter(([, override]) => override.extensionId !== id));
      if (Object.keys(kept).length < Object.keys(overrides).length) updateSettings({ privacyOverrides: kept });
    },
    controllers: (overrides: PrivacyOverrides) =>
      Object.fromEntries(
        Object.entries(overrides).flatMap(([service, { extensionId }]) => {
          const name = daily.extensions.getExtension(extensionId)?.name;
          return name ? [[service, name]] : [];
        }),
      ),
    changed: (previous: SettingsValues, next: SettingsValues): PrivacyService[] =>
      (Object.keys(PRIVACY_SERVICES) as PrivacyService[]).filter(
        (service) =>
          privacyServiceValue(next, service, loaded) !== privacyServiceValue(previous, service, loaded) ||
          next.privacyOverrides[service]?.extensionId !== previous.privacyOverrides[service]?.extensionId,
      ),
  };
}
