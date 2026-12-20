import type { PageLanguage } from '../../shared/types.js';

const TRANSLATE_WORLD_ID = 1002;

export const TRANSLATE_ORIGIN = 'https://translate.googleapis.com';
// translate_a/single answers HTTP 429 to Chromium's network stack after a few requests; translate_a/t does not.
const ENDPOINT = `${TRANSLATE_ORIGIN}/translate_a/t`;
// Each request costs about the same round trip whatever its size, so a chunk is filled up to the
// character limit instead of stopping at a handful of short texts.
const MAX_CHUNK_CHARS = 4000;
const MAX_CHUNK_ITEMS = 128;
const MAX_PAGE_CHARS = 80_000;
// Text beyond the first MAX_PAGE_CHARS is still looked at, so that a page scrolled far down gets
// what is on screen translated rather than only its top.
const MAX_SCAN_CHARS = MAX_PAGE_CHARS * 4;
const CACHE_LIMIT = 10_000;
const CONCURRENCY = 4;
const SEPARATOR = '\n';

interface FetchResponse {
  ok: boolean;
  json(): Promise<unknown>;
}

export type FetchLike = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<FetchResponse>;

interface ScriptTarget {
  isDestroyed(): boolean;
  executeJavaScriptInIsolatedWorld(worldId: number, scripts: { code: string }[]): Promise<unknown>;
}

interface Collected {
  token: string;
  texts: string[];
}

const DETECT_LANGUAGE_SCRIPT = `(() => (document.documentElement.lang || '').trim().toLowerCase().split(/[-_]/)[0] || null)()`;

const COLLECT_SCRIPT = `(() => {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'SELECT', 'SVG', 'MATH', 'IFRAME']);
  const OPT_OUT = '[translate="no"], .notranslate, [contenteditable=""], [contenteditable="true"]';
  const root = document.body ?? document.documentElement;
  const found = [];
  if (!root.closest(OPT_OUT)) {
    // Opted-out elements are rejected with their whole subtree, so no text node has to look up its
    // ancestors one by one.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          return node !== root && node.matches(OPT_OUT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
        const parent = node.parentElement;
        if (!parent || SKIP.has(parent.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT;
        return /\\p{L}/u.test(node.nodeValue ?? '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const width = window.innerWidth;
    const height = window.innerHeight;
    const shown = new Map();
    const onScreen = (element) => {
      let value = shown.get(element);
      if (value === undefined) {
        const rect = element.getBoundingClientRect();
        value =
          (rect.width > 0 || rect.height > 0) && rect.bottom > 0 && rect.right > 0 && rect.top < height && rect.left < width;
        shown.set(element, value);
      }
      return value;
    };
    let scanned = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue.replace(/\\s+/g, ' ').trim();
      scanned += text.length;
      if (scanned > ${MAX_SCAN_CHARS}) break;
      found.push({ node, text, visible: onScreen(node.parentElement) });
    }
  }
  // What is on screen goes first, then what follows it, then what is above it, so the part of the
  // page being read is translated first.
  const first = found.findIndex((entry) => entry.visible);
  const ordered =
    first < 0
      ? found
      : [
          ...found.filter((entry) => entry.visible),
          ...found.filter((entry, index) => !entry.visible && index > first),
          ...found.filter((entry, index) => !entry.visible && index < first),
        ];
  const nodes = [];
  const texts = [];
  let total = 0;
  for (const entry of ordered) {
    total += entry.text.length;
    if (total > ${MAX_PAGE_CHARS}) break;
    nodes.push(entry.node);
    texts.push(entry.text);
  }
  const token = Math.random().toString(36).slice(2);
  window.__yalqenTranslation = { token, nodes, originals: nodes.map((node) => node.nodeValue) };
  return { token, texts };
})()`;

