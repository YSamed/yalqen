import crypto from 'node:crypto';
import path from 'node:path';
import {
  app,
  ipcMain,
  webFrameMain,
  type BaseWindow,
  type IpcMainInvokeEvent,
  type Rectangle,
  type Session,
  type WebContents,
} from 'electron';
import { getDomain } from 'tldts';
import { PageChannel } from '../../shared/ipc-types.js';
import type { PickerItem } from '../../shared/overlay-types.js';
import { framePasskeyBridge, routePasskeys, type PasskeyReply } from '../../shared/passkey-page.js';
import { t } from '../../shared/i18n.js';
import { preloadPath } from '../app/paths.js';
import { IS_MAC } from '../platform.js';

// Passkeys through the macOS system sheet (iCloud Keychain, credential provider extensions, phones, security keys),
// as Safari gets them. Apple serves these requests only to an app signed with the web browser public key credential entitlement,
// so nothing here turns on without it. The page asks through a preload (src/preload/system-passkeys.ts); this file
// takes the origin from the sender frame, never from the page, and checks the relying party against it.

interface NativeRequest {
  kind: 'create' | 'get';
  rpId: string;
  origin: string;
  // Set for a frame on another site than the tab's.
  topOrigin?: string;
  challenge: Buffer;
  // Which authenticators may answer: platform (this Mac, password managers, phones) or cross-platform (security
  // keys); both when unset.
  attachment?: 'platform' | 'cross-platform';
  userVerification: 'required' | 'preferred' | 'discouraged';
  userName?: string;
  userDisplayName?: string;
  userId?: Buffer;
  exclude?: Buffer[];
  allow?: Buffer[];
  algorithms?: number[];
  residentKey?: 'required' | 'preferred' | 'discouraged';
  attestation?: 'none' | 'indirect' | 'direct' | 'enterprise';
}

interface ListedCredential {
  id: Buffer;
  userHandle: Buffer;
  name: string;
  provider?: string;
}

type NativeResult = Record<string, Buffer | string>;
interface PasskeyError {
  name: string;
  message: string;
}
type NativeDone = (error: PasskeyError | null, result?: NativeResult) => void;

interface SystemPasskeysModule {
  available(): boolean;
  request(window: Buffer, request: NativeRequest, done: NativeDone): void;
  cancel(): void;
  listCredentials(rpId: string, ask: boolean, done: (error: null, list: ListedCredential[]) => void): void;
}

const ES256 = -7;
const EDDSA = -8;
const RS256 = -257;
const MAX_BYTES = 4096;
const MAX_CREDENTIALS = 64;
const MAX_NAME = 256;

let loaded: SystemPasskeysModule | null | undefined;

function nativeModule(): SystemPasskeysModule | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (!IS_MAC) return loaded;
  try {
    const module = { exports: {} as SystemPasskeysModule };
    process.dlopen(module, path.join(__dirname, '../../native/system-passkeys.node'));
    loaded = module.exports;
  } catch (error) {
    console.warn('[passkeys] The system passkey sheet is unavailable:', error);
  }
  return loaded;
}

// The relying party a page at origin may use: its own host, or a parent of it that is a registrable domain (not a
// public suffix such as co.uk). Only secure origins qualify; http://localhost counts as secure.
export function relyingPartyFor(origin: string, requested: unknown): string | null {
  const url = URL.parse(origin);
  if (!url || url.origin !== origin) return null;
  const host = url.hostname;
  const local = host === 'localhost' || host.endsWith('.localhost');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  if (requested !== undefined && typeof requested !== 'string') return null;
  const rpId = (requested ?? host).toLowerCase();
  if (rpId !== host && !host.endsWith(`.${rpId}`)) return null;
  if (local) return rpId === host ? rpId : null;
  return getDomain(rpId, { allowPrivateDomains: true }) && !/^[\d.]+$|:/.test(rpId) ? rpId : null;
}

function bytes(value: unknown, min = 0): Buffer | null {
  if (typeof value !== 'string' || !/^[\w-]*$/.test(value)) return null;
  const decoded = Buffer.from(value, 'base64url');
  return decoded.length >= min && decoded.length <= MAX_BYTES ? decoded : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length <= MAX_NAME ? value : null;
}

function credentialList(value: unknown): Buffer[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_CREDENTIALS) return null;
  const list: Buffer[] = [];
  for (const item of value as unknown[]) {
    const descriptor = item as { type?: unknown; id?: unknown } | null;
    if (descriptor?.type !== 'public-key') continue;
    const id = bytes(descriptor.id, 1);
    if (!id) return null;
    list.push(id);
  }
  return list;
}

