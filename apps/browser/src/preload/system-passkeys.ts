import { contextBridge, ipcRenderer } from 'electron';
import { PageChannel } from '../shared/ipc-types.js';
import {
  iframeAllows,
  routePasskeys,
  type PasskeyAnchor,
  type PasskeyBridge,
  type PasskeyReply,
} from '../shared/passkey-page.js';

const refused = (message: string): PasskeyReply => ({ error: { name: 'NotAllowedError', message } });

if (window === window.top) {
  contextBridge.executeInMainWorld({
    func: routePasskeys,
    args: [
      {
        create: (options: unknown) => ipcRenderer.invoke(PageChannel.passkeyCreate, options) as Promise<PasskeyReply>,
        get: (options: unknown) => ipcRenderer.invoke(PageChannel.passkeyGet, options) as Promise<PasskeyReply>,
        cancel: () => ipcRenderer.send(PageChannel.passkeyCancel),
        conditional: (options: unknown) =>
          ipcRenderer.invoke(PageChannel.passkeyConditional, options) as Promise<PasskeyReply | { ready: true }>,
        pick: (anchor: PasskeyAnchor) => ipcRenderer.invoke(PageChannel.passkeyPick, anchor) as Promise<string | null>,
      } satisfies PasskeyBridge,
    ],
  });

  // Frames ask through here (framePasskeyBridge). Only this world can tell which iframe a message came from, and
  // the browser sets the origin and isTrusted, so neither the page nor the frame can claim to be another site.
  window.addEventListener('message', (event) => {
    const data = event.data as { yalqenPasskey?: unknown; id?: unknown; options?: unknown } | null;
    const kind = data?.yalqenPasskey;
    if (!event.isTrusted || (kind !== 'create' && kind !== 'get' && kind !== 'cancel')) return;
    const source = event.source as Window | null;
    // ponytail: direct child iframes only; a frame nested deeper is refused until frames relay to their parent.
    const iframe = [...document.querySelectorAll('iframe')].find((element) => element.contentWindow === source);
    if (!source || !iframe) return;
    if (kind === 'cancel') return ipcRenderer.send(PageChannel.passkeyCancel, event.origin);
    const reply = (answer: PasskeyReply) =>
      source.postMessage({ yalqenPasskeyReply: String(data!.id), reply: answer }, event.origin);
    const feature = kind === 'create' ? 'publickey-credentials-create' : 'publickey-credentials-get';
    if (event.origin !== location.origin && !iframeAllows(iframe.getAttribute('allow'), feature, event.origin))
      return reply(refused(`The frame needs allow="${feature}" to use passkeys.`));
    const channel = kind === 'create' ? PageChannel.passkeyCreate : PageChannel.passkeyGet;
    (ipcRenderer.invoke(channel, data!.options, event.origin) as Promise<PasskeyReply>).then(reply, () =>
      reply(refused('The operation either timed out or was not allowed.')),
    );
  });
}
