import { setTimeout as delay } from 'node:timers/promises';
import type { Session } from 'electron';
import { getLocale } from '../../shared/i18n.js';
import { answerFor, conversionOf, type ExchangeRates } from '../address-bar/answers.js';
import type { SearchEngine } from '../address-bar/search.js';
import { EMPTY_HISTORY_INDEX, suggest } from '../address-bar/suggestions.js';
import type { DownloadManager } from '../library/download-manager.js';
import type { DownloadStore } from '../library/downloads.js';
import type { PhoneLink } from '../library/phone-link.js';
import { loadInternalPages, serveInternalPages } from '../pages/internal-pages.js';
import type { SavedTab } from '../tabs/persistence.js';
import { isDefaultBrowser } from './default-browser.js';
import { rendererPath } from './paths.js';
import type { createProfileAccess } from './profile-access.js';
import type { RepoPrompt } from './repo-prompt.js';
import type { SettingsStore } from './settings.js';

const RATES_WAIT_MS = 1500;

interface InternalPageOptions {
  profiles: Pick<ReturnType<typeof createProfileAccess>, 'libraryFor' | 'profileOfSession'>;
  phoneLink: Pick<PhoneLink, 'phone'>;
  closedTabs: SavedTab[];
  downloads: Pick<DownloadStore, 'list'>;
  downloadManager: Pick<DownloadManager, 'changes'>;
  settings: Pick<SettingsStore, 'get'>;
  repoPrompt: Pick<RepoPrompt, 'take'>;
  exchangeRates: Pick<ExchangeRates, 'refresh' | 'table'>;
  searchEngine(): SearchEngine;
  archiveOfferCount(): number;
}

// Serves the yalqen:// pages of a session from the library that session may read.
export function createInternalPageServer({
  profiles,
  phoneLink,
  closedTabs,
  downloads,
  downloadManager,
  settings,
  repoPrompt,
  exchangeRates,
  searchEngine,
  archiveOfferCount,
}: InternalPageOptions) {
  const internalPages = loadInternalPages({
    newTab: rendererPath('newtab.html'),
    newTabScript: rendererPath('newtab-suggestions.js'),
    history: rendererPath('history.html'),
    downloads: rendererPath('downloads.html'),
    bookmarks: rendererPath('bookmarks.html'),
    readingList: rendererPath('reading-list.html'),
    workspaces: rendererPath('workspaces.html'),
    boosts: rendererPath('boosts.html'),
    easels: rendererPath('easels.html'),
    settings: rendererPath('settings.html'),
  });
  return (browsing: Session, isPrivate: boolean): void => {
    // Private and developer sessions keep their own data out, so they read the shared pool as before.
    const library = () => profiles.libraryFor(browsing);
    const profile = profiles.profileOfSession(browsing) ?? null;
    serveInternalPages(browsing, internalPages, {
      history: {
        list: (...args) => library().history.list(...args),
        count: (...args) => library().history.count(...args),
      },
      phone: () => (isPrivate ? null : phoneLink.phone),
      archived: () => (isPrivate ? [] : closedTabs),
      downloads: { list: () => downloads.list(profile), changes: downloadManager.changes },
      bookmarks: (query) => ({
        folders: library().bookmarks.folders(),
        bookmarks: library().bookmarks.bookmarks(query),
      }),
      showDefaultBrowserPrompt: () =>
        !isPrivate && !isDefaultBrowser() && !settings.get().defaultBrowserPromptDismissed,
      archiveOfferCount: () => (isPrivate ? 0 : archiveOfferCount()),
      showRepoPrompt: () => !isPrivate && repoPrompt.take(),
      engine: () => searchEngine().label,
      suggestions: async (query) => {
        const matches = suggest(query, {
          tabs: [],
          bookmarks: library().bookmarks.suggestions(),
          history: isPrivate ? EMPTY_HISTORY_INDEX : library().history.index(),
        });
        const loading = conversionOf(query, getLocale()) ? exchangeRates.refresh() : null;
        if (loading && !exchangeRates.table()) await Promise.race([loading, delay(RATES_WAIT_MS)]);
        const answer = answerFor(query, exchangeRates.table(), getLocale());
        return answer ? [answer, ...matches] : matches;
      },
    });
  };
}
