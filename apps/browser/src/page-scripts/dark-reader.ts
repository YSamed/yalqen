import { disable, enable, setFetchMethod } from 'darkreader';
import {
  DARK_BACKGROUND,
  DARK_EARLY_STYLE_ID,
  DARK_FETCH_KEY,
  DARK_TEXT,
  DARK_TONE_KEY,
  type DarkFetchResult,
} from '../shared/boosts.js';

type DarkFetch = (url: string) => Promise<DarkFetchResult | null>;
const bridge = (globalThis as unknown as Record<string, DarkFetch | undefined>)[DARK_FETCH_KEY];
const rememberTone = (globalThis as unknown as Record<string, ((tone: string) => void) | undefined>)[DARK_TONE_KEY];

setFetchMethod(async (url) => {
  const result = bridge ? await bridge(url) : null;
  if (!result) throw new Error(`Dark mode could not load ${url}`);
  return new Response(result.body as BodyInit, { status: result.status, headers: { 'content-type': result.type } });
});

const COVER_LIMIT_MS = 2500;
const CHECK_MS = 50;
const STABLE_CHECKS = 3;
let wanted = false;
let waiting: MutationObserver | null = null;

const FADE_MS = 200;

// The cover paints every element one flat tone, so ease into the engine's own shades instead of snapping to them.
function uncover(): void {
  const cover = document.getElementById(DARK_EARLY_STYLE_ID);
  if (!cover) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    cover.remove();
    return rememberPageTone();
  }
  const fade = document.createElement('style');
  fade.textContent = `*,*::before,*::after{transition:background-color ${FADE_MS}ms ease,color ${FADE_MS}ms ease,border-color ${FADE_MS}ms ease!important}`;
  document.documentElement.append(fade);
  cover.remove();
  setTimeout(() => {
    fade.remove();
    rememberPageTone();
  }, FADE_MS + 100);
}

function rememberPageTone(): void {
  const tone = pageTone();
  if (tone) rememberTone?.(tone);
}

// The first opaque background behind the middle of the page is the tone a visitor sees most.
function pageTone(): string | null {
  for (
    let element = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    element;
    element = element.parentElement
  ) {
    const match = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(getComputedStyle(element).backgroundColor);
    if (match && (match[4] === undefined || Number(match[4]) === 1))
      return `#${match
        .slice(1, 4)
        .map((part) => Number(part).toString(16).padStart(2, '0'))
        .join('')}`;
  }
  return null;
}

// The engine fetches cross-origin sheets again before it can darken them, so a loaded sheet shows its light rules until its dark copy lands.
function sheetsDarkened(): boolean {
  if (document.readyState !== 'complete') return false;
  // The engine empties its fallback only once every sheet it was waiting for has its dark copy.
  if (document.querySelector('.darkreader--fallback')?.textContent) return false;
  return [...document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel~="stylesheet" i], style')].every(
    (element) =>
      element.classList.contains('darkreader') ||
      element.nextElementSibling?.classList.contains('darkreader--sync') ||
      !element.sheet ||
      /print/i.test(element.media),
  );
}

// The engine adds its dark rules a chunk per frame, so a sheet's dark copy exists before it is full.
function darkRuleCount(): number {
  let count = 0;
  for (const style of document.querySelectorAll<HTMLStyleElement>('style.darkreader')) {
    try {
      count += style.sheet?.cssRules.length ?? 0;
    } catch {
      // A sheet that cannot be read yet adds nothing.
    }
  }
  return count;
}

function uncoverWhenDark(started = performance.now(), lastCount = -1, stable = 0): void {
  if (!document.getElementById(DARK_EARLY_STYLE_ID)) return;
  const count = darkRuleCount();
  const steady = sheetsDarkened() && count === lastCount ? stable + 1 : 0;
  if (steady >= STABLE_CHECKS || performance.now() - started > COVER_LIMIT_MS) return uncover();
  setTimeout(() => uncoverWhenDark(started, count, steady), CHECK_MS);
}

function sync(): void {
  try {
    if (wanted) enable({ darkSchemeBackgroundColor: DARK_BACKGROUND, darkSchemeTextColor: DARK_TEXT });
    else disable();
  } catch (error) {
    uncover();
    throw error;
  }
  if (wanted) uncoverWhenDark();
  else uncover();
}

export function apply(on: boolean): void {
  wanted = on;
  if (document.documentElement) return sync();
  // Started at document start, wait for <html>; the engine covers a missing <head> with its own fallback.
  waiting ??= new MutationObserver(() => {
    if (!document.documentElement) return;
    waiting?.disconnect();
    waiting = null;
    sync();
  });
  waiting.observe(document, { childList: true, subtree: true });
}
