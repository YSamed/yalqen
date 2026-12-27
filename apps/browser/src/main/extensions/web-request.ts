import type { OnBeforeRequestListenerDetails, Session, UploadData, WebContents, WebFrameMain } from 'electron';
import { ExtensionBridgeChannel, urlMatchesPattern } from '../../shared/extension-bridge.js';
import { objectOf, stringsOf } from '../../shared/untyped.js';
import { WEB_STORE_ORIGIN } from '../../shared/web-store.js';
import {
  CANCEL_REQUEST,
  HEADER_STAGE,
  setEndStage,
  setReceiveStage,
  setSendStage,
  type EndStage,
  type ReceiveStage,
  type SendStage,
} from '../privacy/header-stages.js';
import { hostPermitted } from './extension-cookies.js';
import type { ExtensionGrants } from './extension-grants.js';
import { framePosition } from './extension-navigation.js';
import { RESOURCE_TYPE, type NetRequestVerdict } from './net-request.js';

const EVENTS = [
  'onBeforeRequest',
  'onBeforeSendHeaders',
  'onSendHeaders',
  'onHeadersReceived',
  'onBeforeRedirect',
  'onResponseStarted',
  'onCompleted',
  'onErrorOccurred',
] as const;
type RequestEvent = (typeof EVENTS)[number];

// Chrome waits forever; here a page that hangs lets its requests through instead of stopping the whole browser.
const ANSWER_TIMEOUT_MS = 10_000;

interface Listener {
  id: number;
  extensionId: string;
  contents: WebContents;
  event: RequestEvent;
  urls: string[];
  types: string[] | null;
  tabId: number | null;
  windowId: number | null;
  extra: string[];
}

interface Header {
  name: string;
  value: string;
}

interface RequestDetails {
  id: number;
  url: string;
  method: string;
  resourceType: string;
  timestamp: number;
  initiatorOrigin?: string;
  webContents?: WebContents;
  frame?: WebFrameMain | null;
}

type Fields = Record<string, unknown> & { requestHeaders?: Header[]; responseHeaders?: Header[] };

interface Answer {
  cancel?: boolean;
  redirectUrl?: string;
  requestHeaders?: Header[];
  responseHeaders?: Header[];
}

interface WebRequestHost {
  /** The id extensions know the page's tab by, or -1. */
  tabId(contents: WebContents): number;
  windowId(contents: WebContents): number;
}

function headerList(headers: Record<string, string | string[]> = {}): Header[] {
  return Object.entries(headers).flatMap(([name, value]) => [value].flat().map((one) => ({ name, value: one })));
}

function parseHeaders(raw: unknown): Header[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((item) => {
    const { name, value, binaryValue } = objectOf(item);
    if (typeof name !== 'string' || !name) return [];
    if (Array.isArray(binaryValue)) return [{ name, value: Buffer.from(binaryValue).toString('latin1') }];
    return [{ name, value: typeof value === 'string' ? value : '' }];
  });
}

function headerLists(headers: readonly Header[]): Record<string, string[]> {
  const lists: Record<string, string[]> = {};
  for (const { name, value } of headers) (lists[name] ??= []).push(value);
  return lists;
}

function requestBody(uploadData: readonly UploadData[] | undefined): Record<string, unknown> | undefined {
  if (!uploadData?.length) return undefined;
  return {
    raw: uploadData.map(({ bytes, file }) =>
      file ? { file } : { bytes: bytes ? new Uint8Array(bytes).buffer : new ArrayBuffer(0) },
    ),
  };
}

function redirectAllowed(url: string, extensionId: string): boolean {
  return /^(https?|wss?|data):/i.test(url) || url.startsWith(`chrome-extension://${extensionId}/`);
}