function userVerification(value: unknown): NativeRequest['userVerification'] {
  return value === 'required' || value === 'discouraged' ? value : 'preferred';
}

function attachmentOf(value: unknown): NativeRequest['attachment'] {
  return value === 'platform' || value === 'cross-platform' ? value : undefined;
}

const typeError = (message: string): PasskeyError => ({ name: 'TypeError', message });
const notAllowed = (message: string): PasskeyError => ({ name: 'NotAllowedError', message });

// Turns what a page passed to navigator.credentials.create/get (binary fields as base64url) into a native request.
export function nativeRequest(
  kind: unknown,
  options: unknown,
  origin: string,
  topOrigin?: string,
): NativeRequest | PasskeyError {
  const raw = (typeof options === 'object' && options !== null ? options : {}) as Record<string, unknown>;
  const challenge = bytes(raw.challenge);
  if (!challenge) return typeError('The challenge is missing or too long.');
  if (kind === 'create') {
    const rp = (raw.rp ?? {}) as Record<string, unknown>;
    const user = (raw.user ?? {}) as Record<string, unknown>;
    const rpId = relyingPartyFor(origin, rp.id);
    if (!rpId)
      return {
        name: 'SecurityError',
        message: 'The relying party ID is not a registrable domain suffix of the origin.',
      };
    const userId = bytes(user.id, 1);
    const userName = text(user.name);
    if (!userId || userId.length > 64 || userName === null) return typeError('The user is missing or invalid.');
    const params = Array.isArray(raw.pubKeyCredParams) ? (raw.pubKeyCredParams as { alg?: unknown }[]) : [];
    // WebAuthn treats an empty list as ES256 and RS256. Apple's own authenticators only sign with ES256, so a site
    // that wants something else can only get a security key.
    const algorithms = params.length
      ? params
          .map((param) => param?.alg)
          .filter((alg): alg is number => alg === ES256 || alg === EDDSA || alg === RS256)
      : [ES256, RS256];
    if (!algorithms.length)
      return { name: 'NotSupportedError', message: 'None of the requested algorithms is supported.' };
    const exclude = credentialList(raw.excludeCredentials);
    if (!exclude) return typeError('The excluded credentials are invalid.');
    const selection = (raw.authenticatorSelection ?? {}) as Record<string, unknown>;
    let attachment = attachmentOf(selection.authenticatorAttachment);
    if (!algorithms.includes(ES256)) {
      if (attachment === 'platform')
        return { name: 'NotSupportedError', message: 'This Mac only creates passkeys with ES256.' };
      attachment = 'cross-platform';
    }
    const residentKey =
      selection.residentKey === 'required' ||
      selection.residentKey === 'preferred' ||
      selection.residentKey === 'discouraged'
        ? selection.residentKey
        : selection.requireResidentKey === true
          ? 'required'
          : 'discouraged';
    const attestation =
      raw.attestation === 'indirect' || raw.attestation === 'direct' || raw.attestation === 'enterprise'
        ? raw.attestation
        : 'none';
    return {
      kind,
      rpId,
      origin,
      ...(topOrigin ? { topOrigin } : {}),
      challenge,
      ...(attachment ? { attachment } : {}),
      userVerification: userVerification(selection.userVerification),
      userName,
      userDisplayName: text(user.displayName) ?? userName,
      userId,
      exclude,
      algorithms,
      residentKey,
      attestation,
    };
  }
  if (kind === 'get') {
    const rpId = relyingPartyFor(origin, raw.rpId);
    if (!rpId)
      return {
        name: 'SecurityError',
        message: 'The relying party ID is not a registrable domain suffix of the origin.',
      };
    const allow = credentialList(raw.allowCredentials);
    if (!allow) return typeError('The allowed credentials are invalid.');
    return {
      kind,
      rpId,
      origin,
      ...(topOrigin ? { topOrigin } : {}),
      challenge,
      userVerification: userVerification(raw.userVerification),
      allow,
    };
  }
  return typeError('Unknown passkey request.');
}

