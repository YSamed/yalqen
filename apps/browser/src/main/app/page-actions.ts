import { dialog, type Session } from 'electron';
import { t } from '../../shared/i18n.js';
import { boostOrigin } from '../library/boosts.js';
import type { installBoosts } from '../library/boost-handlers.js';
import type { installEasels } from '../library/easel-handlers.js';
import { saveReadingPage } from '../library/reading-list.js';
import type { CertificateExceptions } from '../privacy/certificates.js';
import { captureClip, pickedSelector } from '../tabs/tab-picker.js';
import type { AppMenuHost } from './app-menu.js';
import type { createProfileAccess } from './profile-access.js';
import type { WebAppController } from './web-app-controller.js';

interface PageActionOptions {
  daily: Session;
  certificates: Pick<CertificateExceptions, 'hasException'>;
  webApps: Pick<WebAppController, 'install' | 'show'>;
  boosts: Pick<ReturnType<typeof installBoosts>, 'hide'>;
  easels: Pick<ReturnType<typeof installEasels>, 'clip'>;
  libraryForSpace: ReturnType<typeof createProfileAccess>['libraryForSpace'];
  readingListChanged(): void;
}

// Menu commands that keep, change or install the page in front.
export function createPageActions({
  daily,
  certificates,
  webApps,
  boosts,
  easels,
  libraryForSpace,
  readingListChanged,
}: PageActionOptions): Pick<
  AppMenuHost,
  'installWebApp' | 'manageWebApps' | 'saveReadingPage' | 'hideElement' | 'clipToEasel'
> {
  return {
    installWebApp: (window) => {
      const contents = window.tabs.activeContents();
      if (
        !contents ||
        window.isPrivate ||
        window.isDeveloper ||
        contents.session !== daily ||
        certificates.hasException(contents.getURL())
      ) {
        void dialog.showMessageBox(window.window, { type: 'info', message: t('webApps.unavailable') });
        return;
      }
      void webApps.install(
        window.window,
        contents,
        () =>
          window.tabs.activeContents() === contents &&
          contents.session === daily &&
          !certificates.hasException(contents.getURL()),
      );
    },
    manageWebApps: (window) => webApps.show(window.window),
    saveReadingPage: (window) => {
      const page = window.tabs.snapshotFor();
      const store = libraryForSpace(window.tabs.activeSpaceId).readingList;
      if (page && saveReadingPage(store, { ...page, developer: window.isDeveloper })) {
        readingListChanged();
        window.tabs.openReadingList();
      } else void dialog.showMessageBox(window.window, { type: 'info', message: t('readingList.saveFailed') });
    },
    hideElement: async (window) => {
      const picked = await window.pickOnPage(pickedSelector);
      if (!picked) return;
      const origin = boostOrigin(picked.url);
      window.showNotice([
        t(origin && boosts.hide(origin, picked.value) ? 'boosts.elementHidden' : 'boosts.hideFailed'),
      ]);
    },
    clipToEasel: async (window) => {
      const picked = await window.pickOnPage(captureClip);
      if (!picked) return;
      const { url, value: clip } = picked;
      const name = clip && easels.clip({ ...clip, url, title: window.tabs.activePage()?.title ?? url });
      window.showNotice([name ? t('easels.clipped', { name }) : t('easels.clipFailed')]);
    },
  };
}
