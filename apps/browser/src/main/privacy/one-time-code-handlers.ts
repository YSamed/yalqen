import { ipcMain, type BaseWindow, type WebContents, type IpcMainInvokeEvent } from 'electron';
import { t } from '../../shared/i18n.js';
import { PageChannel } from '../../shared/types.js';
import { findOneTimeCodes, isWebmail, MAIL_TEXT_SCRIPT, type OneTimeCode } from '../../shared/one-time-code.js';
import { choose as choosePage, fillOrigin } from './page-choice.js';
import { pageRect, type PageAnchor } from './password-handlers.js';

const MAIL_WORLD_ID = 1040;
const READ_TIMEOUT = 2_000;
const MAIL_AWAKE_MS = 2 * 60_000;

interface Host {
  allowed(contents: WebContents): boolean;
  mailTabs(contents: WebContents): WebContents[];
  parentOf(contents: WebContents): BaseWindow | undefined;
  isMail?(url: string): boolean;
  read?(contents: WebContents): Promise<string>;
  /** Keeps a sleeping mail tab running, because a frozen page neither gets new mail nor answers a read. */
  wake?(contents: WebContents, duration: number): Promise<void>;
  choose(
    parent: BaseWindow,
    origin: string,
    codes: OneTimeCode[],
    anchor: PageAnchor | null,
    contents: WebContents,
  ): Promise<string | null>;
}

async function readMail(contents: WebContents): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const text = await Promise.race([
      contents.executeJavaScriptInIsolatedWorld(MAIL_WORLD_ID, [{ code: MAIL_TEXT_SCRIPT }]),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(''), READ_TIMEOUT);
      }),
    ]);
    return typeof text === 'string' ? text : '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

export function installOneTimeCodeHandlers({
  allowed,
  mailTabs,
  parentOf,
  isMail = isWebmail,
  read = readMail,
  wake = () => Promise.resolve(),
  choose,
}: Host): void {
  const permitted = (event: IpcMainInvokeEvent): string | null => {
    const origin = allowed(event.sender) ? fillOrigin(event) : null;
    return origin && !isMail(event.senderFrame!.url) ? origin : null;
  };
  const sources = (contents: WebContents) =>
    mailTabs(contents).filter(
      (mail) => mail !== contents && !mail.isDestroyed() && mail.session === contents.session && isMail(mail.getURL()),
    );
  const choosing = new WeakSet<WebContents>();
  ipcMain.handle(PageChannel.oneTimeCodeAvailable, (event) => {
    const mails = permitted(event) ? sources(event.sender) : [];
    // The code is often still on its way when the field gets the focus.
    for (const mail of mails) void wake(mail, MAIL_AWAKE_MS);
    return { available: mails.length > 0, label: t('oneTimeCode.fill') };
  });
  ipcMain.handle(PageChannel.chooseOneTimeCode, async (event, anchor: unknown) => {
    const origin = permitted(event),
      contents = event.sender,
      frame = event.senderFrame,
      parent = parentOf(contents);
    if (!origin || !parent || choosing.has(contents)) return null;
    return choosePage(
      { contents, frame, parent, choosing, stillPermitted: () => permitted(event) === origin },
      async (current) => {
        const codes: OneTimeCode[] = [];
        for (const mail of sources(contents)) {
          await wake(mail, MAIL_AWAKE_MS);
          const text = await read(mail);
          if (mail.isDestroyed() || !isMail(mail.getURL())) continue;
          for (const item of findOneTimeCodes(text, new URL(mail.getURL()).host, 5 - codes.length))
            if (!codes.some((known) => known.code === item.code)) codes.push(item);
          if (codes.length >= 5) break;
        }
        if (!current()) return null;
        const code = await choose(parent, origin, codes, pageRect(anchor), contents);
        if (!code || !codes.some((item) => item.code === code) || !current()) return null;
        return code;
      },
    );
  });
}
