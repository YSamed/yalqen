import { BlockList, isIP } from 'node:net';
import type { DarkFetchResult } from '../../shared/boosts.js';
import { isDevelopmentHost } from '../../shared/hosts.js';

const MAX_FILE = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;

// 198.18.0.0/15 is missing on purpose: some VPN apps answer every name with an address from it.
const localAddresses = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const)
  localAddresses.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 127],
  ['fc00::', 7],
  ['fe80::', 10],
] as const)
  localAddresses.addSubnet(network, prefix, 'ipv6');

export interface DarkResponse {
  status: number;
  type: string;
  length: number;
  body: AsyncIterable<Uint8Array>;
  cancel(): void;
}

export interface DarkFetchHost {
  /** Loads one address and hands a redirect back instead of following it. */
  load(url: string): Promise<DarkResponse | { redirect: string }>;
  /** The addresses a name stands for, or null when a proxy looks it up. */
  resolve(url: string, hostname: string): Promise<string[] | null>;
}

function isLocalAddress(address: string): boolean {
  const family = isIP(address);
  return family !== 0 && localAddresses.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

async function isPublic(host: DarkFetchHost, url: string): Promise<boolean> {
  const hostname = new URL(url).hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isDevelopmentHost(hostname)) return false;
  if (isIP(hostname)) return !isLocalAddress(hostname);
  return !(await host.resolve(url, hostname))?.some(isLocalAddress);
}

async function readBody(body: AsyncIterable<Uint8Array>): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > MAX_FILE) return null;
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

// The page can read what the dark theme makes of an answer, so a site must not reach the local network through it.
export async function fetchDarkResource(host: DarkFetchHost, url: unknown): Promise<DarkFetchResult | null> {
  if (typeof url !== 'string') return null;
  try {
    let target = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!/^https?:\/\//i.test(target) || !(await isPublic(host, target))) return null;
      const response = await host.load(target);
      if ('redirect' in response) {
        target = response.redirect;
        continue;
      }
      const { status, type, length } = response;
      const wanted = /^(text\/css|image\/)/i.test(type) && length <= MAX_FILE;
      const body = wanted ? await readBody(response.body) : null;
      if (!body) response.cancel();
      return body && { status, type, body };
    }
  } catch {
    // The engine keeps the page's own colors when a file does not load.
  }
  return null;
}
