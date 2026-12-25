import type { MenuItemConstructorOptions } from 'electron';
import { t } from '../../shared/i18n.js';
import type { SecurityState } from '../../shared/types.js';
import type { BlockedHost } from './blocked-requests.js';
import type { SiteProtection } from './site-protections.js';
import type { DarkChoice } from '../library/boosts.js';
import { permissionLabel, type Decision, type SitePermission } from './permissions.js';
import { siteDataItems, type SiteData, type SiteDataActions } from './site-data.js';

export function securityState(url: string, certificateException = false): SecurityState {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'https:') return certificateException ? 'dangerous' : 'secure';
    if (protocol === 'http:') return 'insecure';
  } catch {}
  return 'local';
}

const stateText = (state: SecurityState): string => t(`siteInfo.${state}`);

const MAX_BLOCKED_HOSTS = 12;

interface SiteInfo {
  url: string;
  security: SecurityState;
  permissions: { kind: SitePermission; decision: Decision }[];
  data?: SiteData;
  dark?: DarkChoice;
  keepAwake?: boolean;
  protections?: {
    adBlocking: boolean;
    blockThirdPartyCookies: boolean;
    adBlockingEnabled: boolean;
    cookieBlockingEnabled: boolean;
    blockedHosts?: BlockedHost[];
  };
}

interface SiteInfoActions extends SiteDataActions {
  revokeCertificateException(): void;
  showCertificateDetails?(): void;
  setProtection?(kind: SiteProtection, blocked: boolean): void;
  setDark?(choice: DarkChoice): void;
  setKeepAwake?(awake: boolean): void;
  setPermission(kind: SitePermission, decision: Decision | null): void;
}

function blockedAds(hosts: readonly BlockedHost[]): MenuItemConstructorOptions[] {
  if (hosts.length === 0) return [];
  const listed = hosts.slice(0, MAX_BLOCKED_HOSTS);
  const more = hosts.length - listed.length;
  return [
    {
      label: t('siteInfo.blockedAds', { count: hosts.reduce((sum, { count }) => sum + count, 0) }),
      submenu: [
        ...listed.map(({ host, count }) => ({ label: `${host} · ${count}`, enabled: false })),
        ...(more > 0 ? [{ label: t('siteInfo.blockedMore', { count: more }), enabled: false }] : []),
      ],
    },
  ];
}

const decisionText = (decision: Decision): string => t(decision === 'allow' ? 'siteInfo.allowed' : 'siteInfo.blocked');

export function siteInfoTemplate(info: SiteInfo, actions: SiteInfoActions): MenuItemConstructorOptions[] {
  let host = info.url;
  try {
    host = new URL(info.url).host || info.url;
  } catch {}
  return [
    { label: host, enabled: false },
    { label: stateText(info.security), enabled: false },
    ...(info.url.startsWith('https:') && actions.showCertificateDetails
      ? [{ label: t('certificate.title'), click: actions.showCertificateDetails }]
      : []),
    ...(info.security === 'dangerous'
      ? [
          { type: 'separator' as const },
          { label: t('siteInfo.reenableCertificateWarnings'), click: actions.revokeCertificateException },
        ]
      : []),
    ...(info.protections
      ? [
          { type: 'separator' as const },
          {
            label: t('siteInfo.blockAds'),
            type: 'checkbox' as const,
            checked: info.protections.adBlocking,
            enabled: info.protections.adBlockingEnabled,
            click: (item: Electron.MenuItem) => actions.setProtection?.('adBlocking', item.checked),
          },
          ...blockedAds(info.protections.blockedHosts ?? []),
          {
            label: t('siteInfo.blockThirdPartyCookies'),
            type: 'checkbox' as const,
            checked: info.protections.blockThirdPartyCookies,
            enabled: info.protections.cookieBlockingEnabled,
            click: (item: Electron.MenuItem) => actions.setProtection?.('blockThirdPartyCookies', item.checked),
          },
        ]
      : []),
    ...(info.dark
      ? [
          { type: 'separator' as const },
          {
            label: t('siteInfo.dark'),
            submenu: (
              [
                [t('siteInfo.darkDefault'), 'default'],
                [t('siteInfo.darkAlways'), 'always'],
                [t('siteInfo.darkNever'), 'never'],
              ] as const
            ).map(([label, choice]) => ({
              label,
              type: 'radio' as const,
              checked: choice === info.dark,
              click: () => actions.setDark?.(choice),
            })),
          },
        ]
      : []),
    ...(info.keepAwake !== undefined
      ? [
          ...(info.dark ? [] : [{ type: 'separator' as const }]),
          {
            label: t('siteInfo.keepAwake'),
            type: 'checkbox' as const,
            checked: info.keepAwake,
            click: (item: Electron.MenuItem) => actions.setKeepAwake?.(item.checked),
          },
        ]
      : []),
    ...(info.permissions.length > 0 ? [{ type: 'separator' as const }] : []),
    ...info.permissions.map(({ kind, decision }): MenuItemConstructorOptions => ({
      label: t('siteInfo.permissionStatus', { permission: permissionLabel(kind), decision: decisionText(decision) }),
      submenu: (
        [
          [t('siteInfo.ask'), null],
          [t('siteInfo.allow'), 'allow'],
          [t('siteInfo.block'), 'deny'],
        ] as const
      ).map(([label, choice]) => ({
        label: choice === null && kind === 'popups' ? t('siteInfo.defaultBlock') : label,
        type: 'radio' as const,
        checked: choice === decision,
        click: () => actions.setPermission(kind, choice),
      })),
    })),
    ...(info.data ? siteDataItems(info.data, actions) : []),
  ];
}