// Just enough CBOR for an attestation object: maps, byte and text strings, integers and simple values.
function readCbor(data: Buffer, start: number): [unknown, number] {
  const head = data[start];
  if (head === undefined) throw new Error('Truncated CBOR');
  const major = head >> 5;
  const info = head & 31;
  let offset = start + 1;
  if (info > 26) throw new Error('Unsupported CBOR length');
  const size = info < 24 ? 0 : 1 << (info - 24);
  if (offset + size > data.length) throw new Error('Truncated CBOR');
  const length = size ? data.readUIntBE(offset, size) : info;
  offset += size;
  switch (major) {
    case 0:
      return [length, offset];
    case 1:
      return [-1 - length, offset];
    case 2:
      if (offset + length > data.length) throw new Error('Truncated CBOR');
      return [data.subarray(offset, offset + length), offset + length];
    case 3:
      if (offset + length > data.length) throw new Error('Truncated CBOR');
      return [data.toString('utf8', offset, offset + length), offset + length];
    case 4: {
      const items: unknown[] = [];
      for (let index = 0; index < length; index++) {
        const [item, next] = readCbor(data, offset);
        items.push(item);
        offset = next;
      }
      return [items, offset];
    }
    case 5: {
      const map = new Map<unknown, unknown>();
      for (let index = 0; index < length; index++) {
        const [key, afterKey] = readCbor(data, offset);
        const [value, afterValue] = readCbor(data, afterKey);
        map.set(key, value);
        offset = afterValue;
      }
      return [map, offset];
    }
    case 7:
      return [info === 20 ? false : info === 21 ? true : null, offset];
    default:
      throw new Error('Unsupported CBOR type');
  }
}

const ATTESTED_CREDENTIAL = 0x40;

// The authenticator data inside an attestation object, and the credential's public key as SubjectPublicKeyInfo,
// which AuthenticatorAttestationResponse.getPublicKey() returns.
export function readAttestation(attestationObject: Buffer): {
  authenticatorData: Buffer;
  publicKey: Buffer | null;
  algorithm: number;
} {
  const [decoded] = readCbor(attestationObject, 0);
  const authenticatorData = decoded instanceof Map ? decoded.get('authData') : undefined;
  if (!Buffer.isBuffer(authenticatorData) || authenticatorData.length < 37) throw new Error('No authenticator data');
  if (!(authenticatorData[32]! & ATTESTED_CREDENTIAL)) return { authenticatorData, publicKey: null, algorithm: ES256 };
  const idLength = authenticatorData.readUInt16BE(53);
  const [key] = readCbor(authenticatorData, 55 + idLength);
  if (!(key instanceof Map)) throw new Error('No credential public key');
  const algorithm = key.get(3);
  const b64 = (value: unknown) => (Buffer.isBuffer(value) ? value.toString('base64url') : null);
  const [type, first, second, third] = [key.get(1), key.get(-1), b64(key.get(-2)), b64(key.get(-3))];
  // COSE keys as JWKs: EC2 P-256 for ES256, OKP Ed25519 for EdDSA, RSA for RS256.
  const jwk =
    algorithm === ES256 && type === 2 && first === 1 && second && third
      ? { kty: 'EC', crv: 'P-256', x: second, y: third }
      : algorithm === EDDSA && type === 1 && first === 6 && second
        ? { kty: 'OKP', crv: 'Ed25519', x: second }
        : algorithm === RS256 && type === 3 && b64(first) && second
          ? { kty: 'RSA', n: b64(first)!, e: second }
          : null;
  const publicKey = jwk
    ? crypto.createPublicKey({ key: jwk, format: 'jwk' }).export({ type: 'spki', format: 'der' })
    : null;
  return { authenticatorData, publicKey, algorithm: typeof algorithm === 'number' ? algorithm : ES256 };
}

// The reply the page turns into a PublicKeyCredential; binary fields travel as base64url.
export function pageCredential(kind: 'create' | 'get', result: NativeResult): PasskeyReply {
  const encode = (value: unknown) => (Buffer.isBuffer(value) ? value.toString('base64url') : null);
  const attachment = result.attachment === 'cross-platform' ? 'cross-platform' : 'platform';
  const common = {
    id: encode(result.credentialId),
    clientDataJSON: encode(result.clientDataJSON),
    authenticatorAttachment: attachment,
    // Security keys say how they connect; the system's own passkeys sync and travel to phones over hybrid.
    transports:
      typeof result.transports === 'string'
        ? result.transports.split(',').filter((transport) => ['usb', 'nfc', 'ble'].includes(transport))
        : attachment === 'platform'
          ? ['hybrid', 'internal']
          : ['hybrid'],
  };
  if (kind === 'get') {
    return {
      credential: {
        ...common,
        authenticatorData: encode(result.authenticatorData),
        signature: encode(result.signature),
        userHandle: encode(result.userHandle),
      },
    };
  }
  const attestationObject = result.attestationObject as Buffer;
  const { authenticatorData, publicKey, algorithm } = readAttestation(attestationObject);
  return {
    credential: {
      ...common,
      attestationObject: encode(attestationObject),
      authenticatorData: encode(authenticatorData),
      publicKey: encode(publicKey),
      publicKeyAlgorithm: algorithm,
    },
  };
}