// chrome.webRequest for Manifest V2 pages. Chromium's own implementation stops working as soon as the app listens to
// session.webRequest, which Yalqen always does, so the events are taken from there and passed on.
export class ExtensionWebRequests {
  private listeners: Listener[] = [];
  private readonly attached = new Set<string>();
  private readonly followed = new WeakSet<WebContents>();
  private readonly waiting = new Map<number, { contents: WebContents; finish: (answer: unknown) => void }>();
  private nextToken = 0;

  constructor(
    private readonly session: Session,
    private readonly grants: Pick<ExtensionGrants, 'of' | 'has' | 'check'>,
    private readonly host: WebRequestHost,
  ) {}

  call(extensionId: string, contents: WebContents | undefined, method: unknown, args: unknown[]): undefined {
    this.grants.check(extensionId, 'webRequest');
    if (!contents) throw new Error('webRequest needs an extension page.');
    if (method === 'answer') {
      const waiting = this.waiting.get(args[0] as number);
      if (waiting?.contents === contents) waiting.finish(args[1]);
    } else if (method === 'listen') {
      this.listen(extensionId, contents, args);
    } else if (method === 'unlisten') {
      this.drop((listener) => listener.contents === contents && listener.id === args[0]);
    } else throw new Error('Unsupported webRequest method');
  }

  forget(extensionId: string): void {
    this.drop((listener) => listener.extensionId === extensionId);
  }

  decide(session: Session, details: OnBeforeRequestListenerDetails): Promise<NetRequestVerdict | null> | null {
    if (session !== this.session) return null;
    const asked = this.tell('onBeforeRequest', details, (extra) =>
      extra.includes('requestBody') ? { requestBody: requestBody(details.uploadData) } : {},
    );
    return (
      asked?.then(({ cancel, redirectUrl }) => {
        if (cancel) return { cancel };
        return redirectUrl && redirectUrl !== details.url ? { redirectURL: redirectUrl } : null;
      }) ?? null
    );
  }

  private listen(extensionId: string, contents: WebContents, [id, name, filter, extra]: unknown[]): void {
    const event = EVENTS.find((known) => known === name);
    if (typeof id !== 'number' || !event) throw new Error('Unsupported webRequest event');
    const { urls, types, tabId, windowId } = objectOf(filter);
    const spec = stringsOf(extra);
    if (stringsOf(urls).length === 0) throw new Error('webRequest needs a list of urls.');
    if (spec.includes('blocking')) this.grants.check(extensionId, 'webRequestBlocking');
    this.listeners.push({
      id,
      extensionId,
      contents,
      event,
      urls: stringsOf(urls),
      types: Array.isArray(types) ? stringsOf(types) : null,
      tabId: typeof tabId === 'number' ? tabId : null,
      windowId: typeof windowId === 'number' ? windowId : null,
      extra: spec,
    });
    this.follow(contents);
    this.attach();
  }

