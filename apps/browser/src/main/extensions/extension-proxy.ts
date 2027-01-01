import path from 'node:path';
import { writeFileAtomic } from '../storage/json-file.js';
import { proxyHost, proxyPort } from '../../shared/proxy.js';
import { listOf, objectOf } from '../../shared/untyped.js';
import { usesProxy, type ProxyConfigLike } from '../privacy/proxy.js';
import type { ExtensionBridgeEvent } from '../../shared/extension-bridge.js';
import type { ExtensionGrants } from './extension-grants.js';
import { readJson } from './extension-manifest.js';

const DEFAULT_PORTS = new Map<unknown, number>([
  ['http', 80],
  ['https', 443],
  ['socks4', 1080],
  ['socks5', 1080],
]);

function serverRule(value: unknown): string {
  const { scheme = 'http', host, port } = objectOf(value);
  const defaultPort = DEFAULT_PORTS.get(scheme);
  if (defaultPort === undefined) throw new Error('Unsupported proxy scheme.');
  const name = typeof host === 'string' ? proxyHost(host) : null;
  const number = port === undefined ? defaultPort : proxyPort(port);
  if (!name || !number) throw new Error('Invalid proxy server.');
  return `${scheme as string}://${name}:${number}`;
}

/** The value of chrome.proxy.settings as Electron's setProxy() takes it. */
export function extensionProxyConfig(value: unknown): ProxyConfigLike {
  const { mode, rules, pacScript } = objectOf(value);
  if (mode === 'direct' || mode === 'auto_detect' || mode === 'system') return { mode };
  if (mode === 'pac_script') {
    const { data, url } = objectOf(pacScript);
    if (typeof data === 'string')
      return {
        mode,
        pacScript: `data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(data).toString('base64')}`,
      };
    if (typeof url === 'string' && /^https?:\/\//.test(url)) return { mode, pacScript: url };
    throw new Error('Invalid PAC script.');
  }
  if (mode !== 'fixed_servers') throw new Error('Unsupported proxy mode.');
  const { singleProxy, proxyForHttp, proxyForHttps, fallbackProxy, bypassList } = objectOf(rules);
  const proxyRules = singleProxy
    ? serverRule(singleProxy)
    : Object.entries({ http: proxyForHttp, https: proxyForHttps, socks: fallbackProxy })
        .flatMap(([scheme, server]) => (server ? [`${scheme}=${serverRule(server)}`] : []))
        .join(';');
  if (!proxyRules) throw new Error('No proxy server given.');
  const proxyBypassRules = listOf(bypassList)
    .filter((rule) => typeof rule === 'string')
    .join(',');
  return { mode, proxyRules, ...(proxyBypassRules && { proxyBypassRules }) };
}

interface ProxyHolder {
  extensionId: string;
  value: unknown;
}

/**
 * Remembers which extensions set a proxy, the one in use last, so a restarted browser is on that route before its first
 * request. The extension itself only runs a moment later, and until then every page would load without the VPN.
 */
export class ExtensionProxyStore {
  private readonly file: string;
  readonly holders: ProxyHolder[];
  readonly config: ProxyConfigLike | null;

  constructor(directory: string) {
    this.file = path.join(directory, 'extension-proxy.json');
    this.holders = listOf(readJson(this.file)).flatMap((saved) => {
      const { extensionId, value } = objectOf(saved);
      if (typeof extensionId !== 'string') return [];
      try {
        extensionProxyConfig(value);
        return [{ extensionId, value }];
      } catch (error) {
        console.warn('[extensions] a saved proxy is not usable:', error);
        return [];
      }
    });
    const inUse = this.holders.at(-1);
    this.config = inUse ? extensionProxyConfig(inUse.value) : null;
  }

  save(holders: ProxyHolder[]): void {
    writeFileAtomic(this.file, JSON.stringify(holders));
  }
}

export interface ExtensionProxyHost {
  store: Pick<ExtensionProxyStore, 'holders' | 'save'>;
  /** Whether the user's own proxy setting is on, which no extension may replace. */
  userControlled(): boolean;
  /** Settles once every session uses the route, so the extension does not report a connection too early. */
  apply(config: ProxyConfigLike | null): Promise<void>;
  /** Loads the pages again that the last route kept from loading. */
  retryPages(): void;
}

export interface ProxyChallenge {
  /** What is loading. The extension does not learn it: it does not run in every window, and sites can be kept from it. */
  url: string;
  host: string;
  port: number;
  realm: string;
  scheme: string;
}

export interface ProxyCredentials {
  username: string;
  password: string;
}

// Proton VPN clears its proxy before it sets the next one, and when it starts it first asks its server which one.
const CLEAR_DELAY_MS = 2000;
const START_CLEAR_DELAY_MS = 10_000;
const START_MS = 15_000;
// Proton VPN points to this port, where nothing answers, whenever its worker starts, also while it is not connected.
const BLOCKING_SERVER = /^\w+:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):9$/;
const blocksPages = ({ proxyRules }: ProxyConfigLike) => BLOCKING_SERVER.test(proxyRules ?? '');
// The errors Chrome reports to proxy extensions.
const REPORTED_ERRORS = new Set([
  'ERR_PROXY_AUTH_UNSUPPORTED',
  'ERR_PROXY_CONNECTION_FAILED',
  'ERR_TUNNEL_CONNECTION_FAILED',
]);
const REQUEST_EVENT_MS = 5000;
const AUTH_TIMEOUT_MS = 25_000;
const AUTH_ATTEMPTS = 3;
const AUTH_WINDOW_MS = 30_000;

