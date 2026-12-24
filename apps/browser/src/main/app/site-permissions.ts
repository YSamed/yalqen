import type { Session, WebContents } from 'electron';
import { AppLinks, confirmAppLink, promptAppLink } from '../privacy/app-links.js';
import { installDisplayMediaHandler } from '../privacy/display-media.js';
import { enablePasskeys, pickAccountWithDialog, watchAccountChoices } from '../privacy/passkeys.js';
import { installPermissionHandlers } from '../privacy/permission-handlers.js';
import { installSystemPasskeys } from '../privacy/system-passkeys.js';
import { SitePrompts } from '../window/site-prompts.js';
import type { SettingsWindow } from '../window/settings-window.js';
import type { FieldPicker } from './form-filling.js';
import { preloadPath, rendererPath } from './paths.js';
import type { createProfileAccess } from './profile-access.js';
import { eachSession, type openBrowsingSessions } from './sessions.js';
import type { SettingsStore } from './settings.js';
import type { WindowRegistry } from './window-registry.js';

interface SitePermissionOptions {
  sessions: ReturnType<typeof openBrowsingSessions>;
  registry: Pick<WindowRegistry, 'ownerOf' | 'windowOf'>;
  settings: Pick<SettingsStore, 'get'>;
  settingsWindow: Pick<SettingsWindow, 'open'>;
  permissionsFor: ReturnType<typeof createProfileAccess>['permissionsFor'];
  chooseField: FieldPicker;
}

// Everything a page has to ask for: permissions, screen sharing, links to other apps and passkeys.
export function installSitePermissions({
  sessions,
  registry,
  settings,
  settingsWindow,
  permissionsFor,
  chooseField,
}: SitePermissionOptions) {
  const { daily, privateBrowsing, developer } = sessions;
  const baseWindowOf = (contents: WebContents) => registry.windowOf(contents)?.window;
  const sitePrompts = new SitePrompts({
    preload: preloadPath('prompt-preload'),
    page: rendererPath('prompt.html'),
    windowFor: (contents) => {
      const owner = registry.ownerOf(contents);
      if (!owner || owner.window.isDestroyed()) return null;
      return {
        window: owner.window,
        active: owner.tabs.activeContents() === contents && owner.window.isVisible(),
        pageArea: owner.pageBounds,
        favicon: owner.tabs.snapshotFor()?.faviconUrl ?? null,
        tint: owner.menuTint(),
      };
    },
    changed: (contents) => registry.ownerOf(contents)?.pushState(),
    openSettings: () => settingsWindow.open('sites'),
  });
  const appLinks = new AppLinks({
    storeFor: permissionsFor,
    confirm: promptAppLink(sitePrompts, confirmAppLink(baseWindowOf)),
  });
  // Touch ID passkeys are turned on once at startup, when the setting is on and the release is signed for them.
  enablePasskeys(settings.get().touchIdPasskeys);
  const pickAccount = pickAccountWithDialog(baseWindowOf, sitePrompts.askMessage);
  // With the browser passkey entitlement, pages get the macOS passkey sheet (iCloud Keychain, password managers, phones,
  // security keys), and passkey autofill in the same card as saved passwords.
  const routeSystemPasskeys = installSystemPasskeys({
    windowFor: baseWindowOf,
    chooseAccount: (contents, anchor, title, items) => {
      const window = baseWindowOf(contents);
      return window ? chooseField(window, contents, anchor, { title, items }) : Promise.resolve(null);
    },
  });
  const addPasskeys = (browsing: Session) => {
    watchAccountChoices(browsing, pickAccount);
    routeSystemPasskeys?.(browsing);
  };
  eachSession(sessions).forEach(addPasskeys);
  const addPermissionHandlers = installPermissionHandlers({
    sessions: [
      [daily, false],
      [privateBrowsing, true],
      [developer, true],
    ],
    storeFor: permissionsFor,
    parentOf: baseWindowOf,
    blockedRequests: () => settings.get().blockedPermissionRequests,
    appLinks,
    prompt: (contents, request) => sitePrompts.ask(contents, request),
  });
  const addDisplayMediaHandler = installDisplayMediaHandler({
    sessions: [daily, privateBrowsing, developer],
    parentOf: baseWindowOf,
  });
  return {
    sitePrompts,
    appLinks,
    addSpaceSession: (browsing: Session): void => {
      addPasskeys(browsing);
      addPermissionHandlers(browsing, false);
      addDisplayMediaHandler(browsing);
    },
  };
}
