export const PRIVACY_SERVICES = {
  passwordSavingEnabled: 'savePasswords',
  autofillAddressEnabled: 'autofillAddresses',
  autofillCreditCardEnabled: 'autofillCards',
} as const;

export type PrivacyService = keyof typeof PRIVACY_SERVICES;
export type PrivacySetting = (typeof PRIVACY_SERVICES)[PrivacyService];

export interface PrivacyOverride {
  extensionId: string;
  value: boolean;
}

export type PrivacyOverrides = Partial<Record<PrivacyService, PrivacyOverride>>;

export type LevelOfControl =
  | 'not_controllable'
  | 'controlled_by_other_extensions'
  | 'controllable_by_this_extension'
  | 'controlled_by_this_extension';

export function isPrivacyService(value: unknown): value is PrivacyService {
  return typeof value === 'string' && Object.hasOwn(PRIVACY_SERVICES, value);
}

export function sanitizePrivacyOverrides(value: unknown, fallback: PrivacyOverrides): PrivacyOverrides {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback;
  const result: PrivacyOverrides = {};
  for (const [service, entry] of Object.entries(value)) {
    if (!isPrivacyService(service) || !entry || typeof entry !== 'object') continue;
    const { extensionId, value: enabled } = entry as Record<string, unknown>;
    if (typeof extensionId === 'string' && /^[a-p]{32}$/.test(extensionId) && typeof enabled === 'boolean')
      result[service] = { extensionId, value: enabled };
  }
  return result;
}

// An extension's choice wins over the user's while that extension is loaded, as in Chrome.
export function privacyServiceValue(
  values: Record<PrivacySetting, boolean> & { privacyOverrides: PrivacyOverrides },
  service: PrivacyService,
  loaded: (extensionId: string) => boolean,
): boolean {
  const override = values.privacyOverrides[service];
  return override && loaded(override.extensionId) ? override.value : values[PRIVACY_SERVICES[service]];
}

export function levelOfControl(
  overrides: PrivacyOverrides,
  service: PrivacyService,
  extensionId: string,
  loaded: (extensionId: string) => boolean,
): LevelOfControl {
  const owner = overrides[service]?.extensionId;
  if (owner === extensionId) return 'controlled_by_this_extension';
  return owner && loaded(owner) ? 'controlled_by_other_extensions' : 'controllable_by_this_extension';
}