  // The listeners of a page end with its document.
  private follow(contents: WebContents): void {
    if (this.followed.has(contents)) return;
    this.followed.add(contents);
    const drop = () => this.dropPage(contents);
    contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) drop();
    });
    contents.on('render-process-gone', drop);
    contents.once('destroyed', drop);
  }

  private dropPage(contents: WebContents): void {
    this.drop((listener) => listener.contents === contents);
    for (const waiting of [...this.waiting.values()]) if (waiting.contents === contents) waiting.finish(null);
  }

  private drop(unwanted: (listener: Listener) => boolean): void {
    this.listeners = this.listeners.filter((listener) => !unwanted(listener));
    this.attach();
  }

  private attach(): void {
    const { session } = this;
    const { webRequest } = session;
    const toggle = (events: RequestEvent[], set: (wanted: boolean) => void) => {
      const wanted = this.listeners.some(({ event }) => events.includes(event));
      if (wanted === this.attached.has(events[0]!)) return;
      if (wanted) this.attached.add(events[0]!);
      else this.attached.delete(events[0]!);
      set(wanted);
    };
    toggle(['onBeforeSendHeaders'], (wanted) =>
      setSendStage(session, HEADER_STAGE.webRequest, wanted ? this.beforeSendHeaders : null),
    );
    toggle(['onHeadersReceived'], (wanted) =>
      setReceiveStage(session, HEADER_STAGE.webRequest, wanted ? this.headersReceived : null),
    );
    toggle(['onCompleted', 'onErrorOccurred'], (wanted) =>
      setEndStage(session, HEADER_STAGE.webRequest, wanted ? this.ended : null),
    );
    toggle(['onSendHeaders'], (wanted) =>
      webRequest.onSendHeaders(
        wanted
          ? (details) =>
              void this.tell('onSendHeaders', details, (extra) =>
                extra.includes('requestHeaders') ? { requestHeaders: headerList(details.requestHeaders) } : {},
              )
          : null,
      ),
    );
    toggle(['onResponseStarted'], (wanted) =>
      webRequest.onResponseStarted(
        wanted ? (details) => void this.tell('onResponseStarted', details, this.response(details)) : null,
      ),
    );
    toggle(['onBeforeRedirect'], (wanted) =>
      webRequest.onBeforeRedirect(
        wanted
          ? (details) =>
              void this.tell('onBeforeRedirect', details, (extra) => ({
                ...this.response(details)(extra),
                redirectUrl: details.redirectURL,
              }))
          : null,
      ),
    );
  }

  private readonly beforeSendHeaders: SendStage = (details, headers) => {
    const asked = this.tell('onBeforeSendHeaders', details, (extra) =>
      extra.includes('requestHeaders') ? { requestHeaders: headerList(headers) } : {},
    );
    if (!asked) return null;
    return asked.then(({ cancel, requestHeaders }) => {
      if (cancel) return CANCEL_REQUEST;
      return requestHeaders ? Object.fromEntries(requestHeaders.map(({ name, value }) => [name, value])) : null;
    });
  };

  private readonly headersReceived: ReceiveStage = (details) => {
    const asked = this.tell('onHeadersReceived', details, this.response(details));
    if (!asked) return null;
    return asked.then(({ cancel, responseHeaders }) => {
      if (cancel) return { cancel };
      return responseHeaders ? { responseHeaders: headerLists(responseHeaders) } : null;
    });
  };

  private readonly ended: EndStage = (event, details) => {
    void this.tell(event, details, (extra) =>
      event === 'onCompleted'
        ? this.response(details)(extra)
        : { error: details.error, fromCache: details.fromCache ?? false },
    );
  };

  private response(details: {
    statusCode: number;
    statusLine: string;
    fromCache?: boolean;
    ip?: string;
    responseHeaders?: Record<string, string[]>;
  }): (extra: readonly string[]) => Fields {
    return (extra) => ({
      statusCode: details.statusCode,
      statusLine: details.statusLine,
      ...(details.fromCache === undefined ? {} : { fromCache: details.fromCache }),
      ...(details.ip ? { ip: details.ip } : {}),
      ...(extra.includes('responseHeaders') ? { responseHeaders: headerList(details.responseHeaders) } : {}),
    });
  }

  /** Passes an event on. Null when no listener may change the request, so it does not have to wait. */
  private tell(
    event: RequestEvent,
    details: RequestDetails,
    fields: (extra: readonly string[]) => Fields,
  ): Promise<Answer> | null {
    const candidates = this.listeners.filter((listener) => listener.event === event);
    if (candidates.length === 0) return null;
    const request = this.describe(details);
    const pages = new Map<WebContents, Listener[]>();
    for (const listener of candidates) {
      if (!this.wants(listener, request)) continue;
      const page = pages.get(listener.contents);
      if (page) page.push(listener);
      else pages.set(listener.contents, [listener]);
    }
    const groups = [...pages.values()].map((listeners) => {
      const extra = listeners.flatMap((listener) => listener.extra);
      return { listeners, blocking: extra.includes('blocking'), details: { ...request, ...fields(extra) } };
    });
    if (groups.some(({ blocking }) => blocking)) return this.ask(groups);
    for (const { listeners, details } of groups) this.send(listeners, details, null);
    return null;
  }

  // One page after the other, so each sees the headers the one before it changed.
  private async ask(groups: readonly { listeners: Listener[]; blocking: boolean; details: Fields }[]): Promise<Answer> {
    const result: Answer = {};
    for (const { listeners, blocking, details } of groups) {
      for (const key of ['requestHeaders', 'responseHeaders'] as const)
        if (details[key] && result[key]) details[key] = result[key];
      if (!blocking) {
        this.send(listeners, details, null);
        continue;
      }
      const answer = objectOf(await this.answer(listeners, details));
      if (answer.cancel === true) return { cancel: true };
      const { redirectUrl } = answer;
      if (typeof redirectUrl === 'string' && redirectAllowed(redirectUrl, listeners[0]!.extensionId))
        result.redirectUrl ??= redirectUrl;
      for (const key of ['requestHeaders', 'responseHeaders'] as const) {
        const headers = details[key] && parseHeaders(answer[key]);
        if (headers) result[key] = headers;
      }
    }
    return result;
  }

  private answer(listeners: readonly Listener[], details: Fields): Promise<unknown> {
    const { contents } = listeners[0]!;
    return new Promise((resolve) => {
      const token = ++this.nextToken;
      const finish = (answer: unknown) => {
        clearTimeout(timer);
        this.waiting.delete(token);
        resolve(answer);
      };
      const timer = setTimeout(() => finish(null), ANSWER_TIMEOUT_MS);
      this.waiting.set(token, { contents, finish });
      if (!this.send(listeners, details, token)) finish(null);
    });
  }

  private send(listeners: readonly Listener[], details: Fields, token: number | null): boolean {
    const { contents } = listeners[0]!;
    if (contents.isDestroyed()) return false;
    const ids = listeners.map(({ id }) => id);
    contents.send(ExtensionBridgeChannel.event, 'webRequest.event', [token, ids, details]);
    return true;
  }

  // Chrome shows an extension a request only when it may access both the address and the page that asks for it.
  private wants(listener: Listener, request: ReturnType<ExtensionWebRequests['describe']>): boolean {
    const { extensionId, urls, types, tabId, windowId } = listener;
    const { url, type, initiator } = request;
    if (types && !types.includes(type)) return false;
    if (tabId !== null && tabId !== request.tabId) return false;
    if (windowId !== null && windowId !== request.windowId) return false;
    if (!urls.some((pattern) => urlMatchesPattern(pattern, url))) return false;
    if (url.startsWith(`${WEB_STORE_ORIGIN}/`) || initiator === WEB_STORE_ORIGIN) return false;
    const { hosts } = this.grants.of(extensionId);
    if (!hostPermitted(hosts, url.replace(/^ws/, 'http'))) return false;
    if (type === 'main_frame' || type === 'sub_frame' || !initiator || initiator === 'null') return true;
    return initiator === `chrome-extension://${extensionId}` || hostPermitted(hosts, initiator);
  }

  private describe(details: RequestDetails) {
    const type = RESOURCE_TYPE[details.resourceType] ?? 'other';
    const { webContents: contents, initiatorOrigin: initiator } = details;
    const living = contents && !contents.isDestroyed() ? contents : null;
    return {
      requestId: String(details.id),
      url: details.url,
      method: details.method,
      type,
      tabId: living ? this.host.tabId(living) : -1,
      windowId: living ? this.host.windowId(living) : -1,
      timeStamp: details.timestamp,
      ...(initiator ? { initiator } : {}),
      ...this.position(details, type),
    };
  }

  private position(details: RequestDetails, type: string): { frameId: number; parentFrameId: number } {
    if (type === 'main_frame') return { frameId: 0, parentFrameId: -1 };
    try {
      if (details.frame) return framePosition(details.frame);
    } catch {
      // The frame went away while its request was on the way.
    }
    return { frameId: -1, parentFrameId: -1 };
  }
}
