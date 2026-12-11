import type { AddressSuggestion } from './command-bar-types.js';

export interface InlineCompletion {
  text: string;
  url: string;
}

const INLINE_KINDS = new Set<AddressSuggestion['kind']>(['history', 'bookmark', 'tab']);

// Like Chrome, a typed host prefix completes to the host and a typed path completes to the whole address.
export function inlineCompletion(
  typed: string,
  suggestions: readonly Pick<AddressSuggestion, 'kind' | 'url'>[],
): InlineCompletion | null {
  if (!typed || /\s/.test(typed)) return null;
  const prefix = /^(https?:\/\/)?(www\.)?/i.exec(typed)?.[0] ?? '';
  const rest = typed.slice(prefix.length).toLowerCase();
  if (!rest) return null;
  for (const suggestion of suggestions) {
    if (!INLINE_KINDS.has(suggestion.kind)) continue;
    let url: URL;
    try {
      url = new URL(suggestion.url);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    const host = url.host.replace(/^www\./, '');
    const tail = url.pathname === '/' && !url.search && !url.hash ? '' : url.pathname + url.search + url.hash;
    const hostOnly = rest.length <= host.length;
    const target = hostOnly ? host : host + tail;
    if (!target.toLowerCase().startsWith(rest)) continue;
    if (target.length === rest.length) return null;
    return {
      text: typed + target.slice(rest.length),
      url: hostOnly ? `${url.protocol}//${url.host}/` : suggestion.url,
    };
  }
  return null;
}
