import { t } from '../../shared/i18n.js';
import type { ShortcutId } from '../../shared/shortcuts.js';
import type { BrowserCommandId } from '../../shared/types.js';
import type { ListedCommand } from '../devtools/dev-commands.js';
import type { AppContext } from './window-context.js';
import type { YalqenWindow } from './window.js';

export interface BrowserCommand extends ListedCommand {
  id: BrowserCommandId;
  run(): void;
}

/** The everyday commands that apply in this window right now. A command that is not listed cannot be run. */
export function browserCommands(owner: YalqenWindow, app: Pick<AppContext, 'closedTabs'>): BrowserCommand[] {
  const { tabs } = owner;
  const command = (id: BrowserCommandId, title: string, keywords: string, run: () => void, shortcut?: ShortcutId) => ({
    id,
    title,
    keywords,
    run,
    shortcut,
  });
  const linkHints = command(
    'link-hints',
    t('linkHints.show'),
    t('linkHints.keywords'),
    () => owner.showLinkHints(),
    'linkHints',
  );
  if (owner.webApp) return [linkHints];
  const { spaces, activeSpaceId } = owner.state();
  return [
    command(
      'new-tab',
      t('menu.newTab'),
      t('browserCommands.newTabKeywords'),
      () => owner.handleAction({ type: 'new-tab' }),
      'newTab',
    ),
    command(
      'close-tab',
      t('menu.closeTab'),
      t('browserCommands.closeTabKeywords'),
      () => owner.closeActiveTab(),
      'closeTab',
    ),
    ...(!owner.isPrivate && app.closedTabs.length > 0
      ? [
          command(
            'reopen-closed-tab',
            t('menu.reopenClosedTab'),
            t('browserCommands.reopenClosedTabKeywords'),
            () => tabs.reopenClosed(),
            'reopenClosedTab',
          ),
        ]
      : []),
    ...(tabs.splitOf(tabs.activeTabId)
      ? []
      : [
          command('split-new-tab', t('toolbar.splitWithTab'), t('browserCommands.splitNewTabKeywords'), () =>
            owner.handleAction({ type: 'split-new-tab' }),
          ),
        ]),
    linkHints,
    command(
      'toggle-sidebar',
      t('menu.togglePanel'),
      t('browserCommands.toggleSidebarKeywords'),
      () => owner.handleAction({ type: 'toggle-panel' }),
      'togglePanel',
    ),
    command(
      'clean-tabs',
      t('menu.cleanTabs'),
      t('browserCommands.cleanTabsKeywords'),
      () => owner.handleAction({ type: 'clean-tabs' }),
      'cleanTabs',
    ),
    command('open-history', t('historyPage.title'), t('browserCommands.historyKeywords'), () =>
      owner.handleAction({ type: 'open-history' }),
    ),
    command('open-downloads', t('downloadsPage.title'), t('browserCommands.downloadsKeywords'), () =>
      tabs.openDownloads(),
    ),
    command(
      'open-bookmarks',
      t('menu.allBookmarks'),
      t('browserCommands.bookmarksKeywords'),
      () => owner.handleAction({ type: 'open-bookmarks-page' }),
      'allBookmarks',
    ),
    ...(owner.isPrivate
      ? []
      : [
          command('open-archive', t('archivePage.title'), t('browserCommands.archiveKeywords'), () =>
            tabs.openArchive(),
          ),
        ]),
    command(
      'open-settings',
      t('menu.settings'),
      t('browserCommands.settingsKeywords'),
      () => owner.handleAction({ type: 'open-settings' }),
      'settings',
    ),
    ...spaces
      .filter(({ id }) => id !== activeSpaceId)
      .map(({ id, name }) =>
        command(
          `switch-space:${id}`,
          t('browserCommands.switchSpace', { name }),
          t('browserCommands.switchSpaceKeywords'),
          () => owner.handleAction({ type: 'switch-space', id }),
        ),
      ),
  ];
}
