import { AUTO_ARCHIVE_HOURS } from '../../shared/types.js';

const ARCHIVE_CHECK_MS = 5 * 60_000;
const HOUR_MS = 3_600_000;

export interface ArchiveCandidate {
  active: boolean;
  pinned: boolean;
  private: boolean;
  loading: boolean;
  playing: boolean;
  devToolsOpen: boolean;
  edited: boolean;
  autoReload: boolean;
  hasLiveChild: boolean;
  inactiveSince: number;
}

export function isAutoArchiveHours(value: unknown): value is (typeof AUTO_ARCHIVE_HOURS)[number] {
  return (AUTO_ARCHIVE_HOURS as readonly unknown[]).includes(value);
}

export function shouldArchive(tab: ArchiveCandidate, now: number, hours: number): boolean {
  if (hours <= 0 || now - tab.inactiveSince < hours * HOUR_MS) return false;
  return !(
    tab.active ||
    tab.pinned ||
    tab.private ||
    tab.loading ||
    tab.playing ||
    tab.devToolsOpen ||
    tab.edited ||
    tab.autoReload ||
    tab.hasLiveChild
  );
}

export const OFFERED_ARCHIVE_HOURS = 24;
const OFFER_MIN_TABS = 5;

interface ArchiveOfferSettings {
  autoArchiveHours: number;
  autoArchiveOfferDismissed: boolean;
}

/** How many tabs the new tab page offers to archive; 0 shows no offer. */
export function archiveOfferCount(
  settings: ArchiveOfferSettings,
  tabSets: readonly Pick<ArchivableTabs, 'archivableLinks'>[],
  now: number,
): number {
  if (settings.autoArchiveHours > 0 || settings.autoArchiveOfferDismissed) return 0;
  // Windows that mirror each other hold the same tab under one link.
  const links = new Set(tabSets.flatMap((tabs) => tabs.archivableLinks(now, OFFERED_ARCHIVE_HOURS)));
  return links.size >= OFFER_MIN_TABS ? links.size : 0;
}

interface ArchivableTabs {
  archivableLinks(now: number, hours: number): string[];
  archiveInactive(now: number, hours: number): number;
}

interface AutoArchiveHost {
  tabSets(): ArchivableTabs[];
  afterHours(): number;
}

export function startAutoArchive(host: AutoArchiveHost): () => void {
  const timer = setInterval(() => {
    const hours = host.afterHours();
    if (hours === 0) return;
    for (const tabs of host.tabSets()) tabs.archiveInactive(Date.now(), hours);
  }, ARCHIVE_CHECK_MS);
  return () => clearInterval(timer);
}
