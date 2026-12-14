import {
  clipboard,
  dialog,
  ipcMain,
  safeStorage,
  systemPreferences,
  type BaseWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MessageBoxOptions,
  type Rectangle,
  type WebContents,
} from 'electron';
import { t } from '../../shared/i18n.js';
import { PageChannel, PasswordsChannel, type SubmittedCredential, type SavedLoginChoice } from '../../shared/types.js';
import { generatePassword } from './password-tools.js';
import type { AskMessage } from '../window/site-prompts.js';
import { transferPasswords } from './password-transfer.js';
import { chooseLogin } from './login-menu.js';
import { passwordOrigin, sanitizeCredential, type Cipher, type PasswordStore, type SaveOffer } from './passwords.js';

const SUBMISSION_WAIT_MS = 10_000;
const CLIPBOARD_CLEAR_MS = 30_000;

// On Linux without a keyring Electron falls back to `basic_text`, whose key is hard-coded. The sync API
// already reports that as unavailable, but isAsyncEncryptionAvailable() reports true and encrypts with it,
// so the backend check keeps a future move to the async API from silently storing secrets under a known key.
const plainTextBackend = (): boolean =>
  process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text';

export const safeStorageCipher: Cipher = {
  available: () => safeStorage.isEncryptionAvailable() && !plainTextBackend(),
  encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
  decrypt: (secret) => safeStorage.decryptString(Buffer.from(secret, 'base64')),
};

interface PasswordHandlerOptions {
  storeFor: (contents: WebContents) => PasswordStore | null;
  savesPasswords: (contents: WebContents) => boolean;
  parentOf: (contents: WebContents) => BaseWindow | undefined;
  isSettingsFrame: (event: IpcMainInvokeEvent) => boolean;
  onChange: () => void;
  askMessage?: AskMessage;
  authenticate?: (reason: string) => Promise<boolean>;
  transferDialogs?: Pick<typeof dialog, 'showOpenDialog' | 'showSaveDialog' | 'showMessageBox'>;
  chooseAccount?: (
    parent: BaseWindow,
    choices: readonly SavedLoginChoice[],
    anchor: PageAnchor | null,
    contents: WebContents,
    filter: string,
  ) => Promise<string | null>;
}

interface Submission {
  origin: string;
  credential: SubmittedCredential;
}

// The prompt accepts Touch ID or the account password. Only macOS has it, so other systems confirm nothing.
export async function confirmOwner(reason: string): Promise<boolean> {
  try {
    await systemPreferences.promptTouchID(reason);
    return true;
  } catch {
    return false;
  }
}

function promptOptions(offer: SaveOffer, { origin, credential }: Submission): MessageBoxOptions {
  const host = new URL(origin).host;
  const detail = credential.username
    ? t('passwordHandlers.username', { username: credential.username })
    : t('passwordHandlers.noUsername');
  return offer === 'save'
    ? {
        type: 'question',
        message: t('passwordHandlers.savePrompt', { host }),
        detail,
        buttons: [t('passwordHandlers.save'), t('passwordHandlers.never'), t('passwordHandlers.notNow')],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      }
    : {
        type: 'question',
        message: t('passwordHandlers.updatePrompt', { host }),
        detail,
        buttons: [t('passwordHandlers.update'), t('passwordHandlers.notNow')],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      };
}

export interface PageAnchor extends Rectangle {
  focus: boolean;
}

export function pageRect(value: unknown): PageAnchor | null {
  if (!value || typeof value !== 'object') return null;
  const { x, y, width, height, focus } = value as Record<string, unknown>;
  const numbers = [x, y, width, height];
  return numbers.every((number) => typeof number === 'number' && Number.isFinite(number))
    ? { x: x as number, y: y as number, width: width as number, height: height as number, focus: focus === true }
    : null;
}

