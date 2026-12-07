import type { Locale } from '../../shared/i18n.js';

export function acceptLanguages(language: Locale): string {
  if (language === 'en') return 'en-US,en,tr-TR,tr';
  if (language === 'zh') return 'zh-CN,zh,en-US,en';
  return 'tr-TR,tr,en-US,en';
}

export function chromeUserAgent(userAgent: string): string {
  return userAgent.replace(/ Electron\/\S+/, '').replace(/(\(KHTML, like Gecko\)) (?!Chrome\/)\S+/, '$1');
}

const FIREFOX_PLATFORMS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'Macintosh; Intel Mac OS X 10.15',
  win32: 'Windows NT 10.0; Win64; x64',
};

// Firefox ships every two weeks since 155; earlier dates never occur at runtime, so they clamp to 155.
const FIREFOX_155_RELEASE = Date.UTC(2026, 8, 1);
const FIREFOX_RELEASE_INTERVAL_MS = 14 * 24 * 60 * 60 * 1000;

export function firefoxVersion(now: number): number {
  return 155 + Math.max(0, Math.floor((now - FIREFOX_155_RELEASE) / FIREFOX_RELEASE_INTERVAL_MS));
}

export function signInUserAgent(url: string, platform: NodeJS.Platform, now = Date.now()): string | null {
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return null;
  }
  if (hostname !== 'accounts.google.com') return null;
  const system = FIREFOX_PLATFORMS[platform] ?? 'X11; Linux x86_64';
  const version = firefoxVersion(now);
  return `Mozilla/5.0 (${system}; rv:${version}.0) Gecko/20100101 Firefox/${version}.0`;
}

export function spellCheckerLanguages(language: Locale): string[] {
  if (language === 'en') return ['en-US', 'tr'];
  if (language === 'zh') return ['en-US'];
  return ['tr', 'en-US'];
}
