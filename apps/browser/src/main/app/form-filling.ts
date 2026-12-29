import { webContents, type BaseWindow, type Rectangle, type Session, type WebContents } from 'electron';
import { t } from '../../shared/i18n.js';
import { installAutofillHandlers } from '../privacy/autofill-handlers.js';
import type { CertificateExceptions } from '../privacy/certificates.js';
import { installOneTimeCodeHandlers } from '../privacy/one-time-code-handlers.js';
import { installPasswordHandlers } from '../privacy/password-handlers.js';
import type { AutofillPicker, PickerOpenRequest } from '../window/autofill-picker.js';
import type { SettingsWindow } from '../window/settings-window.js';
import type { SitePrompts } from '../window/site-prompts.js';
import type { createPrivacyServices } from './privacy-services.js';
import type { createProfileAccess } from './profile-access.js';
import { broadcastAutofill, broadcastPasswords, isSettingsFrame } from './settings-page.js';
import type { WindowRegistry } from './window-registry.js';

type FieldAnchor = Rectangle & { focus?: boolean };
type FieldCard = Omit<PickerOpenRequest, 'window' | 'contents' | 'anchor' | 'focus'>;
export type FieldPicker = ReturnType<typeof createFieldPicker>;

// Opens the autofill card next to a field of a page.
export function createFieldPicker(picker: () => Pick<AutofillPicker, 'choose'>, windowOf: WindowRegistry['windowOf']) {
  const anchorOf = (contents: WebContents, anchor: Rectangle | null): Rectangle => {
    const page = windowOf(contents)?.pageBounds;
    const zoom = contents.getZoomFactor();
    // shortcut: assumes the page fills its area unscaled; device emulation can misplace the card until it reports its offset.
    return page && anchor
      ? {
          x: page.x + anchor.x * zoom,
          y: page.y + anchor.y * zoom,
          width: anchor.width * zoom,
          height: anchor.height * zoom,
        }
      : { x: 0, y: 0, width: 0, height: 0 };
  };
  return (window: BaseWindow, contents: WebContents, anchor: FieldAnchor | null, card: FieldCard) =>
    picker().choose({ window, contents, anchor: anchorOf(contents, anchor), focus: anchor?.focus, ...card });
}

interface FormFillingOptions {
  registry: Pick<WindowRegistry, 'windows' | 'owned' | 'ownerOf' | 'windowOf'>;
  choose: FieldPicker;
  dataFor: ReturnType<typeof createProfileAccess>['dataFor'];
  privacyEnabled: ReturnType<typeof createPrivacyServices>['enabled'];
  certificates: Pick<CertificateExceptions, 'hasException'>;
  settingsWindow: Pick<SettingsWindow, 'open'>;
  askMessage: SitePrompts['askMessage'];
  isRegular(browsing: Session): boolean;
  regularPage(contents: WebContents): boolean;
  settingsParent(contents: WebContents): BaseWindow | undefined;
}

// Saved passwords, addresses, cards and one-time codes, offered next to the field that takes them.
export function installFormFilling({
  registry,
  choose,
  dataFor,
  privacyEnabled,
  certificates,
  settingsWindow,
  askMessage,
  isRegular,
  regularPage,
  settingsParent,
}: FormFillingOptions): void {
  installPasswordHandlers({
    askMessage,
    storeFor: (contents) => dataFor(contents)?.passwords ?? null,
    savesPasswords: (contents) =>
      privacyEnabled('passwordSavingEnabled') &&
      isRegular(contents.session) &&
      !certificates.hasException(contents.mainFrame.url) &&
      registry.owned(contents),
    parentOf: (contents) => settingsParent(contents) ?? registry.windowOf(contents)?.window,
    isSettingsFrame,
    chooseAccount: (parent, choices, anchor, contents, filter) => {
      const { host } = new URL(contents.mainFrame.url);
      return choose(parent, contents, anchor, {
        title: t('loginPicker.title', { host }),
        items: choices.map(({ id, username }) => ({
          id,
          title: username || t('passwordsPanel.noUsername'),
          detail: host,
          muted: !username,
        })),
        filter,
        manageLabel: t('loginPicker.manage'),
        manage: () => settingsWindow.open('passwords'),
      });
    },
    onChange: () => broadcastPasswords((contents) => dataFor(contents)?.passwords.view() ?? null),
  });
  const mayFill = (contents: WebContents) =>
    isRegular(contents.session) &&
    !certificates.hasException(contents.getURL()) &&
    registry.windows.some(
      (window) => !window.isPrivate && !window.isDeveloper && window.tabs.activeContents() === contents,
    );
  installAutofillHandlers({
    storeFor: (contents) => dataFor(contents)?.autofill ?? null,
    allowed: mayFill,
    enabled: (kind) => privacyEnabled(kind === 'card' ? 'autofillCreditCardEnabled' : 'autofillAddressEnabled'),
    parentOf: (contents) => registry.ownerOf(contents)?.window,
    changed: () => broadcastAutofill((contents) => dataFor(contents)?.autofill.view() ?? null),
    choose: (parent, origin, choices, anchor, contents) =>
      choose(parent, contents, anchor, {
        title: t('autofill.fillOnSite', { host: new URL(origin).host }),
        items: choices.map(({ id, kind, label, detail }) => ({
          id,
          title: label,
          detail,
          icon: kind === 'card' ? 'card' : 'home',
        })),
        manageLabel: t('autofill.manage'),
        manage: () => settingsWindow.open('autofill'),
      }),
  });
  installOneTimeCodeHandlers({
    allowed: mayFill,
    mailTabs: () => webContents.getAllWebContents().filter(regularPage),
    wake: async (contents, duration) => registry.ownerOf(contents)?.tabs.wakeFor(contents, duration),
    parentOf: (contents) => registry.ownerOf(contents)?.window,
    choose: (parent, origin, codes, anchor, contents) =>
      choose(parent, contents, anchor, {
        title: t('autofill.fillOnSite', { host: new URL(origin).host }),
        items: codes.map(({ code, source, context }) => ({
          id: code,
          title: code,
          detail: `${context} · ${source}`,
          icon: 'key',
        })),
        emptyLabel: t('oneTimeCode.none'),
      }),
  });
}