export function installPasswordHandlers({
  storeFor,
  savesPasswords,
  parentOf,
  isSettingsFrame,
  onChange,
  askMessage,
  chooseAccount = chooseLogin,
  authenticate = confirmOwner,
  transferDialogs = dialog,
}: PasswordHandlerOptions): void {
  const pending = new WeakMap<WebContents, { accept: () => void; cancel: () => void }>();
  let prompts: Promise<unknown> = Promise.resolve();
  let clipboardTimer: NodeJS.Timeout | undefined;

  const offerToSave = (contents: WebContents, submission: Submission) => {
    prompts = prompts
      .then(async () => {
        const store = storeFor(contents);
        const offer = store?.offer(submission.origin, submission.credential);
        if (!store) return;
        if (!offer || contents.isDestroyed()) return;
        const parent = parentOf(contents);
        const options = promptOptions(offer, submission);
        const asked = askMessage?.(contents, options, {
          badge: ['key'],
          icons: offer === 'save' ? ['check', 'block', 'clock'] : ['check', 'clock'],
          keepOnNavigation: true,
        });
        const { response } = asked
          ? { response: await asked }
          : parent
            ? await dialog.showMessageBox(parent, options)
            : await dialog.showMessageBox(options);
        if (response === 0) store.save(submission.origin, submission.credential);
        else if (offer === 'save' && response === 1) store.neverSave(submission.origin);
        else return;
        onChange();
      })
      .catch((error: unknown) => console.warn('[passwords] could not offer to save:', error));
  };

  const waitForSuccess = (contents: WebContents, submission: Submission) => {
    pending.get(contents)?.cancel();
    const accept = () => {
      cancel();
      offerToSave(contents, submission);
    };
    const cancel = () => {
      clearTimeout(timer);
      contents.off('did-navigate', accept);
      contents.off('did-navigate-in-page', onPageNavigation);
      contents.off('destroyed', cancel);
      pending.delete(contents);
    };
    const onPageNavigation = (_event: unknown, _url: string, isMainFrame: boolean) => {
      if (isMainFrame) accept();
    };
    const timer = setTimeout(cancel, SUBMISSION_WAIT_MS);
    contents.on('did-navigate', accept);
    contents.on('did-navigate-in-page', onPageNavigation);
    contents.once('destroyed', cancel);
    pending.set(contents, { accept, cancel });
  };

  const mainFrameOrigin = (event: IpcMainEvent | IpcMainInvokeEvent) => {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame || !savesPasswords(event.sender)) return null;
    return passwordOrigin(frame.url);
  };

  ipcMain.on(PageChannel.credentialSubmitted, (event, value: unknown) => {
    const origin = mainFrameOrigin(event);
    const credential = sanitizeCredential(value);
    if (!origin || !credential || !storeFor(event.sender)?.offer(origin, credential)) return;
    waitForSuccess(event.sender, { origin, credential });
  });
  ipcMain.on(PageChannel.credentialAccepted, (event) => {
    if (mainFrameOrigin(event)) pending.get(event.sender)?.accept();
  });
  ipcMain.handle(PageChannel.generatePassword, (event, length: unknown) =>
    mainFrameOrigin(event) ? generatePassword(length) : null,
  );
  ipcMain.handle(PageChannel.savedLogins, (event) => {
    const origin = mainFrameOrigin(event);
    return {
      choices: origin ? (storeFor(event.sender)?.choices(origin) ?? []) : [],
      chooseLabel: t('passwordHandlers.chooseAccount'),
      generateLabel: origin ? t('passwordTools.generate') : null,
    };
  });
  ipcMain.handle(PageChannel.fillSavedLogin, (event, id: unknown) => {
    const origin = mainFrameOrigin(event);
    return origin && typeof id === 'string' ? (storeFor(event.sender)?.login(origin, id) ?? null) : null;
  });
  const choosing = new WeakSet<WebContents>();
  ipcMain.handle(PageChannel.chooseSavedLogin, async (event, anchor: unknown, filter: unknown) => {
    const origin = mainFrameOrigin(event);
    const frame = event.senderFrame;
    const contents = event.sender;
    const parent = parentOf(contents);
    if (!origin || !parent || choosing.has(contents)) return null;
    const store = storeFor(contents);
    const choices = store?.choices(origin) ?? [];
    if (!store || choices.length === 0) return null;
    choosing.add(contents);
    try {
      const id = await chooseAccount(
        parent,
        choices,
        pageRect(anchor),
        contents,
        typeof filter === 'string' ? filter.slice(0, 200) : '',
      );
      if (
        !id ||
        contents.isDestroyed() ||
        frame !== contents.mainFrame ||
        !savesPasswords(contents) ||
        passwordOrigin(contents.mainFrame.url) !== origin
      )
        return null;
      return store.login(origin, id);
    } finally {
      choosing.delete(contents);
    }
  });

  ipcMain.handle(PasswordsChannel.generate, (event) => (isSettingsFrame(event) ? generatePassword() : null));
  ipcMain.handle(PasswordsChannel.save, async (event, value: unknown) => {
    if (!isSettingsFrame(event) || !(await authenticate(t('passwordTools.ownerReason'))) || !isSettingsFrame(event))
      return false;
    try {
      const saved = storeFor(event.sender)?.saveManual(value) ?? false;
      if (saved) onChange();
      return saved;
    } catch {
      return false;
    }
  });
  ipcMain.handle(PasswordsChannel.transfer, async (event, mode: unknown) => {
    const store = isSettingsFrame(event) ? storeFor(event.sender) : null;
    if (!store || (mode !== 'import' && mode !== 'export')) return { status: 'cancelled', added: 0, skipped: 0 };
    const result = await transferPasswords(
      mode,
      store,
      parentOf(event.sender),
      () => isSettingsFrame(event),
      authenticate,
      transferDialogs,
    );
    if (mode === 'import' && result.status === 'success') onChange();
    return result;
  });
  ipcMain.handle(PasswordsChannel.list, (event) =>
    isSettingsFrame(event) ? (storeFor(event.sender)?.view() ?? null) : null,
  );
  ipcMain.handle(PasswordsChannel.reveal, async (event, id: unknown) => {
    if (!isSettingsFrame(event) || typeof id !== 'string') return null;
    return (await authenticate(t('passwordHandlers.revealReason'))) && isSettingsFrame(event)
      ? (storeFor(event.sender)?.reveal(id) ?? null)
      : null;
  });
  ipcMain.handle(PasswordsChannel.copy, async (event, id: unknown) => {
    if (!isSettingsFrame(event) || typeof id !== 'string') return false;
    if (!(await authenticate(t('passwordHandlers.copyReason'))) || !isSettingsFrame(event)) return false;
    const store = storeFor(event.sender);
    const password = store?.reveal(id) ?? null;
    if (!store || password === null) return false;
    clipboard.writeText(password);
    clearTimeout(clipboardTimer);
    clipboardTimer = setTimeout(() => {
      void Promise.resolve(clipboard.readText())
        .then((current) => {
          if (current === store.reveal(id)) clipboard.clear();
        })
        .catch(() => {});
    }, CLIPBOARD_CLEAR_MS);
    clipboardTimer.unref();
    return true;
  });
  ipcMain.handle(PasswordsChannel.copyUsername, (event, id: unknown) => {
    const username = isSettingsFrame(event) && typeof id === 'string' ? storeFor(event.sender)?.username(id) : null;
    if (!username) return false;
    clipboard.writeText(username);
    return true;
  });
  ipcMain.handle(PasswordsChannel.remove, (event, id: unknown) => {
    if (!isSettingsFrame(event) || typeof id !== 'string') return;
    storeFor(event.sender)?.remove(id);
    onChange();
  });
  ipcMain.handle(PasswordsChannel.allowSaving, (event, origin: unknown) => {
    if (!isSettingsFrame(event) || typeof origin !== 'string') return;
    storeFor(event.sender)?.allowSaving(origin);
    onChange();
  });
}
