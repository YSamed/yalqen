import { disable, enable, setFetchMethod } from 'darkreader';
import { DARK_FETCH_KEY, type DarkFetchResult } from '../shared/boosts.js';

type DarkFetch = (url: string) => Promise<DarkFetchResult | null>;
const bridge = (globalThis as unknown as Record<string, DarkFetch | undefined>)[DARK_FETCH_KEY];

setFetchMethod(async (url) => {
  const result = bridge ? await bridge(url) : null;
  if (!result) throw new Error(`Dark mode could not load ${url}`);
  return new Response(result.body as BodyInit, { status: result.status, headers: { 'content-type': result.type } });
});

let wanted = false;
let waiting: MutationObserver | null = null;

function sync(): void {
  if (wanted) enable({ darkSchemeBackgroundColor: '#1e1f21', darkSchemeTextColor: '#e8e6e3' });
  else disable();
}

export function apply(on: boolean): void {
  wanted = on;
  if (document.head) return sync();
  // The engine needs <head>; when started at document start, wait for the parser to create it.
  waiting ??= new MutationObserver(() => {
    if (!document.head) return;
    waiting?.disconnect();
    waiting = null;
    sync();
  });
  waiting.observe(document, { childList: true, subtree: true });
}