const COLLECT_SELECTION_SCRIPT = `(() => {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT']);
  const selection = window.getSelection();
  const nodes = [];
  let total = 0;
  for (let index = 0; index < (selection?.rangeCount ?? 0); index++) {
    const range = selection.getRangeAt(index);
    const { startContainer, startOffset, endContainer, endOffset } = range;
    const root = range.commonAncestorContainer;
    const candidates = [];
    if (root.nodeType === Node.TEXT_NODE) {
      candidates.push(root);
    } else {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => (range.intersectsNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
      });
      for (let node = walker.nextNode(); node; node = walker.nextNode()) candidates.push(node);
    }
    for (let node of candidates) {
      const parent = node.parentElement;
      if (!parent || SKIP.has(parent.tagName.toUpperCase()) || parent.isContentEditable) continue;
      if ((node === endContainer && endOffset === 0) || (node === startContainer && startOffset === node.length)) {
        continue;
      }
      if (node === endContainer && endOffset < node.length) node.splitText(endOffset);
      if (node === startContainer && startOffset > 0) node = node.splitText(startOffset);
      if (!/\\p{L}/u.test(node.nodeValue ?? '')) continue;
      total += node.nodeValue.length;
      if (total > ${MAX_PAGE_CHARS}) break;
      nodes.push(node);
    }
  }
  const token = Math.random().toString(36).slice(2);
  window.__yalqenSelectionTranslation = { token, nodes, originals: nodes.map((node) => node.nodeValue) };
  return { token, texts: nodes.map((node) => node.nodeValue.replace(/\\s+/g, ' ').trim()) };
})()`;

const WRITE_NODE = `(node, original, translation) => {
  if (!node || !node.isConnected) return;
  const lead = original.match(/^\\s*/)[0];
  const trail = original.match(/\\s*$/)[0];
  node.nodeValue = lead + translation + trail;
}`;

function applyStateScript(stateKey: string, token: string, translations: string[]): string {
  return `((token, translations) => {
    const state = window.${stateKey};
    if (!state || state.token !== token || state.nodes.length !== translations.length) return false;
    const write = ${WRITE_NODE};
    state.nodes.forEach((node, index) => write(node, state.originals[index], translations[index]));
    return true;
  })(${JSON.stringify(token)}, ${JSON.stringify(translations)})`;
}

export function applyScript(token: string, translations: string[]): string {
  return applyStateScript('__yalqenTranslation', token, translations);
}

/** Writes some of a page's translations, so the page fills in as each batch comes back. */
export function applyPartScript(token: string, indices: number[], translations: string[]): string {
  return `((token, indices, translations) => {
    const state = window.__yalqenTranslation;
    if (!state || state.token !== token) return false;
    const write = ${WRITE_NODE};
    indices.forEach((index, position) => write(state.nodes[index], state.originals[index], translations[position]));
    return true;
  })(${JSON.stringify(token)}, ${JSON.stringify(indices)}, ${JSON.stringify(translations)})`;
}

export function applySelectionScript(token: string, translations: string[]): string {
  return `(() => {
    const applied = ${applyStateScript('__yalqenSelectionTranslation', token, translations)};
    delete window.__yalqenSelectionTranslation;
    return applied;
  })()`;
}

/** Puts the page back as it was; with a token, only if that run is still the page's latest. */
export function restoreScript(token: string | null = null): string {
  return `((token) => {
    const state = window.__yalqenTranslation;
    if (!state || (token !== null && state.token !== token)) return false;
    state.nodes.forEach((node, index) => {
      if (node.isConnected) node.nodeValue = state.originals[index];
    });
    delete window.__yalqenTranslation;
    return true;
  })(${JSON.stringify(token)})`;
}

export function parseCollected(raw: unknown): Collected | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { token, texts } = raw as { token?: unknown; texts?: unknown };
  if (typeof token !== 'string' || !Array.isArray(texts) || !texts.every((text) => typeof text === 'string')) {
    return null;
  }
  return { token, texts };
}

export function normalizeLanguage(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z]{2,3}$/.test(value) ? value : null;
}

export function chunkTexts(texts: readonly string[]): number[][] {
  const chunks: number[][] = [];
  let current: number[] = [];
  let size = 0;
  texts.forEach((text, index) => {
    const cost = text.length + SEPARATOR.length;
    if (current.length > 0 && (size + cost > MAX_CHUNK_CHARS || current.length >= MAX_CHUNK_ITEMS)) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(index);
    size += cost;
  });
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** With sl=auto the engine answers [[text, source]]; without a detected source, [text]. */
export function parseTranslation(raw: unknown): { text: string; source: string | null } | null {
  if (!Array.isArray(raw)) return null;
  const [first] = raw as unknown[];
  if (typeof first === 'string') return { text: first, source: null };
  if (!Array.isArray(first) || typeof first[0] !== 'string') return null;
  return { text: first[0], source: normalizeLanguage(first[1]) };
}

async function translateChunk(
  fetchLike: FetchLike,
  text: string,
  target: PageLanguage,
): Promise<{ text: string; source: string | null }> {
  const url = `${ENDPOINT}?client=gtx&sl=auto&tl=${target}`;
  const response = await fetchLike(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: `q=${encodeURIComponent(text)}`,
  });
  if (!response.ok) throw new Error('translation request failed');
  const parsed = parseTranslation(await response.json());
  if (!parsed) throw new Error('translation response unreadable');
  return parsed;
}

