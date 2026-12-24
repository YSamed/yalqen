import { getLocale, t } from '../../shared/i18n';
import type { SiteStorageEntry } from '../../shared/site-storage';
import type { PermissionDecision, SettingsValues, SitePermission, SitePermissionsView } from '../../shared/types';

const EXCEPTION_KEYS = ['adBlockExceptions', 'thirdPartyCookieExceptions', 'keepAwakeSites'] as const;

export type ExceptionKey = (typeof EXCEPTION_KEYS)[number];

export interface SiteException {
  key: ExceptionKey;
  origin: string;
}

export interface OriginPermission {
  origin: string;
  host: string;
  kind: SitePermission;
  decision: PermissionDecision;
}

export interface Site {
  domain: string;
  permissions: OriginPermission[];
  exceptions: SiteException[];
  storage?: SiteStorageEntry;
}

/** Sites with a saved permission or exception. An exception switched off here stays listed, so it can go back on. */
export function configuredSites(
  permissions: SitePermissionsView | null,
  values: Pick<SettingsValues, ExceptionKey>,
  switchedOff: readonly SiteException[],
  domainOf: (hostname: string) => string,
): Site[] {
  const sites: Record<string, Site> = {};
  const siteOf = (origin: string) => {
    const domain = domainOf(new URL(origin).hostname);
    return (sites[domain] ??= { domain, permissions: [], exceptions: [] });
  };
  for (const { origin, permissions: list } of permissions?.sites ?? []) {
    for (const { kind, decision } of list)
      siteOf(origin).permissions.push({ origin, host: new URL(origin).host, kind, decision });
  }
  for (const key of EXCEPTION_KEYS) {
    const off = switchedOff.filter((item) => item.key === key && !values[key].includes(item.origin));
    for (const origin of [...values[key], ...off.map((item) => item.origin)])
      siteOf(origin).exceptions.push({ key, origin });
  }
  return Object.values(sites).sort((a, b) => a.domain.localeCompare(b.domain));
}

export function sizeLabel(bytes: number): string {
  let unit = 0;
  while (bytes >= 1024 && unit < 3) {
    bytes /= 1024;
    unit++;
  }
  return `${bytes.toLocaleString(getLocale(), { maximumFractionDigits: unit ? 1 : 0 })} ${['B', 'KB', 'MB', 'GB'][unit]}`;
}

export function permissionLabel(entry: OriginPermission, domain: string): string {
  const kind = t(`permissions.${entry.kind}`);
  const host = entry.host.replace(/:\d+$/, '');
  const subdomain = host === domain ? '' : host.slice(0, -domain.length - 1);
  return subdomain ? `${kind} · ${subdomain}` : kind;
}
