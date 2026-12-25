import { Readability, isProbablyReaderable } from '@mozilla/readability';
import DOMPurify from 'dompurify';
import { pickVoice, ReadAloud, speechPieces, type SpeechEngine, type SpeechPiece } from '../shared/read-aloud.js';
import {
  MAX_READER_SIZE,
  MIN_READER_SIZE,
  READER_COLORS,
  READER_PALETTE,
  READER_SIZE_STEP,
  type ReaderColor,
  type ReaderReport,
  type ReaderSetup,
  type ReaderStyle,
} from '../shared/reader.js';

interface Article {
  title: string;
  byline: string;
  fragment: DocumentFragment;
  dir: string;
  lang: string;
}
let pending: { token: string; article: Article | null } | null = null;
let dialog: HTMLDialogElement | null = null;
let host: HTMLDivElement | null = null;
let previousFocus: Element | null = null;
let life: AbortController | null = null;
let voice: ReadAloud | null = null;
let report: ReaderReport | null = null;
let unsent = false;
let openToken = '';
let waiting: ((report: ReaderReport | null) => void) | null = null;

export function prepare(token: string, once: boolean): boolean {
  pending = null;
  if (once && openToken) return false;
  // The voices load on the first request, so ask before the bar needs them.
  speechSynthesis.getVoices();
  if (dialog?.isConnected && dialog.open) {
    pending = { token, article: null };
    return true;
  }
  if (
    !['http:', 'https:'].includes(location.protocol) ||
    document.getElementsByTagName('*').length > 50_000 ||
    !isProbablyReaderable(document)
  )
    return false;
  const clone = document.cloneNode(true) as Document;
  clone
    .querySelectorAll('form,input,textarea,select,iframe,object,embed,script,style,noscript')
    .forEach((node) => node.remove());
  const article = new Readability<Node>(clone, {
    maxElemsToParse: 50_000,
    charThreshold: 500,
    disableJSONLD: true,
    serializer: (node) => node,
  }).parse();
  if (!article?.content || (article.length ?? 0) > 4 * 1024 * 1024 || (article.length ?? 0) < 500) return false;
  const clean = DOMPurify.sanitize(article.content, {
    IN_PLACE: true,
    RETURN_DOM: true,
    ALLOWED_TAGS: [
      'p',
      'div',
      'span',
      'br',
      'hr',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'ul',
      'ol',
      'li',
      'blockquote',
      'pre',
      'code',
      'em',
      'strong',
      'b',
      'i',
      's',
      'sub',
      'sup',
      'table',
      'thead',
      'tbody',
      'tfoot',
      'tr',
      'th',
      'td',
      'a',
      'figure',
      'figcaption',
      'img',
    ],
    ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'dir', 'lang', 'colspan', 'rowspan'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
  const fragment = document.createDocumentFragment();
  fragment.append(clean);
  for (const element of fragment.querySelectorAll('a,img')) {
    const attribute = element.localName === 'a' ? 'href' : 'src';
    const raw = element.getAttribute(attribute);
    if (!raw) continue;
    try {
      const url = new URL(raw, location.href);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        element.removeAttribute(attribute);
      else element.setAttribute(attribute, url.href);
    } catch {
      element.removeAttribute(attribute);
    }
  }
  pending = {
    token,
    article: {
      title: (article.title || document.title).slice(0, 1024),
      byline: (article.byline ?? '').slice(0, 512),
      fragment,
      dir: article.dir === 'rtl' ? 'rtl' : 'ltr',
      lang: article.lang || document.documentElement.lang,
    },
  };
  return true;
}

/** Resolves with the next change, or with null once the reader is closed. */
export function nextReport(token: string): Promise<ReaderReport | null> | ReaderReport | null {
  if (token !== openToken) return null;
  waiting?.(null);
  waiting = null;
  if (unsent) {
    unsent = false;
    return report;
  }
  return dialog ? new Promise((resolve) => (waiting = resolve)) : null;
}

function send(next: ReaderReport): void {
  report = next;
  unsent = !waiting;
  waiting?.(next);
  waiting = null;
}

function close(): void {
  voice?.stop();
  life?.abort();
  life = null;
  voice = null;
  dialog?.close();
  host?.remove();
  host = null;
  dialog = null;
  waiting?.(null);
  waiting = null;
  if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
  previousFocus = null;
}

const colors = ({ page, text, muted, link, mark }: Record<keyof typeof READER_PALETTE.light, string>) =>
  `--page:${page};--text:${text};--muted:${muted};--link:${link};--mark:${mark};`;
const { light, dark, sepia } = READER_PALETTE;
const system = Object.fromEntries(
  Object.entries(light).map(([name, value]) => [name, `light-dark(${value},${dark[name as keyof typeof dark]})`]),
) as Record<keyof typeof light, string>;

const STYLES = `
dialog{color-scheme:light dark;${colors(system)}box-sizing:border-box;border:0;margin:0;padding:0;width:100vw;max-width:none;height:100vh;max-height:none;background:var(--page);color:var(--text);font:20px/1.65 Georgia,serif;overflow:auto}
dialog::backdrop{background:var(--page)}
dialog[data-color=light]{color-scheme:light}
dialog[data-color=dark]{color-scheme:dark}
dialog[data-color=sepia]{color-scheme:light;${colors(sepia)}}
.controls{position:sticky;top:0;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 20px;background:var(--page);border-bottom:1px solid #8885;font:14px system-ui;z-index:1}
.controls>span{flex:1}
button{font:inherit;color:inherit;background:transparent;border:1px solid #8888;border-radius:6px;padding:6px 12px;cursor:pointer}
button[aria-pressed=true]{background:var(--text);color:var(--page);border-color:var(--text)}
button:disabled{opacity:.5;cursor:default}
button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--link);outline-offset:3px}
.colors{display:flex;gap:10px;padding:0 6px}
input{appearance:none;box-sizing:border-box;width:26px;height:26px;margin:0;border:1px solid var(--muted);border-radius:50%;cursor:pointer}
input:checked{box-shadow:0 0 0 2px var(--page),0 0 0 4px var(--text)}
input:focus-visible{outline-offset:6px}
input[value=system]{background:linear-gradient(135deg,${light.page} 50%,${dark.page} 50%)}
input[value=light]{background:${light.page}}
input[value=sepia]{background:${sepia.page}}
input[value=dark]{background:${dark.page}}
.controls p{flex-basis:100%;margin:0;color:var(--muted)}
main{box-sizing:border-box;max-width:760px;padding:32px 24px 80px;margin:auto;overflow-wrap:break-word}
h1{font-size:1.8em;line-height:1.2}
.byline{font:15px system-ui;color:var(--muted)}
.easy{max-width:min(30em,760px);font-family:Verdana,"DejaVu Sans","Noto Sans",sans-serif;line-height:1.9;letter-spacing:.06em;word-spacing:.16em}
.easy .byline{font:inherit}
.easy h1{font-size:1.5em}
.easy :is(h1,h2,h3,h4,h5,h6){line-height:1.5}
.easy p,.easy li{margin-block:1.5em}
.easy[dir=rtl]{letter-spacing:normal}
[aria-current]{background:var(--mark);border-radius:2px;box-shadow:0 0 0 6px var(--mark);outline:2px solid var(--link);outline-offset:6px}
img{max-width:100%;height:auto}
pre,table{max-width:100%;overflow:auto}
pre{white-space:pre-wrap}
blockquote{border-left:3px solid #8886;margin-left:0;padding-left:20px}
a{color:var(--link)}
[hidden]{display:none}
@media(max-width:600px){.controls{padding:8px 12px}.controls>span{display:none}}
@media(max-height:480px){.controls{position:static}}
@media(forced-colors:active){input,button[aria-pressed=true]{forced-color-adjust:none}}
`;

const BLOCKS = 'p,div,h1,h2,h3,h4,h5,h6,li,blockquote,pre,td,th,figcaption,main';

/** The article in reading order: each run of text with the block it stands in. */
function textBlocks(main: HTMLElement): { element: Element; text: string }[] {
  const blocks: { element: Element; text: string }[] = [];
  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node instanceof Text ? node.data : node.nodeName === 'BR' ? ' ' : '';
    const element = text && node.parentElement?.closest(BLOCKS);
    if (!element) continue;
    const last = blocks.at(-1);
    if (last?.element === element) last.text += text;
    else if (text.trim()) blocks.push({ element, text });
  }
  return blocks;
}

function systemVoice(languages: string[]): SpeechEngine & { ready(): boolean } {
  // Chromium drops the events of an utterance that nothing refers to.
  let utterance: SpeechSynthesisUtterance | null = null;
  const pick = () => pickVoice(speechSynthesis.getVoices(), languages);
  return {
    ready: () => pick() !== null,
    speak(text, on) {
      const chosen = pick();
      if (!chosen) return on.failed();
      utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = chosen;
      utterance.lang = chosen.lang;
      utterance.onboundary = (event) => on.word(event.charIndex);
      utterance.onend = () => on.end();
      utterance.onerror = () => on.failed();
      speechSynthesis.speak(utterance);
    },
    cancel: () => speechSynthesis.cancel(),
  };
}

export function apply(token: string, { labels, style, language }: ReaderSetup): boolean {
  if (!pending || pending.token !== token) return false;
  const article = pending.article;
  pending = null;
  close();
  if (!article) return true;
  previousFocus = document.activeElement;
  unsent = false;
  host = document.createElement('div');
  host.dataset.yalqenReader = '';
  host.style.cssText =
    'all:initial !important;position:fixed !important;inset:0 !important;z-index:2147483647 !important;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLES);
  shadow.adoptedStyleSheets = [sheet];
  const main = articleElement(article);
  dialog = document.createElement('dialog');
  dialog.ariaLabel = labels.title;
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  const { controls, exit } = controlBar(dialog, main, article, { labels, style, language });
  dialog.append(controls, main);
  shadow.append(dialog);
  document.documentElement.append(host);
  dialog.showModal();
  exit.focus();
  openToken = token;
  return true;
}

function articleElement(article: Article): HTMLElement {
  const main = document.createElement('main');
  main.dir = article.dir;
  main.lang = article.lang;
  const title = document.createElement('h1');
  title.textContent = article.title;
  main.append(title);
  if (article.byline) {
    const byline = document.createElement('p');
    byline.className = 'byline';
    byline.textContent = article.byline;
    main.append(byline);
  }
  main.append(article.fragment);
  return main;
}

function controlBar(page: HTMLDialogElement, main: HTMLElement, article: Article, setup: ReaderSetup) {
  const { labels } = setup;
  let style: ReaderStyle = setup.style;
  life = new AbortController();
  const { signal } = life;
  const controls = document.createElement('div');
  controls.className = 'controls';
  const label = document.createElement('span');
  label.textContent = labels.title;
  controls.append(label);
  const action = (text: string, run: () => void) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', (event) => {
      if (event.isTrusted) run();
    });
    controls.append(button);
    return button;
  };

  const blocks = textBlocks(main);
  const pieces = speechPieces(
    blocks.map(({ text }) => text),
    article.lang || setup.language,
  );
  const speech = systemVoice([article.lang, setup.language]);
  const place = ({ block, start, end }: SpeechPiece) => {
    const { top, height } = blocks[block].element.getBoundingClientRect();
    return { top: top + height * start, bottom: top + height * end };
  };
  const barBottom = () => Math.max(0, controls.getBoundingClientRect().bottom);
  const inView = (piece: SpeechPiece) => {
    const { top, bottom } = place(piece);
    return bottom > barBottom() && top < page.clientHeight;
  };
  const reveal = (piece: SpeechPiece) => {
    const { top, bottom } = place(piece),
      bar = barBottom();
    if (top >= bar && bottom <= page.clientHeight) return;
    const still = document.hidden || matchMedia('(prefers-reduced-motion:reduce)').matches;
    page.scrollBy({ top: top - bar - 40, behavior: still ? 'instant' : 'smooth' });
  };

  const change = (patch: Partial<ReaderStyle>) => {
    const reading = voice?.current;
    const followed = reading && inView(reading);
    style = { ...style, ...patch };
    show();
    if (followed) reveal(reading);
    tell();
  };
  const smaller = action('A\u2212', () => change({ size: style.size - READER_SIZE_STEP }));
  const larger = action('A+', () => change({ size: style.size + READER_SIZE_STEP }));
  smaller.ariaLabel = smaller.title = labels.smaller;
  larger.ariaLabel = larger.title = labels.larger;
  const easy = action(labels.easy, () => change({ easy: !style.easy }));
  const palette = document.createElement('div');
  palette.className = 'colors';
  palette.role = 'radiogroup';
  palette.ariaLabel = labels.color;
  const names: Record<ReaderColor, string> = {
    system: labels.colorSystem,
    light: labels.colorLight,
    sepia: labels.colorSepia,
    dark: labels.colorDark,
  };
  for (const color of READER_COLORS) {
    const option = document.createElement('input');
    option.type = 'radio';
    option.name = 'color';
    option.value = color;
    option.checked = style.color === color;
    option.ariaLabel = option.title = names[color];
    option.addEventListener('change', (event) => {
      if (event.isTrusted) change({ color });
    });
    palette.append(option);
  }
  controls.append(palette);

  const listen = action(labels.listen, () => {
    if (!speech.ready()) return showVoice(true);
    if (voice?.state === 'speaking') voice.pause();
    else if (voice?.state === 'paused') voice.resume();
    else
      voice?.start(
        Math.max(
          0,
          pieces.findIndex((piece) => place(piece).bottom > barBottom()),
        ),
      );
  });
  const stop = action(labels.stop, () => voice?.stop());
  const always = action(labels.always, () => change({ always: !style.always }));
  const exit = action(labels.close, close);
  const noVoice = document.createElement('p');
  noVoice.id = 'no-voice';
  noVoice.textContent = labels.noVoice;
  controls.append(noVoice);

  const show = () => {
    main.style.fontSize = `${style.size}px`;
    main.classList.toggle('easy', style.easy);
    page.dataset.color = style.color;
    smaller.disabled = style.size === MIN_READER_SIZE;
    larger.disabled = style.size === MAX_READER_SIZE;
    easy.ariaPressed = String(style.easy);
    always.ariaPressed = String(style.always);
  };
  const tell = () => send({ style, speaking: voice?.state === 'speaking' });
  const showVoice = (known: boolean) => {
    const missing = known && !speech.ready();
    listen.disabled = missing;
    noVoice.hidden = !missing;
    if (missing) listen.setAttribute('aria-describedby', noVoice.id);
    else listen.removeAttribute('aria-describedby');
  };

  let last: SpeechPiece | null = null;
  voice = new ReadAloud(pieces, speech, () => {
    const reading = voice?.current ?? null;
    listen.textContent =
      voice?.state === 'speaking' ? labels.pause : voice?.state === 'paused' ? labels.resume : labels.listen;
    // Someone who scrolled away from the voice is reading elsewhere, so the page stays where they put it.
    const follow = !last || inView(last);
    if (stop.matches(':focus') && !reading) listen.focus();
    stop.hidden = !reading;
    if (last?.block !== reading?.block) {
      if (last) blocks[last.block].element.removeAttribute('aria-current');
      if (reading) blocks[reading.block].element.setAttribute('aria-current', 'true');
    }
    if (reading && reading !== last && follow) reveal(reading);
    last = reading;
    tell();
    if (reading && !page.isConnected) close();
  });
  stop.hidden = true;
  show();
  showVoice(speechSynthesis.getVoices().length > 0);
  speechSynthesis.addEventListener('voiceschanged', () => showVoice(true), { signal });
  const patience = setTimeout(() => showVoice(true), 2000);
  signal.addEventListener('abort', () => clearTimeout(patience));
  // Speech would go on after the page is gone.
  window.addEventListener('pagehide', close, { signal });
  return { controls, exit };
}
