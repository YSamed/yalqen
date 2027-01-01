import { connect } from 'node:net';
import { activeProxyServer, type ProxySetting, type ProxyStatus } from '../../shared/proxy.js';

export type WebRtcPolicy = 'default' | 'disable_non_proxied_udp';

export interface ProxyConfigLike {
  mode: 'system' | 'direct' | 'auto_detect' | 'fixed_servers' | 'pac_script';
  proxyRules?: string;
  proxyBypassRules?: string;
  pacScript?: string;
}

interface CommandLineLike {
  hasSwitch(name: string): boolean;
  getSwitchValue(name: string): string;
  appendSwitch(name: string, value?: string): void;
  removeSwitch(name: string): void;
}

const PROXY_SWITCHES = {
  proxyRules: 'proxy-server',
  proxyBypassRules: 'proxy-bypass-list',
  pacScript: 'proxy-pac-url',
} as const;
const BLINK_SWITCH = 'blink-settings';
const NO_DNS_PREFETCH = 'dnsPrefetchingEnabled=false';

/**
 * Electron reads these switches whenever it creates a session, and setProxy() only lands a moment later. Keeping them
 * current means a session opened later, such as a new space's, starts on the proxy before its first request.
 */
export class ProxySwitch {
  /** The proxy switches the browser was started with, which stay in charge while no other proxy is in use. */
  private readonly launch: Map<string, string>;
  private inUse = false;
  private possible = false;

  constructor(private readonly commandLine: CommandLineLike) {
    this.launch = new Map(
      Object.values(PROXY_SWITCHES).flatMap((name) => {
        const value = commandLine.hasSwitch(name) ? commandLine.getSwitchValue(name) : '';
        return value ? [[name, value]] : [];
      }),
    );
  }

  get launchServer(): string | null {
    return this.launch.get(PROXY_SWITCHES.proxyRules) ?? null;
  }

  set(config: ProxyConfigLike | null): void {
    for (const [key, name] of Object.entries(PROXY_SWITCHES)) {
      const value = config ? config[key as keyof typeof PROXY_SWITCHES] : this.launch.get(name);
      if (value) this.commandLine.appendSwitch(name, value);
      else this.commandLine.removeSwitch(name);
    }
    this.inUse = config ? usesProxy(config) : this.launch.size > 0;
    this.updateDnsPrefetch();
  }

  /** Whether an extension that may set a proxy is loaded. A page keeps its settings, so they must fit before it connects. */
  expect(possible: boolean): void {
    this.possible = possible;
    this.updateDnsPrefetch();
  }

  /**
   * A page can name hosts to look up early, and Chromium asks the system's DNS for them even when a proxy is in use.
   * shortcut: only renderers started from now on follow this; restart the older ones if their names must stay hidden too.
   */
  private updateDnsPrefetch(): void {
    const others = this.commandLine
      .getSwitchValue(BLINK_SWITCH)
      .split(',')
      .filter((setting) => setting && setting !== NO_DNS_PREFETCH);
    const settings = [...others, ...(this.inUse || this.possible ? [NO_DNS_PREFETCH] : [])].join(',');
    if (settings) this.commandLine.appendSwitch(BLINK_SWITCH, settings);
    else this.commandLine.removeSwitch(BLINK_SWITCH);
  }
}

interface ProxyTarget {
  setProxy(config: ProxyConfigLike): Promise<void>;
  /** Sessions have it, the app object does not. */
  closeAllConnections?(): Promise<void>;
}

interface WebRtcTarget {
  isDestroyed(): boolean;
  setWebRTCIPHandlingPolicy(policy: WebRtcPolicy): void;
}

export function proxyConfig(setting: ProxySetting, launchServer: string | null = null): ProxyConfigLike {
  // No direct:// fallback after the server: when the proxy is down, requests fail instead of leaving without it.
  const server = activeProxyServer(setting) ?? launchServer;
  return server ? { mode: 'fixed_servers', proxyRules: server } : { mode: 'system' };
}

export function usesProxy({ mode }: ProxyConfigLike): boolean {
  return mode === 'fixed_servers' || mode === 'pac_script';
}

// With one server for every scheme and the same exceptions, no connection opened on the old route can be a direct one
// that the new route would not allow.
function changesServerOnly(previous: ProxyConfigLike, next: ProxyConfigLike): boolean {
  const oneServer = ({ mode, proxyRules }: ProxyConfigLike) => mode === 'fixed_servers' && !proxyRules?.includes('=');
  return oneServer(previous) && oneServer(next) && previous.proxyBypassRules === next.proxyBypassRules;
}

// WebRTC may only use the proxy, so a STUN request cannot reveal the real address over plain UDP.
export function webRtcPolicy(setting: ProxySetting): WebRtcPolicy {
  return activeProxyServer(setting) ? 'disable_non_proxied_udp' : 'default';
}

