import { dialog, type BaseWindow, type MessageBoxOptions, type Session, type WebContents } from 'electron';
import {
  permissionOrigin,
  permissionQuestion,
  permissionTitle,
  requestedPermissions,
  type PermissionStore,
  type SitePermission,
} from './permissions.js';
import { t } from '../../shared/i18n.js';
import { openSystemSettings, requestSystemAccess } from './system-access.js';
import type { AppLinks } from './app-links.js';
import type { SitePromptIcon, SitePromptRequest } from '../../shared/types.js';
import { HEADER_STAGE, setReceiveStage } from './header-stages.js';

const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write', 'mediaKeySystem']);

type MediaDevice = 'camera' | 'microphone';

// Electron never asks a permission handler before Widevine runs on macOS, so DRM is gated by Permissions Policy,
// which nested frames cannot lift. Service worker fetches carry no webContents, so they get the policy too.
// shortcut: a page a service worker builds itself or serves from a cache filled earlier skips the policy, gate EME in Chromium if that matters.
const DRM_BLOCKED_POLICY = 'encrypted-media=()';
// shortcut: the prompt depends on Chromium's console wording, recheck it on every Electron upgrade.
const DRM_VIOLATION = /^(Permissions policy violation: encrypted-media\b|Encrypted Media access has been blocked)/;

const carriesDocument = (details: { resourceType: string; webContents?: WebContents }): boolean =>
  details.resourceType === 'mainFrame' ||
  (!details.webContents && (details.resourceType === 'xhr' || details.resourceType === 'other'));

function withBlockedDrm(headers: Record<string, string[]>): Record<string, string[]> {
  const name = Object.keys(headers).find((key) => key.toLowerCase() === 'permissions-policy') ?? 'Permissions-Policy';
  return { ...headers, [name]: [...(headers[name] ?? []), DRM_BLOCKED_POLICY] };
}

const mediaDevices = (kinds: readonly SitePermission[]): MediaDevice[] =>
  kinds.filter((kind): kind is MediaDevice => kind === 'camera' || kind === 'microphone');

interface PermissionHandlerOptions {
  sessions: readonly (readonly [Session, boolean])[];
  storeFor: (browsing: Session, isPrivate: boolean) => PermissionStore | null;
  parentOf: (contents: WebContents) => BaseWindow | undefined;
  blockedRequests: () => readonly SitePermission[];
  appLinks: AppLinks;
  prompt?: (
    contents: WebContents,
    request: SitePromptRequest,
    stillNeeded: () => boolean,
  ) => Promise<string | null> | null;
}

const PROMPT_ICONS: Record<SitePermission, SitePromptIcon> = {
  camera: 'camera',
  microphone: 'microphone',
  geolocation: 'globe',
  notifications: 'bell',
  drm: 'shield',
  popups: 'external',
  apps: 'external',
};

function permissionRequest(host: string, kinds: SitePermission[]): SitePromptRequest {
  return {
    title: permissionTitle(kinds),
    detail: host,
    badge: kinds.map((kind) => PROMPT_ICONS[kind]),
    actions: [
      { id: 'allow', label: t('permissionHandlers.allow'), icon: 'check' },
      { id: 'once', label: t('permissionHandlers.allowOnce'), icon: 'clock' },
      { id: 'block', label: t('permissionHandlers.block'), icon: 'block' },
    ],
    siteSettings: true,
  };
}