export class ExtensionProxy {
  private host: ExtensionProxyHost | null = null;
  /** The extensions that set a proxy. The last one is in use, and the one before it takes over when it lets go. */
  private holders: ProxyHolder[] = [];
  /** The extension whose route is in use, which a cleared one still is for a moment. */
  private routeOwner: string | null = null;
  /** Runs while a route waits to be released, or a blocking one waits to be used. */
  private waiting: NodeJS.Timeout | null = null;
  private starting = false;
  /** Whether the route in use only blocks and took the place of none, so letting go of it reveals nothing. */
  private blocksUnprotected = false;
  private readonly pending = new Map<string, { extensionId: string; settle: (response: unknown) => void }>();
  private readonly attempts = new Map<string, number>();
  private requests = 0;
  private lastRequestEvent = -Infinity;

  constructor(
    private readonly grants: Pick<ExtensionGrants, 'check' | 'has' | 'holders'>,
    private readonly deliver: (id: string, name: ExtensionBridgeEvent, args: unknown[], patienceMs?: number) => void,
  ) {}

  attach(host: ExtensionProxyHost): void {
    this.host = host;
    this.holders = host.store.holders;
    this.routeOwner = this.holder?.extensionId ?? null;
    this.starting = this.holder !== null;
    setTimeout(() => (this.starting = false), START_MS).unref();
  }

  /** Whether an extension that may set a proxy is loaded. */
  get possible(): boolean {
    return this.grants.holders('proxy').length > 0;
  }

  /** The extension whose route is in use: none while the user's own proxy setting is on. */
  get controller(): string | null {
    return this.host?.userControlled() ? null : this.routeOwner;
  }

  call(extensionId: string, method: string, [details, response]: unknown[]): unknown {
    this.grants.check(extensionId, 'proxy');
    if (!this.host) throw new Error('proxy is not available.');
    if (method === 'get') return this.state(extensionId);
    if (method === 'answerAuth') return void this.answer(extensionId, details, response);
    const others = this.holders.filter((holder) => holder.extensionId !== extensionId);
    if (method === 'clear') return others.length < this.holders.length ? this.clear(others) : undefined;
    if (method !== 'set') throw new Error('Unsupported proxy method');
    if (this.host.userControlled()) throw new Error('The proxy is set in the browser settings.');
    const { value } = objectOf(details);
    const config = extensionProxyConfig(value);
    const holders = [...others, { extensionId, value }];
    // Without a route there is nothing to protect yet, and using this one would stop every page that is loading.
    if (!this.routeOwner && blocksPages(config)) return this.holdLater(holders, CLEAR_DELAY_MS);
    return this.hold(holders);
  }

  /** Gives the connection back once the extension that holds it is gone, turned off or may no longer set a proxy. */
  releaseUnloaded(): void {
    const allowed = (id: string) => this.grants.has(id, 'proxy');
    const holders = this.holders.filter(({ extensionId }) => allowed(extensionId));
    if (holders.length < this.holders.length || (this.routeOwner && !allowed(this.routeOwner))) void this.hold(holders);
  }

  /** Tells extensions that a page could not be loaded because of the proxy, so a VPN can recover or change servers. */
  failed(error: string): void {
    if (!this.controller || !REPORTED_ERRORS.has(error)) return;
    for (const id of this.grants.holders('proxy'))
      this.deliver(id, 'proxy.onProxyError', [{ fatal: true, error: `net::${error}`, details: '' }]);
  }

