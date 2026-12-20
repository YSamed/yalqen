import type { TabSnapshot } from '../../shared/types.js';
import { securityState } from '../privacy/site-info.js';
import { liveContents, type Tab } from './tab.js';
import { episodePreview } from '../agent-bridge/timeline.js';
import type { TabTranslation } from './tab-translation.js';
import type { TabManagerOptions } from './tab-manager-options.js';

export function tabSnapshot(
  tab: Tab,
  options: Pick<TabManagerOptions, 'isBookmarked' | 'siteDark' | 'hasCertificateException' | 'sitePrompt'>,
  translation: Pick<TabTranslation, 'available'>,
): TabSnapshot {
  const history = liveContents(tab)?.navigationHistory;
  return {
    id: tab.id,
    title: tab.title,
    url: tab.url,
    faviconUrl: tab.faviconUrl,
    pageColor: tab.pageColor,
    live: tab.view !== null,
    frozen: tab.frozen,
    loading: tab.loading,
    loadingSince: tab.loadingSince,
    pinned: tab.pinnedUrl !== null,
    group: tab.group,
    isPrivate: tab.isPrivate,
    developer: tab.developer,
    bookmarked: options.isBookmarked(tab.url, tab.space),
    dark: tab.isPrivate || tab.developer || !/^https?:/.test(tab.url) ? undefined : options.siteDark?.(tab.url),
    security: tab.failed ? 'local' : securityState(tab.url, options.hasCertificateException(tab.url)),
    blockedPopups: tab.blockedPopups.length,
    prompt: options.sitePrompt?.(liveContents(tab)) ?? null,
    overrides: tab.overrides,
    translation: { status: tab.translation, available: translation.available(tab) },
    autoReloadSeconds: tab.autoReload?.seconds ?? null,
    audible: liveContents(tab)?.isCurrentlyAudible() ?? false,
    muted: tab.muted,
    unread: tab.view !== null && (tab.unread ?? 0) > 0,
    canGoBack: history?.canGoBack() ?? false,
    canGoForward: history?.canGoForward() ?? false,
    agentObserved: tab.agent !== null,
    agentReadAt: tab.agentReadAt,
    agentEpisode: episodePreview(tab.agent?.timeline.latestEpisode ?? null),
    agentRules: tab.agent?.rules.length ?? 0,
  };
}