async function translateGroup(
  fetchLike: FetchLike,
  group: readonly string[],
  target: PageLanguage,
  isCancelled: () => boolean,
): Promise<{ texts: string[]; source: string | null } | null> {
  const joined = await translateChunk(fetchLike, group.join(SEPARATOR), target);
  if (isCancelled()) return null;
  if (group.length === 1) return { texts: [joined.text.replace(/\s+/g, ' ').trim()], source: joined.source };
  const lines = joined.text.split(SEPARATOR);
  if (lines.length === group.length) return { texts: lines.map((line) => line.trim()), source: joined.source };
  // The engine merged or split some lines. Halving the batch and trying both halves at once finds
  // the lines that line up in a few rounds, where retrying each text in turn took one round each.
  const middle = Math.ceil(group.length / 2);
  const [head, tail] = await Promise.all([
    translateGroup(fetchLike, group.slice(0, middle), target, isCancelled),
    translateGroup(fetchLike, group.slice(middle), target, isCancelled),
  ]);
  if (!head || !tail || isCancelled()) return null;
  return { texts: [...head.texts, ...tail.texts], source: joined.source ?? head.source ?? tail.source };
}

interface CachedTranslation {
  text: string;
  source: string | null;
}

/** Remembers recent translations, so a page translated again or a repeated text needs no request. */
export class TranslationCache {
  private readonly entries = new Map<string, CachedTranslation>();

  constructor(private readonly limit = CACHE_LIMIT) {}

  get size(): number {
    return this.entries.size;
  }

  get(target: PageLanguage, text: string): CachedTranslation | undefined {
    const key = `${target}\u0000${text}`;
    const entry = this.entries.get(key);
    if (entry) {
      this.entries.delete(key);
      this.entries.set(key, entry);
    }
    return entry;
  }