  /** Tells the extension in use that something is loading, so a VPN renews its password before the server refuses it. */
  requested(): void {
    const extensionId = this.controller;
    const now = performance.now();
    if (!extensionId || now - this.lastRequestEvent < REQUEST_EVENT_MS) return;
    if (!this.grants.has(extensionId, 'webRequest')) return;
    this.lastRequestEvent = now;
    this.deliver(extensionId, 'webRequest.onBeforeRequest', [
      {
        requestId: `proxy-${++this.requests}`,
        url: 'about:blank',
        method: 'GET',
        tabId: -1,
        frameId: -1,
        parentFrameId: -1,
        type: 'other',
        timeStamp: Date.now(),
      },
    ]);
  }

  /** The user's own proxy setting changed, which decides whether an extension may set one. */
  changed(): void {
    for (const id of this.grants.holders('proxy')) this.deliver(id, 'proxy.onChange', [this.state(id)]);
  }

  /** Asks the extension whose proxy is in use for its credentials. Null means no answer, so the request fails. */
  authenticate({ url, host, port, realm, scheme }: ProxyChallenge): Promise<ProxyCredentials | null> {
    const extensionId = this.controller;
    if (!extensionId || !this.grants.has(extensionId, 'webRequestAuthProvider')) return Promise.resolve(null);
    // A proxy that refuses the credentials asks again at once, which would never end.
    const target = `${host}:${port} ${url}`;
    const attempt = (this.attempts.get(target) ?? 0) + 1;
    if (attempt > AUTH_ATTEMPTS) return Promise.resolve(null);
    if (attempt === 1) setTimeout(() => this.attempts.delete(target), AUTH_WINDOW_MS).unref();
    this.attempts.set(target, attempt);
    const requestId = `proxy-${++this.requests}`;
    return new Promise((resolve) => {
      const settle = (response: unknown) => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        const { username, password } = objectOf(objectOf(response).authCredentials);
        resolve(typeof username === 'string' && typeof password === 'string' ? { username, password } : null);
      };
      const timer = setTimeout(() => settle(null), AUTH_TIMEOUT_MS);
      this.pending.set(requestId, { extensionId, settle });
      const details = {
        requestId,
        url: `http://${host}:${port}/`,
        method: 'GET',
        tabId: -1,
        frameId: -1,
        parentFrameId: -1,
        type: 'other',
        timeStamp: Date.now(),
        isProxy: true,
        scheme,
        realm,
        challenger: { host, port },
        statusCode: 407,
        statusLine: 'HTTP/1.1 407 Proxy Authentication Required',
      };
      this.deliver(extensionId, 'webRequest.onAuthRequired', [details], AUTH_TIMEOUT_MS);
    });
  }

  private get holder(): ProxyHolder | null {
    return this.holders.at(-1) ?? null;
  }

  private state(extensionId: string) {
    const value = this.holder?.value ?? { mode: 'system' };
    if (this.host?.userControlled()) return { value: { mode: 'system' }, levelOfControl: 'not_controllable' };
    if (!this.holder) return { value, levelOfControl: 'controllable_by_this_extension' };
    const own = this.holder.extensionId === extensionId;
    return { value, levelOfControl: own ? 'controlled_by_this_extension' : 'controlled_by_other_extensions' };
  }

  /** Keeps the old route in use a moment longer, so no request goes out between it and the next one. */
  private clear(holders: ProxyHolder[]): void | Promise<void> {
    if (holders.length || !this.routeOwner || this.blocksUnprotected) return this.hold(holders);
    this.holdLater(holders, this.starting ? START_CLEAR_DELAY_MS : CLEAR_DELAY_MS);
    // Saved with the route while starting: a browser closed before the next one is set must not open without it.
    if (!this.starting) this.host?.store.save(holders);
  }

  private holdLater(holders: ProxyHolder[], delay: number): void {
    this.keep(holders);
    this.waiting = setTimeout(() => void this.hold(holders), delay);
    this.changed();
  }

  private keep(holders: ProxyHolder[]): void {
    if (this.waiting) clearTimeout(this.waiting);
    this.waiting = null;
    this.holders = holders;
    this.attempts.clear();
  }

  private async hold(holders: ProxyHolder[]): Promise<void> {
    this.keep(holders);
    this.host?.store.save(holders);
    const { holder } = this;
    const config = holder && extensionProxyConfig(holder.value);
    const blocks = config !== null && blocksPages(config);
    // Never after a VPN let go of its route: pages that failed on it would load again with the real address.
    const retry = config ? usesProxy(config) && !blocks : this.blocksUnprotected;
    this.blocksUnprotected = blocks && (this.blocksUnprotected || !this.routeOwner);
    this.routeOwner = holder?.extensionId ?? null;
    await this.host?.apply(config);
    this.changed();
    if (retry) this.host?.retryPages();
  }

  private answer(extensionId: string, requestId: unknown, response: unknown): void {
    const request = this.pending.get(String(requestId));
    if (request?.extensionId === extensionId) request.settle(response);
  }
}
