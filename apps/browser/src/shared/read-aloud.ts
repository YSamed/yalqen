export interface VoiceInfo {
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
}

export interface SpeechPiece {
  block: number;
  text: string;
  /** Where the piece lies in its block, from 0 to 1. */
  start: number;
  end: number;
}

export interface SpeechEngine {
  speak(text: string, on: { word(index: number): void; end(): void; failed(): void }): void;
  cancel(): void;
}

// Long utterances stop early or fail in Chromium, so long paragraphs are spoken a few sentences at a time.
const MAX_PIECE = 200;

function locale(tag: string): Intl.Locale | null {
  const clean = tag.trim().replaceAll('_', '-');
  // Linux voices use tags such as "en-us-nyc", which are not valid.
  for (const candidate of [clean, clean.split('-', 2).join('-'), clean.split('-', 1)[0]]) {
    try {
      return new Intl.Locale(candidate).maximize();
    } catch {}
  }
  return null;
}

const languageOf = (tag: Intl.Locale) => (tag.language === 'no' ? 'nb' : tag.language);

// macOS lists joke voices ("Bells") for American English, and Eloquence voices for many languages, before its natural one.
function naturalness(name: string): number {
  if (/^(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley) \(/.test(name)) return 0;
  return name.startsWith('Samantha') ? 2 : 1;
}

/**
 * A voice for the first language that is a real one. Only voices of this device: a network voice would send the text
 * of the page to a server.
 */
export function pickVoice<T extends VoiceInfo>(voices: readonly T[], languages: readonly string[]): T | null {
  const local = voices.flatMap((voice) => {
    const tag = voice.localService ? locale(voice.lang) : null;
    return tag ? [{ voice, tag }] : [];
  });
  for (const language of languages) {
    const wanted = locale(language);
    if (!wanted) continue;
    const score = ({ voice, tag }: (typeof local)[number]) =>
      (tag.region === wanted.region ? 8 : 0) + (voice.default ? 4 : 0) + naturalness(voice.name);
    const fitting = local.filter(({ tag }) => languageOf(tag) === languageOf(wanted));
    return fitting.length ? fitting.reduce((best, item) => (score(item) > score(best) ? item : best)).voice : null;
  }
  return null;
}

function cut(sentence: string): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > MAX_PIECE) {
    const space = rest.lastIndexOf(' ', MAX_PIECE - 1) + 1;
    const splitsPair = /[\uD800-\uDBFF]/.test(rest[MAX_PIECE - 1]);
    const at = space || (splitsPair ? MAX_PIECE - 1 : MAX_PIECE);
    parts.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  return [...parts, rest];
}

export function speechPieces(blocks: readonly string[], language: string): SpeechPiece[] {
  const segmenter = new Intl.Segmenter(locale(language)?.baseName, { granularity: 'sentence' });
  return blocks.flatMap((block, index) => {
    const text = block.replace(/\s+/g, ' ').trim();
    if (!/[\p{L}\p{N}]/u.test(text)) return [];
    const parts: string[] = [];
    for (const { segment } of segmenter.segment(text))
      for (const part of cut(segment)) {
        const last = parts.length - 1;
        if (last >= 0 && parts[last].length + part.length <= MAX_PIECE) parts[last] += part;
        else parts.push(part);
      }
    let from = 0;
    return parts.map((part) => {
      const start = from;
      from += part.length;
      return { block: index, text: part, start: start / text.length, end: from / text.length };
    });
  });
}

/** Speaks the pieces one after the other. A pause ends the speech and remembers the word, so it holds no system voice. */
export class ReadAloud {
  state: 'idle' | 'speaking' | 'paused' = 'idle';
  private at = 0;
  private word = 0;
  private run = 0;

  constructor(
    private readonly pieces: readonly SpeechPiece[],
    private readonly engine: SpeechEngine,
    private readonly changed: () => void,
  ) {}

  get current(): SpeechPiece | null {
    return this.state === 'idle' ? null : this.pieces[this.at];
  }

  start(at: number): void {
    this.at = at;
    this.word = 0;
    this.takeVoice();
  }

  resume(): void {
    if (this.state === 'paused') this.takeVoice();
  }

  pause(): void {
    if (this.state === 'speaking') this.halt('paused');
  }

  stop(): void {
    if (this.state !== 'idle') this.halt('idle');
  }

  // All tabs share one voice, and cancel() silences every one of them. A tab that loses the voice this way pauses.
  private takeVoice(): void {
    this.engine.cancel();
    this.speak();
  }

  private halt(state: 'idle' | 'paused', cancel = this.state === 'speaking'): void {
    this.run++;
    this.state = state;
    if (cancel) this.engine.cancel();
    this.changed();
  }

  private speak(): void {
    const piece = this.pieces[this.at];
    if (!piece) return this.halt('idle', false);
    const run = ++this.run,
      from = this.word;
    const live = (then: () => void) => {
      if (run === this.run) then();
    };
    this.state = 'speaking';
    this.changed();
    // The page can take the reader away, which ends the speech from inside changed().
    live(() =>
      this.engine.speak(piece.text.slice(from), {
        word: (index) => live(() => (this.word = from + index)),
        end: () =>
          live(() => {
            this.at++;
            this.word = 0;
            this.speak();
          }),
        failed: () => live(() => this.halt('paused', false)),
      }),
    );
  }
}