  set(target: PageLanguage, text: string, entry: CachedTranslation): void {
    const key = `${target}\u0000${text}`;
    this.entries.delete(key);
    this.entries.set(key, entry);
    if (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
  }
}

export interface TranslateOptions {
  cancelled?: () => boolean;
  cache?: TranslationCache;
  /** Called with the positions of texts as soon as their translations are known. */
  onTranslated?: (indices: number[], texts: string[]) => void;
}

export async function translateTexts(
  fetchLike: FetchLike,
  texts: readonly string[],
  target: PageLanguage,
  { cancelled: isCancelled = () => false, cache, onTranslated }: TranslateOptions = {},
): Promise<{ texts: string[]; source: string | null }> {
  const unique: string[] = [];
  const occurrences: number[][] = [];
  const positions = new Map<string, number>();
  const indices = texts.map((text, position) => {
    let index = positions.get(text);
    if (index === undefined) {
      index = unique.length;
      positions.set(text, index);
      unique.push(text);
      occurrences.push([]);
    }
    occurrences[index].push(position);
    return index;
  });
  const result = [...unique];
  let source: string | null = null;
  const report = (done: readonly number[]) => {
    if (!onTranslated || done.length === 0) return;
    const at: number[] = [];
    const values: string[] = [];
    for (const index of done) {
      for (const position of occurrences[index]) {
        at.push(position);
        values.push(result[index]);
      }
    }
    onTranslated(at, values);
  };
  const missing: number[] = [];
  const cached: number[] = [];
  unique.forEach((text, index) => {
    const entry = cache?.get(target, text);
    if (!entry) {
      missing.push(index);
      return;
    }
    result[index] = entry.text;
    source ??= entry.source;
    cached.push(index);
  });
  report(cached);
  const chunks = chunkTexts(missing.map((index) => unique[index])).map((chunk) =>
    chunk.map((position) => missing[position]),
  );
  let next = 0;
  let failed = false;
  const stopped = () => failed || isCancelled();
  const worker = async () => {
    try {
      while (next < chunks.length && !stopped()) {
        const indices = chunks[next++];
        const group = await translateGroup(
          fetchLike,
          indices.map((index) => unique[index]),
          target,
          stopped,
        );
        if (!group || stopped()) return;
        indices.forEach((index, position) => {
          const translated = group.texts[position];
          if (!translated) return;
          result[index] = translated;
          cache?.set(target, unique[index], { text: translated, source: group.source });
        });
        source ??= group.source;
        report(indices);
      }
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, worker));
  return { texts: indices.map((index) => result[index]), source };
}

export async function detectLanguage(target: ScriptTarget): Promise<string | null> {
  if (target.isDestroyed()) return null;
  const raw = await target.executeJavaScriptInIsolatedWorld(TRANSLATE_WORLD_ID, [{ code: DETECT_LANGUAGE_SCRIPT }]);
  return normalizeLanguage(raw);
}

interface TranslationRun {
  cancelled(): boolean;
}

export async function translatePage(
  target: ScriptTarget,
  fetchLike: FetchLike,
  language: PageLanguage,
  run: TranslationRun,
  cache?: TranslationCache,
): Promise<{ source: string | null } | null> {
  const collected = parseCollected(
    await target.executeJavaScriptInIsolatedWorld(TRANSLATE_WORLD_ID, [{ code: COLLECT_SCRIPT }]),
  );
  if (!collected || collected.texts.length === 0) throw new Error('nothing to translate');
  // Each batch is written to the page as soon as it comes back, on-screen text first, instead of
  // the page waiting for every batch before anything changes. Batches that land while a write is
  // still running are merged into the next one, so the page is not laid out again for each.
  let queuedIndices: number[] = [];
  let queuedTexts: string[] = [];
  let writing: Promise<void> | null = null;
  let wrote = false;
  let stale = false;
  let writeError: unknown = null;
  const over = () => stale || writeError !== null || run.cancelled() || target.isDestroyed();
  const drain = async () => {
    while (queuedIndices.length > 0 && !over()) {
      const indices = queuedIndices;
      const texts = queuedTexts;
      queuedIndices = [];
      queuedTexts = [];
      wrote = true;
      try {
        const applied = await target.executeJavaScriptInIsolatedWorld(TRANSLATE_WORLD_ID, [
          { code: applyPartScript(collected.token, indices, texts) },
        ]);
        if (applied !== true) stale = true;
      } catch (error) {
        writeError ??= error;
      }
    }
    writing = null;
  };
  const write = (indices: number[], texts: string[]) => {
    if (over()) return;
    for (let index = 0; index < indices.length; index++) {
      queuedIndices.push(indices[index]);
      queuedTexts.push(texts[index]);
    }
    writing ??= Promise.resolve().then(drain);
  };
  const settle = async () => {
    while (writing) await writing;
  };
  const undo = async () => {
    if (!wrote || target.isDestroyed()) return;
    await target
      .executeJavaScriptInIsolatedWorld(TRANSLATE_WORLD_ID, [{ code: restoreScript(collected.token) }])
      .catch(() => undefined);
  };
  let source: string | null;
  try {
    ({ source } = await translateTexts(fetchLike, collected.texts, language, {
      cancelled: () => stale || writeError !== null || run.cancelled(),
      cache,
      onTranslated: write,
    }));
  } catch (error) {
    await settle();
    await undo();
    throw error;
  }
  await settle();
  if (writeError !== null) {
    await undo();
    throw writeError instanceof Error ? writeError : new Error('translation could not be applied');
  }
  if (stale) return null;
  if (run.cancelled() || target.isDestroyed()) {
    await undo();
    return null;
  }
  return { source };
}

export async function restorePage(target: ScriptTarget): Promise<void> {
  if (target.isDestroyed()) return;
  await target.executeJavaScriptInIsolatedWorld(TRANSLATE_WORLD_ID, [{ code: restoreScript() }]);
}

export async function translateSelection(
  target: ScriptTarget,
  fetchLike: FetchLike,
  language: PageLanguage,
  cache?: TranslationCache,
): Promise<boolean> {
  if (target.isDestroyed()) return false;
  const collected = parseCollected(
    await target.executeJavaScriptInIsolatedWorld(TRANSLATE_WORLD_ID, [{ code: COLLECT_SELECTION_SCRIPT }]),
  );
  if (!collected || collected.texts.length === 0) throw new Error('nothing selected to translate');
  const { texts } = await translateTexts(fetchLike, collected.texts, language, { cache });
  if (target.isDestroyed()) return false;
  const applied = await target.executeJavaScriptInIsolatedWorld(TRANSLATE_WORLD_ID, [
    { code: applySelectionScript(collected.token, texts) },
  ]);
  return applied === true;
}
