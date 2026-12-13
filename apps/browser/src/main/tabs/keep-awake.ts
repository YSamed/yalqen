import { getDomain } from 'tldts';
import { protectionOrigin } from '../privacy/site-protections.js';

const sites = new Map<string, string>();

// Checked for every tab on each memory pass and freeze, so the domain lookup is cached.
function siteOf(origin: string): string {
  const cached = sites.get(origin);
  if (cached !== undefined) return cached;
  const { hostname } = new URL(origin);
  const site = getDomain(hostname, { allowPrivateDomains: true }) ?? hostname;
  if (sites.size >= 1024) sites.delete(sites.keys().next().value!);
  sites.set(origin, site);
  return site;
}

// A site kept awake covers its whole site, so mail.example.com and example.com share the choice.
export function keepsAwake(list: readonly string[], url: string): boolean {
  if (list.length === 0) return false;
  const origin = protectionOrigin(url);
  if (!origin) return false;
  if (list.includes(origin)) return true;
  const site = siteOf(origin);
  return list.some((entry) => siteOf(entry) === site);
}

export function keepAwakePatch(list: readonly string[], url: string, awake: boolean): string[] | null {
  const origin = protectionOrigin(url);
  if (!origin) return null;
  const site = siteOf(origin);
  const others = list.filter((entry) => siteOf(entry) !== site);
  return awake ? [...others, origin] : others;
}
