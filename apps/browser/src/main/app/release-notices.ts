import { app } from 'electron';
import { WHATS_NEW, releaseToAnnounce } from '../../shared/whats-new.js';
import type { WhatsNewCard, WhatsNewKind } from '../window/whats-new-card.js';
import type { YalqenWindow } from '../window/window.js';
import type { SettingsStore } from './settings.js';
import type { Updater } from './updater.js';
import type { WhatsNewLog } from './whats-new-log.js';

interface ReleaseNoticeOptions {
  settings: Pick<SettingsStore, 'get' | 'update'>;
  log: WhatsNewLog;
  card(): WhatsNewCard;
  updater(): Pick<Updater, 'status'>;
  mainWindow(): YalqenWindow | null;
}

// The card that offers a downloaded update, and the one that lists what a finished update brought.
export function createReleaseNotices({ settings, log, card, updater, mainWindow }: ReleaseNoticeOptions) {
  const announceUpdate = (): void => {
    const status = updater().status();
    const window = mainWindow();
    if (status.state !== 'ready' || settings.get().dismissedUpdate === status.version) return;
    if (window && !card().isOpen) void card().open(window.window, 'update', status.version);
  };
  return {
    announceUpdate,
    cardClosed: (kind: WhatsNewKind): void => {
      const status = updater().status();
      if (kind === 'update' && status.state === 'ready') settings.update({ dismissedUpdate: status.version });
      announceUpdate();
    },
    announceRelease: async (): Promise<void> => {
      const release = releaseToAnnounce(app.getVersion(), log.seen(), process.platform);
      const window = mainWindow();
      if (release && window && (await card().open(window.window, 'news', release.version)))
        log.markSeen(release.version);
    },
    showLatest: (window: YalqenWindow): void =>
      void card().openFocused(window.window, WHATS_NEW[0].version, window.tabs.activeContents()),
  };
}