const PROBE_TIMEOUT_MS = 4000;

export function probeProxy(host: string, port: number, timeout = PROBE_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: host.replace(/^\[|\]$/g, ''), port });
    const finish = (reachable: boolean) => {
      socket.destroy();
      resolve(reachable);
    };
    socket.setTimeout(timeout, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

interface ProxyControlOptions {
  contents: () => WebRtcTarget[];
  proxySwitch?: ProxySwitch;
  /** The route an extension held when the browser closed, in use again before the extension runs. */
  extension?: ProxyConfigLike | null;
  probe?: (host: string, port: number) => Promise<boolean>;
  onStatus?: () => void;
}

export class ProxyControl {
  private readonly targets = new Set<ProxyTarget>();
  private setting: ProxySetting;
  private extension: ProxyConfigLike | null;
  private state: ProxyStatus = 'off';
  private checks = 0;

  constructor(
    setting: ProxySetting,
    private readonly options: ProxyControlOptions,
  ) {
    this.setting = setting;
    this.extension = options.extension ?? null;
    // Set without telling anyone: the first answer arrives after start-up has finished wiring things together.
    this.state = activeProxyServer(setting) ? 'checking' : 'off';
    for (const contents of options.contents()) this.addContents(contents);
    this.check();
  }

  /** Remembers a session so later changes reach it. One made while the setting is off is left as it started. */
  addSession(target: ProxyTarget): void {
    if (this.targets.has(target)) return;
    this.targets.add(target);
    if (activeProxyServer(this.setting) || this.extension) void target.setProxy(this.config()).catch(() => {});
  }

  addContents(contents: WebRtcTarget): void {
    if (!contents.isDestroyed()) contents.setWebRTCIPHandlingPolicy(this.webRtcPolicy());
  }

  apply(setting: ProxySetting): void {
    if (JSON.stringify(setting) === JSON.stringify(this.setting)) return;
    void this.reroute(() => (this.setting = setting));
    this.check();
  }

  /** The route an extension asked for, used while the user's own proxy setting is off. */
  applyExtension(config: ProxyConfigLike | null): Promise<void> {
    return this.reroute(() => (this.extension = config));
  }

  userControlled(): boolean {
    return activeProxyServer(this.setting) !== null;
  }

  webRtcPolicy(): WebRtcPolicy {
    if (this.userControlled() || !this.extension) return webRtcPolicy(this.setting);
    return usesProxy(this.extension) ? 'disable_non_proxied_udp' : 'default';
  }

  private async reroute(change: () => void): Promise<void> {
    const previous = this.config();
    const policy = this.webRtcPolicy();
    change();
    const config = this.config();
    let settled: Promise<unknown> | undefined;
    if (JSON.stringify(config) !== JSON.stringify(previous)) {
      // The switch first, so a session created while the others catch up already starts on the new route.
      this.options.proxySwitch?.set(this.userControlled() ? config : this.extension);
      // setProxy() leaves sockets that are already open alone, and Chromium can reuse a pooled one for the next
      // request to the same site, so a tab that was open before the proxy was turned on could keep a direct
      // connection. Closing them once the new route is in place makes every later request choose a route again.
      // Only when the new route goes through a proxy: turning it off has nothing to hide. Closing also stops pages that
      // are still loading, so an extension that only moves to another server keeps them.
      const closeOpen = usesProxy(config) && (this.userControlled() || !changesServerOnly(previous, config));
      settled = Promise.all(
        [...this.targets].map((target) =>
          target
            .setProxy(config)
            .then(() => (closeOpen ? target.closeAllConnections?.() : undefined))
            .catch(() => {}),
        ),
      );
    }
    if (this.webRtcPolicy() !== policy) for (const contents of this.options.contents()) this.addContents(contents);
    await settled;
  }

  status(): ProxyStatus {
    return this.state;
  }

  private config(): ProxyConfigLike {
    if (this.extension && !this.userControlled()) return this.extension;
    return proxyConfig(this.setting, this.options.proxySwitch?.launchServer ?? null);
  }

  check(): void {
    const id = ++this.checks;
    const port = activeProxyServer(this.setting) ? this.setting.port : null;
    if (port === null) {
      this.setStatus('off');
      return;
    }
    this.setStatus('checking');
    void (this.options.probe ?? probeProxy)(this.setting.host, port).then(
      (reachable) => {
        if (id === this.checks) this.setStatus(reachable ? 'reachable' : 'unreachable');
      },
      () => {
        if (id === this.checks) this.setStatus('unreachable');
      },
    );
  }

  private setStatus(next: ProxyStatus): void {
    if (next === this.state) return;
    this.state = next;
    this.options.onStatus?.();
  }
}
