import type { Locale } from '../../shared/i18n.js';

export function acceptLanguages(language: Locale): string {
  if (language === 'en') return 'en-US,en,tr-TR,tr';
  if (language === 'zh') return 'zh-CN,zh,en-US,en';
  if (language === 'pt') return 'pt-BR,pt,en-US,en';
  return 'tr-TR,tr,en-US,en';
}

export function chromeUserAgent(userAgent: string): string {
  return userAgent.replace(/ Electron\/\S+/, '').replace(/(\(KHTML, like Gecko\)) (?!Chrome\/)\S+/, '$1');
}

export function spellCheckerLanguages(language: Locale): string[] {
  if (language === 'en') return ['en-US', 'tr'];
  if (language === 'zh') return ['en-US'];
  if (language === 'pt') return ['pt-BR', 'en-US'];
  return ['tr', 'en-US'];
}
