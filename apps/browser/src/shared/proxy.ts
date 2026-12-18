// SOCKS4 is left out on purpose: it looks site names up on this computer, while these three let the proxy do it.
export type ProxyScheme = 'socks5' | 'http' | 'https';

export interface ProxySetting {
  enabled: boolean;
  scheme: ProxyScheme;
  host: string;
  port: number | null;
}

export type ProxyStatus = 'off' | 'checking' | 'reachable' | 'unreachable';

export const PROXY_SCHEMES: readonly ProxyScheme[] = ['socks5', 'http', 'https'];

export const DEFAULT_PROXY: ProxySetting = { enabled: false, scheme: 'socks5', host: '', port: null };

const HOST_LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;

/** The host as the proxy rule needs it: lowercase, punycode, IPv6 in brackets; null when it is not a host. */
export function proxyHost(value: string): string | null {
  const input = value.trim();
  if (!input || input.length > 255 || /[\s/?#@\\%]/.test(input)) return null;
  const bracketed = input.includes(':') && !input.startsWith('[') ? `[${input}]` : input;
  let hostname: string;
  try {
    hostname = new URL(`http://${bracketed}`).hostname;
  } catch {
    return null;
  }
  if (hostname.startsWith('[')) return hostname;
  const name = hostname.replace(/\.$/, '');
  return name.split('.').every((label) => HOST_LABEL.test(label)) ? name : null;
}

export function proxyPort(value: unknown): number | null {
  const port = typeof value === 'string' && /^\d{1,5}$/.test(value.trim()) ? Number(value.trim()) : value;
  return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

/** The proxy rule, such as `socks5://127.0.0.1:1080`, or null while the host or port is missing. */
export function proxyServer(setting: Pick<ProxySetting, 'scheme' | 'host' | 'port'>): string | null {
  const host = proxyHost(setting.host);
  const port = proxyPort(setting.port);
  return host && port ? `${setting.scheme}://${host}:${port}` : null;
}

export function activeProxyServer(setting: ProxySetting): string | null {
  return setting.enabled ? proxyServer(setting) : null;
}

export function sanitizeProxy(value: unknown, fallback: ProxySetting = DEFAULT_PROXY): ProxySetting {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fallback;
  const { enabled, scheme, host, port } = value as Record<string, unknown>;
  const next: ProxySetting = {
    enabled: false,
    scheme: PROXY_SCHEMES.includes(scheme as ProxyScheme) ? (scheme as ProxyScheme) : fallback.scheme,
    host: typeof host === 'string' ? (host.trim() ? (proxyHost(host) ?? fallback.host) : '') : fallback.host,
    port: port === null || port === '' ? null : (proxyPort(port) ?? fallback.port),
  };
  // It can only be on with a full address, so "on" never quietly means the normal connection.
  next.enabled = (typeof enabled === 'boolean' ? enabled : fallback.enabled) && proxyServer(next) !== null;
  return next;
}