export function installPermissionHandlers({
  sessions,
  storeFor,
  parentOf,
  blockedRequests,
  appLinks,
  prompt,
}: PermissionHandlerOptions): (browsing: Session, isPrivate: boolean) => void {
  let nativePrompts: Promise<unknown> = Promise.resolve();
  const nativeAsk = (
    contents: WebContents,
    origin: string,
    kinds: SitePermission[],
    stillNeeded: () => boolean,
  ): Promise<number> => {
    const answer = nativePrompts.then(async () => {
      if (!stillNeeded()) return -1;
      const parent = parentOf(contents);
      const options: MessageBoxOptions = {
        type: 'question',
        message: permissionQuestion(new URL(origin).host, kinds),
        detail: t('permissionHandlers.detail'),
        buttons: [t('permissionHandlers.allow'), t('permissionHandlers.allowOnce'), t('permissionHandlers.block')],
        defaultId: 2,
        cancelId: 2,
        noLink: true,
      };
      const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
      return response;
    });
    nativePrompts = answer.catch(() => {});
    return answer;
  };
  const NATIVE_ANSWERS = ['allow', 'once', 'block'] as const;

  const ask = async (
    contents: WebContents,
    store: PermissionStore,
    origin: string,
    kinds: SitePermission[],
  ): Promise<boolean> => {
    const undecided = () =>
      store.decide(origin, kinds) === 'ask' && !kinds.some((kind) => blockedRequests().includes(kind));
    if (!undecided()) return store.decide(origin, kinds) === 'allow';
    const bubble = prompt?.(contents, permissionRequest(new URL(origin).host, kinds), undecided);
    const action = bubble ? await bubble : NATIVE_ANSWERS[await nativeAsk(contents, origin, kinds, undecided)];
    // Re-read the store: the native queue or another tab may have answered for this site meanwhile.
    if (!action || !undecided()) return store.decide(origin, kinds) === 'allow';
    if (action === 'allow') store.set(origin, kinds, 'allow');
    else if (action === 'once') store.allowOnce(origin, kinds);
    else store.set(origin, kinds, 'deny');
    return action !== 'block';
  };

  const systemAccess = async (contents: WebContents, kinds: readonly SitePermission[]): Promise<boolean> => {
    for (const device of mediaDevices(kinds)) {
      if (await requestSystemAccess(device)) continue;
      const parent = parentOf(contents);
      const options: MessageBoxOptions = {
        type: 'warning',
        message: t(
          device === 'camera' ? 'permissionHandlers.systemCameraOff' : 'permissionHandlers.systemMicrophoneOff',
        ),
        detail: t('permissionHandlers.systemDetail'),
        buttons: [t('permissionHandlers.openSystemSettings'), t('permissionHandlers.notNow')],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      };
      const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
      if (response === 0) openSystemSettings(device);
      return false;
    }
    return true;
  };

  const watchedForDrm = new WeakSet<WebContents>();
  const askingDrm = new WeakSet<WebContents>();
  const drmAllowed = (store: PermissionStore | null, origin: string | null): boolean =>
    !!store && !!origin && !blockedRequests().includes('drm') && store.decide(origin, ['drm']) === 'allow';

  const watchForDrm = (contents: WebContents, browsing: Session, isPrivate: boolean) => {
    if (watchedForDrm.has(contents)) return;
    watchedForDrm.add(contents);
    contents.on('console-message', ({ message }) => {
      if (askingDrm.has(contents) || !DRM_VIOLATION.test(message)) return;
      const origin = permissionOrigin(contents.getURL());
      const store = storeFor(browsing, isPrivate);
      if (!origin || !store || store.decide(origin, ['drm']) !== 'ask') return;
      askingDrm.add(contents);
      ask(contents, store, origin, ['drm'])
        .then((allowed) => {
          if (allowed && !contents.isDestroyed()) contents.reload();
        })
        .catch(() => {})
        .finally(() => askingDrm.delete(contents));
    });
  };

  const add = (browsing: Session, isPrivate: boolean) => {
    setReceiveStage(browsing, HEADER_STAGE.drm, (details, headers) => {
      if (!carriesDocument(details)) return null;
      if (drmAllowed(storeFor(browsing, isPrivate), permissionOrigin(details.url))) return null;
      if (details.webContents) watchForDrm(details.webContents, browsing, isPrivate);
      return { responseHeaders: withBlockedDrm(headers) };
    });
    browsing.setPermissionRequestHandler((contents, permission, callback, details) => {
      if (ALLOWED_PERMISSIONS.has(permission)) {
        callback(true);
        return;
      }
      if (permission === 'openExternal') {
        const url = 'externalURL' in details ? details.externalURL : undefined;
        if (!url) {
          callback(false);
          return;
        }
        appLinks.ask(contents, url, details.requestingUrl, isPrivate).then(callback, () => callback(false));
        return;
      }
      if (permission === 'display-capture') {
        const origin = permissionOrigin(details.requestingUrl);
        callback(!!origin && origin === permissionOrigin(contents.getURL()));
        return;
      }
      const kinds = requestedPermissions(permission, 'mediaTypes' in details ? details.mediaTypes : []);
      const origin = permissionOrigin(details.requestingUrl);
      if (!kinds || !origin || origin !== permissionOrigin(contents.getURL())) {
        callback(false);
        return;
      }
      const store = storeFor(browsing, isPrivate);
      if (!store) {
        callback(false);
        return;
      }
      const decided = store.decide(origin, kinds);
      const siteAllowed =
        decided === 'ask' ? ask(contents, store, origin, kinds) : Promise.resolve(decided === 'allow');
      siteAllowed.then((allowed) => allowed && systemAccess(contents, kinds)).then(callback, () => callback(false));
    });
    browsing.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
      if (ALLOWED_PERMISSIONS.has(permission)) return true;
      const origin = permissionOrigin(requestingOrigin);
      if (!origin) return false;
      if (details.embeddingOrigin && permissionOrigin(details.embeddingOrigin) !== origin) return false;
      if (permission === 'display-capture') return !!contents && origin === permissionOrigin(contents.getURL());
      const kinds = requestedPermissions(permission, details.mediaType ? [details.mediaType] : []);
      if (!kinds) return false;
      return storeFor(browsing, isPrivate)?.decide(origin, kinds) === 'allow';
    });
  };
  for (const [browsing, isPrivate] of sessions) add(browsing, isPrivate);
  return add;
}
