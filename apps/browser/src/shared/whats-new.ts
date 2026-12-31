import type { MessageKey } from './i18n.js';

export type WhatsNewArt =
  | 'split'
  | 'subtitles'
  | 'translate'
  | 'proxy'
  | 'vpn'
  | 'player'
  | 'pet'
  | 'archive'
  | 'blocked'
  | 'keyboard'
  | 'reading'
  | 'web-app'
  | 'report'
  | 'private-tab'
  | 'settings'
  | 'extensions'
  | 'background-tab'
  | 'move-tab'
  | 'pinned-tab'
  | 'mini-window'
  | 'badge'
  | 'faded'
  | 'mini-extensions'
  | 'permissions'
  | 'extension-menu'
  | 'new-year'
  | 'drag'
  | 'silent-update'
  | 'web-files'
  | 'update';

interface WhatsNewItem {
  art: WhatsNewArt;
  title: MessageKey;
  body: MessageKey;
  platform?: string;
}

export interface WhatsNewRelease {
  version: string;
  items: WhatsNewItem[];
}

/**
 * Newest first. A feature that users can see adds its card in the same change, under the next patch version;
 * see RELEASING.md. A release that lists features without a card fails whats-new.test.mjs.
 */
export const WHATS_NEW: readonly WhatsNewRelease[] = [
  {
    version: '0.5.36',
    items: [
      { art: 'new-year', title: 'whatsNew.newYearTitle', body: 'whatsNew.newYearBody' },
      { art: 'extensions', title: 'whatsNew.dragExtensionsTitle', body: 'whatsNew.dragExtensionsBody' },
      { art: 'permissions', title: 'whatsNew.permissionsTitle', body: 'whatsNew.permissionsBody' },
      { art: 'extension-menu', title: 'whatsNew.extensionMenusTitle', body: 'whatsNew.extensionMenusBody' },
    ],
  },
  {
    version: '0.5.35',
    items: [
      { art: 'vpn', title: 'whatsNew.vpnTitle', body: 'whatsNew.vpnBody' },
      { art: 'move-tab', title: 'whatsNew.moveTabTitle', body: 'whatsNew.moveTabBody' },
      { art: 'drag', title: 'whatsNew.dragTitle', body: 'whatsNew.dragBody' },
      { art: 'extensions', title: 'whatsNew.extensionPinsTitle', body: 'whatsNew.extensionPinsBody' },
      { art: 'background-tab', title: 'whatsNew.backgroundTitle', body: 'whatsNew.backgroundBody' },
      { art: 'pinned-tab', title: 'whatsNew.pinnedTabsTitle', body: 'whatsNew.pinnedTabsBody' },
      { art: 'faded', title: 'whatsNew.fadedTitle', body: 'whatsNew.fadedBody' },
      { art: 'mini-window', title: 'whatsNew.miniWindowTitle', body: 'whatsNew.miniWindowBody' },
      { art: 'mini-extensions', title: 'whatsNew.miniExtensionsTitle', body: 'whatsNew.miniExtensionsBody' },
      { art: 'update', title: 'whatsNew.downloadsTitle', body: 'whatsNew.downloadsBody' },
      { art: 'private-tab', title: 'whatsNew.privateTabTitle', body: 'whatsNew.privateTabBody' },
      { art: 'settings', title: 'whatsNew.settingsTitle', body: 'whatsNew.settingsBody' },
      { art: 'badge', title: 'whatsNew.badgeTitle', body: 'whatsNew.badgeBody' },
      {
        art: 'silent-update',
        title: 'whatsNew.silentUpdateTitle',
        body: 'whatsNew.silentUpdateBody',
        platform: 'win32',
      },
      { art: 'web-files', title: 'whatsNew.webFilesTitle', body: 'whatsNew.webFilesBody', platform: 'win32' },
    ],
  },
  {
    version: '0.5.34',
    items: [
      { art: 'archive', title: 'whatsNew.archiveTitle', body: 'whatsNew.archiveBody' },
      { art: 'blocked', title: 'whatsNew.blockedTitle', body: 'whatsNew.blockedBody' },
      { art: 'keyboard', title: 'whatsNew.keyboardTitle', body: 'whatsNew.keyboardBody' },
      { art: 'reading', title: 'whatsNew.readingTitle', body: 'whatsNew.readingBody' },
      { art: 'web-app', title: 'whatsNew.webAppsTitle', body: 'whatsNew.webAppsBody' },
      { art: 'report', title: 'whatsNew.reportTitle', body: 'whatsNew.reportBody' },
    ],
  },
  {
    version: '0.5.33',
    items: [{ art: 'pet', title: 'whatsNew.petTitle', body: 'whatsNew.petBody' }],
  },
  {
    version: '0.5.30',
    items: [
      { art: 'proxy', title: 'whatsNew.proxyTitle', body: 'whatsNew.proxyBody' },
      { art: 'player', title: 'whatsNew.playerTitle', body: 'whatsNew.playerBody' },
      { art: 'translate', title: 'whatsNew.translateTitle', body: 'whatsNew.translateBody' },
      { art: 'split', title: 'whatsNew.splitTitle', body: 'whatsNew.splitBody' },
      { art: 'subtitles', title: 'whatsNew.subtitlesTitle', body: 'whatsNew.subtitlesBody' },
    ],
  },
];

export const WhatsNewChannel = {
  close: 'yalqen-whats-new:close',
  install: 'yalqen-whats-new:install',
  colors: 'yalqen-whats-new:colors',
} as const;

/** The colors of the active space. */
export interface WhatsNewColors {
  accent: string;
  tint: string | null;
}

export interface WhatsNewApi {
  onColors(listener: (colors: WhatsNewColors) => void): void;
  close(): void;
  installUpdate(): void;
}

export function itemsFor(release: WhatsNewRelease | undefined, platform: string): WhatsNewItem[] {
  return release?.items.filter((item) => !item.platform || item.platform === platform) ?? [];
}

const DOTS = 7;

/** At most seven step dots show, and the row follows the step, so a release can hold any number of features. */
export function stepDot(index: number, step: number, total: number): 'shown' | 'edge' | 'hidden' {
  const first = Math.max(0, Math.min(step - Math.floor(DOTS / 2), total - DOTS));
  const last = Math.min(first + DOTS, total) - 1;
  if (index < first || index > last) return 'hidden';
  return (index === first && first > 0) || (index === last && last < total - 1) ? 'edge' : 'shown';
}

function isNewer(version: string, than: string): boolean {
  return version.localeCompare(than, 'en', { numeric: true }) > 0;
}

/** `seen` is null for a profile that has never recorded a version, such as one from before this card existed. */
export function releaseToAnnounce(
  version: string,
  seen: string | null,
  platform: string,
  releases: readonly WhatsNewRelease[] = WHATS_NEW,
): WhatsNewRelease | null {
  if (seen !== null && !isNewer(version, seen)) return null;
  const release = releases.find((entry) => entry.version === version);
  return release && itemsFor(release, platform).length > 0 ? release : null;
}