interface SystemPasskeysHost {
  windowFor: (contents: WebContents) => BaseWindow | undefined;
  // Shows items beside anchor (page coordinates) and answers with the chosen item's id, or null.
  chooseAccount: (
    contents: WebContents,
    anchor: Rectangle,
    title: string,
    items: PickerItem[],
  ) => Promise<string | null>;
}

function siteOf(origin: string): string | null {
  const host = URL.parse(origin)?.hostname;
  return host ? (getDomain(host, { allowPrivateDomains: true }) ?? host) : null;
}

// The origin a request is made for: the tab's own frame, or one of its iframes when the tab's preload relays for
// it. topOrigin is set when that iframe is on another origin.
// shortcut: same-site iframes only, because a frame's request and reply pass through the tab's page world, where an
// embedding site on another site could read the challenge and credential IDs; cross-site needs a subframe preload.
export function requestOrigins(
  mainOrigin: string,
  childOrigins: readonly string[],
  frameOrigin: unknown,
): { origin: string; topOrigin?: string } | null {
  if (frameOrigin === undefined) return { origin: mainOrigin };
  if (typeof frameOrigin !== 'string' || !childOrigins.includes(frameOrigin)) return null;
  if (frameOrigin === mainOrigin) return { origin: mainOrigin };
  const site = siteOf(frameOrigin);
  return site && site === siteOf(mainOrigin) ? { origin: frameOrigin, topOrigin: mainOrigin } : null;
}

// The page side for frames, as source text; routePasskeys and framePasskeyBridge only use what their bodies define.
const FRAME_SCRIPT = `(${routePasskeys.toString()})((${framePasskeyBridge.toString()})());`;

const OTHER_DEVICE = '';

