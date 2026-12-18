import { connect } from 'node:net';
import { activeProxyServer, type ProxySetting, type ProxyStatus } from '../../shared/proxy.js';

export type WebRtcPolicy = 'default' | 'disable_non_proxied_udp';

export interface ProxyConfigLike {
  mode: 'system' | 'fixed_servers';
  proxyRules?: string;
}

interface CommandLineLike {
  hasSwitch(name: string): boolean;
  getSwitchValue(name: string): string;
  appendSwitch(name: string, value?: string): void;
  removeSwitch(name: string): void;
}

const PROXY_SWITCH = 'proxy-server';

/**
 * Electron reads --proxy-server whenever it creates a session, and setProxy() only lands a moment later. Keeping the
 * switch current means a session opened later, such as a new space's, starts on the proxy before its first request.
 */
export class ProxySwitch {
  /** A --proxy-server the browser was started with, which stays in charge while the setting is off. */
  readonly launchServer: string | null;

  constructor(private readonly commandLine: CommandLineLike) {
    this.launchServer = commandLine.hasSwitch(PROXY_SWITCH) ? commandLine.getSwitchValue(PROXY_SWITCH) || null : null;
  }

  set(server: string | null): void {
    const value = server ?? this.launchServer;
    if (value) this.commandLine.appendSwitch(PROXY_SWITCH, value);
    else this.commandLine.removeSwitch(PROXY_SWITCH);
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
  probe?: (host: string, port: number) => Promise<boolean>;
  onStatus?: () => void;
}

export class ProxyControl {
  private readonly targets = new Set<ProxyTarget>();
  private setting: ProxySetting;
  private state: ProxyStatus = 'off';
  private checks = 0;

  constructor(
    setting: ProxySetting,
    private readonly options: ProxyControlOptions,
  ) {
    this.setting = setting;
    // Set without telling anyone: the first answer arrives after start-up has finished wiring things together.
    this.state = activeProxyServer(setting) ? 'checking' : 'off';
    for (const contents of options.contents()) this.addContents(contents);
    this.check();
  }

  /** Remembers a session so later changes reach it. One made while the setting is off is left as it started. */
  addSession(target: ProxyTarget): void {
    if (this.targets.has(target)) return;
    this.targets.add(target);
    if (activeProxyServer(this.setting)) void target.setProxy(this.config()).catch(() => {});
  }

  addContents(contents: WebRtcTarget): void {
    if (!contents.isDestroyed()) contents.setWebRTCIPHandlingPolicy(webRtcPolicy(this.setting));
  }

  apply(setting: ProxySetting): void {
    if (JSON.stringify(setting) === JSON.stringify(this.setting)) return;
    const route = JSON.stringify(this.config());
    const policy = webRtcPolicy(this.setting);
    this.setting = setting;
    const config = this.config();
    if (JSON.stringify(config) !== route) {
      // The switch first, so a session created while the others catch up already starts on the new route.
      this.options.proxySwitch?.set(activeProxyServer(setting));
      // setProxy() leaves sockets that are already open alone, and Chromium can reuse a pooled one for the next
      // request to the same site, so a tab that was open before the proxy was turned on could keep a direct
      // connection. Closing them once the new route is in place makes every later request choose a route again.
      // Only when the new route goes through a proxy: turning it off has nothing to hide.
      const closeOpen = config.mode === 'fixed_servers';
      for (const target of this.targets)
        void target
          .setProxy(config)
          .then(() => (closeOpen ? target.closeAllConnections?.() : undefined))
          .catch(() => {});
    }
    if (webRtcPolicy(setting) !== policy) for (const contents of this.options.contents()) this.addContents(contents);
    this.check();
  }

  status(): ProxyStatus {
    return this.state;
  }

  private config(): ProxyConfigLike {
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
