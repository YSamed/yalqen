import type { WebContents } from 'electron';
import { ARCHIVE_URL, HISTORY_URL } from '../../shared/types.js';
import { REPO_URL } from '../app/repo-prompt.js';
import type { InternalNavigation } from '../pages/internal-navigation.js';
import type { Tab } from './tab.js';
import type { TabManagerOptions } from './tab-manager-options.js';

export function runInternalNavigation(
  options: TabManagerOptions,
  reopenClosed: (id: string) => void,
  tab: Tab,
  contents: WebContents,
  navigation: InternalNavigation,
): void {
  switch (navigation.type) {
    case 'proceed-threat': {
      const url = options.threatGuard?.proceed(contents, navigation.token, contents.getURL());
      if (url) void contents.loadURL(url);
      return;
    }
    case 'proceed-http': {
      const http = options.onProceedHttp(navigation.token, contents.getURL());
      if (!http) return;
      tab.upgrade = null;
      void contents.loadURL(http);
      return;
    }
    case 'proceed-certificate':
      if (options.onCertificateProceed(navigation.token, contents.getURL())) contents.reload();
      return;
    case 'page-command':
      options.onPageCommand(navigation.page, navigation.name, navigation.params, contents);
      return;
    case 'history-delete':
      options.onHistoryDelete(navigation.id, tab.space);
      contents.reload();
      return;
    case 'archive-restore':
      reopenClosed(navigation.id);
      contents.reload();
      return;
    case 'history-clear':
      options.onHistoryClear(tab.space);
      void contents.loadURL(HISTORY_URL);
      return;
    case 'new-tab-search':
      options.onNewTabSearch(navigation.query, navigation.engine);
      return;
    case 'new-tab-repo':
      options.onRepoPrompt(navigation.action);
      if (navigation.action === 'star') void contents.loadURL(REPO_URL);
      else contents.reload();
      return;
    case 'new-tab-default-browser':
      void options.onDefaultBrowserCard(navigation.action).then(() => {
        if (!contents.isDestroyed()) contents.reload();
      });
      return;
    case 'new-tab-auto-archive':
      options.onArchiveOffer(navigation.action);
      if (navigation.action === 'enable') void contents.loadURL(ARCHIVE_URL);
      else contents.reload();
      return;
  }
}