// Returns how to add the page side to a session, or null when this app cannot use the system sheet. Set
// YALQEN_SYSTEM_PASSKEYS=1 to route requests anyway while developing; macOS then refuses them without the entitlement.
export function installSystemPasskeys(owner: SystemPasskeysHost): ((browsing: Session) => void) | null {
  const native = nativeModule();
  if (!native || !(native.available() || process.env.YALQEN_SYSTEM_PASSKEYS === '1')) return null;
  let busy: WebContents | null = null;
  let busyOrigin: string | null = null;
  // The passkeys a tab's autofill request offers, until it asks again or navigates.
  const offered = new WeakMap<WebContents, { rpId: string; allow: Buffer[]; list: ListedCredential[] }>();
  const usable = (rpId: string, allow: Buffer[], ask: boolean) =>
    new Promise<ListedCredential[]>((resolve) =>
      native.listCredentials(rpId, ask, (_error, list) =>
        resolve(allow.length ? list.filter(({ id }) => allow.some((allowed) => allowed.equals(id))) : list),
      ),
    );
  const routed = new WeakSet<Session>();

  // Only the tab's own frame runs the preload; its iframes ask through it with frameOrigin.
  // ponytail: a compromised tab renderer could claim any origin among its own iframes; asking from the iframe's own
  // process needs a preload there (nodeIntegrationInSubFrames), which every other preload would then run in too.
  const originsOf = (event: IpcMainInvokeEvent, frameOrigin: unknown) => {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame) return null;
    return requestOrigins(
      frame.origin,
      frame.frames.map((child) => child.origin),
      frameOrigin,
    );
  };

  const handle = (kind: 'create' | 'get') => (event: IpcMainInvokeEvent, options: unknown, frameOrigin?: unknown) =>
    new Promise<PasskeyReply>((resolve) => {
      const origins = originsOf(event, frameOrigin);
      if (!origins) return resolve({ error: notAllowed('Not allowed in this frame.') });
      const request = nativeRequest(kind, options, origins.origin, origins.topOrigin);
      if ('name' in request) return resolve({ error: request });
      const window = owner.windowFor(event.sender);
      if (!window || window.isDestroyed()) return resolve({ error: notAllowed('The page has no window.') });
      if (busy) return resolve({ error: notAllowed('Another passkey request is showing.') });
      const contents = event.sender;
      const cancel = () => native.cancel();
      busy = contents;
      busyOrigin = origins.origin;
      contents.once('destroyed', cancel);
      try {
        native.request(window.getNativeWindowHandle(), request, (error, result) => {
          busy = null;
          if (!contents.isDestroyed()) contents.off('destroyed', cancel);
          try {
            resolve(error || !result ? { error: error ?? notAllowed('No credential.') } : pageCredential(kind, result));
          } catch (failure) {
            resolve({ error: notAllowed(String(failure)) });
          }
        });
      } catch (failure) {
        busy = null;
        contents.off('destroyed', cancel);
        resolve({ error: notAllowed(String(failure)) });
      }
    });

  ipcMain.handle(PageChannel.passkeyCreate, handle('create'));
  ipcMain.handle(PageChannel.passkeyGet, handle('get'));
  // Only the frame that started a request may cancel it, so an iframe cannot cancel the tab's own sign-in.
  ipcMain.on(PageChannel.passkeyCancel, (event, frameOrigin?: unknown) => {
    if (busy === event.sender && originsOf(event, frameOrigin)?.origin === busyOrigin) native.cancel();
  });

  // Passkey autofill: list what the tab may offer now, and show it when the page's field takes focus.
  ipcMain.handle(
    PageChannel.passkeyConditional,
    (event, options: unknown) =>
      new Promise<PasskeyReply | { ready: true }>((resolve) => {
        const origins = originsOf(event, undefined);
        if (!origins) return resolve({ error: notAllowed('Not allowed in this frame.') });
        const request = nativeRequest('get', options, origins.origin);
        if ('name' in request) return resolve({ error: request });
        const contents = event.sender;
        const allow = request.allow ?? [];
        // Never asks macOS for permission here: a page that only calls get() on load must not raise that prompt.
        void usable(request.rpId, allow, false).then((list) => {
          if (!contents.isDestroyed()) offered.set(contents, { rpId: request.rpId, allow, list });
          // Only ready, never how many: the page must not learn whether the user has a passkey before picking one.
          resolve({ ready: true });
        });
      }),
  );
  ipcMain.handle(PageChannel.passkeyPick, async (event, anchor: unknown) => {
    const contents = event.sender;
    const entry = offered.get(contents);
    const box = anchor as Partial<Rectangle> | null;
    if (!entry || event.senderFrame !== contents.mainFrame || busy) return null;
    // The user is at a passkey field now, so macOS may ask once whether this browser can list passkeys.
    if (!entry.list.length) entry.list = await usable(entry.rpId, entry.allow, true);
    if (contents.isDestroyed() || offered.get(contents) !== entry) return null;
    const { list } = entry;
    const rectangle = ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(box?.[key as keyof Rectangle]))
      ? (box as Rectangle)
      : { x: 0, y: 0, width: 0, height: 0 };
    const items: PickerItem[] = list.map((credential, index) => ({
      id: credential.id.toString('base64url'),
      title: credential.name || t('passkeys.account', { number: index + 1 }),
      detail: credential.provider || undefined,
      icon: 'key',
    }));
    items.push({ id: OTHER_DEVICE, title: t('passkeys.otherDevice'), icon: 'key', muted: true });
    const host = URL.parse(contents.mainFrame.origin)?.host ?? '';
    const picked = await owner.chooseAccount(contents, rectangle, t('passkeys.pickerTitle', { host }), items);
    return picked !== null && items.some((item) => item.id === picked) ? picked : null;
  });

  // Frames get the page side injected as they load; it does nothing in a frame that already has it.
  app.on('web-contents-created', (_event, contents) => {
    if (!routed.has(contents.session)) return;
    contents.on('did-navigate', () => offered.delete(contents));
    const inject = (isMainFrame: boolean, processId: number, routingId: number) => {
      if (isMainFrame) return;
      const frame = webFrameMain.fromId(processId, routingId);
      if (frame && /^https?:/.test(frame.url)) void frame.executeJavaScript(FRAME_SCRIPT).catch(() => {});
    };
    contents.on('did-frame-navigate', (_e, _url, _code, _status, isMainFrame, processId, routingId) =>
      inject(isMainFrame, processId, routingId),
    );
    contents.on('did-frame-finish-load', (_e, isMainFrame, processId, routingId) =>
      inject(isMainFrame, processId, routingId),
    );
  });
  return (browsing) => {
    routed.add(browsing);
    browsing.registerPreloadScript({ type: 'frame', filePath: preloadPath('system-passkeys') });
  };
}
