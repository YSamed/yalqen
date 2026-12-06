import { WebContentsView, type WebContents } from 'electron';

const IDLE_CLOSE_MS = 30_000;
const MAX_TEXT = 32_768;
const TERMINAL = new Set(['end', 'interrupted', 'cancelled', 'error']);
const EVENT_TYPES = ['start', 'end', 'word', 'sentence', 'interrupted', 'cancelled', 'error'];

const SPEECH_SCRIPT = `(() => {
  const events = [], waiters = [];
  const push = (event) => { events.push(event); const waiter = waiters.shift(); if (waiter) waiter(events.splice(0)); };
  const voices = () => new Promise((resolve) => {
    const list = speechSynthesis.getVoices();
    if (list.length) return resolve(list);
    speechSynthesis.addEventListener('voiceschanged', () => resolve(speechSynthesis.getVoices()), { once: true });
    setTimeout(() => resolve(speechSynthesis.getVoices()), 1000);
  });
  window.yalqenVoices = () => voices().then((list) => list.map((voice) => ({ voiceName: voice.name, lang: voice.lang, remote: !voice.localService })));
  window.yalqenNext = () => events.length ? Promise.resolve(events.splice(0)) : new Promise((resolve) => waiters.push(resolve));
  window.yalqenSpeak = async (id, text, options) => {
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = options.voiceName ? (await voices()).find((item) => item.name === options.voiceName) : null;
    if (voice) utterance.voice = voice;
    if (options.lang) utterance.lang = options.lang;
    utterance.rate = options.rate; utterance.pitch = options.pitch; utterance.volume = options.volume;
    utterance.onstart = () => push({ id, type: 'start', charIndex: 0 });
    utterance.onend = () => push({ id, type: 'end', charIndex: text.length });
    utterance.onboundary = (event) => push({ id, type: event.name === 'sentence' ? 'sentence' : 'word', charIndex: event.charIndex, length: event.charLength });
    utterance.onerror = (event) => push({ id, type: event.error === 'interrupted' ? 'interrupted' : event.error === 'canceled' ? 'cancelled' : 'error', ...(event.error !== 'interrupted' && event.error !== 'canceled' && { errorMessage: event.error }) });
    if (!options.enqueue) speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  };
})()`;

const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

export function speechOptions(raw: unknown) {
  const options = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    enqueue: options.enqueue === true,
    voiceName: typeof options.voiceName === 'string' ? options.voiceName : null,
    lang: typeof options.lang === 'string' ? options.lang.slice(0, 35) : null,
    rate: clamp(options.rate, 0.1, 10, 1),
    pitch: clamp(options.pitch, 0, 2, 1),
    volume: clamp(options.volume, 0, 1, 1),
  };
}

interface SpeechEvent {
  id: string;
  type: string;
  [key: string]: unknown;
}

// Service workers have no speechSynthesis, so speech runs in one hidden page that no window owns.
export class ExtensionSpeech {
  private view: WebContentsView | null = null;
  private ready: Promise<WebContents> | null = null;
  private readonly owners = new Map<string, string>();
  private idle: NodeJS.Timeout | null = null;

  constructor(private readonly send: (extensionId: string, requestId: string, event: unknown) => void) {}

  async call(extensionId: string, method: string, args: unknown[]): Promise<unknown> {
    if (method === 'speak') {
      const [requestId, text, options] = args;
      if (typeof requestId !== 'string' || requestId.length > 64) throw new Error('Invalid utterance id.');
      if (typeof text !== 'string' || text.length > MAX_TEXT) throw new Error('Invalid utterance.');
      const contents = await this.contents();
      this.owners.set(requestId, extensionId);
      this.hold();
      await contents.executeJavaScript(
        `yalqenSpeak(${JSON.stringify(requestId)}, ${JSON.stringify(text)}, ${JSON.stringify(speechOptions(options))})`,
      );
      return undefined;
    }
    if (method === 'getVoices') {
      const voices = (await (await this.contents()).executeJavaScript('yalqenVoices()')) as object[];
      this.release();
      return voices.map((voice) => ({ ...voice, eventTypes: EVENT_TYPES }));
    }
    if (!this.view) return method === 'isSpeaking' ? false : undefined;
    const contents = await this.contents();
    if (method === 'isSpeaking') return contents.executeJavaScript('speechSynthesis.speaking');
    if (method === 'stop') return contents.executeJavaScript('speechSynthesis.cancel()');
    if (method === 'pause') return contents.executeJavaScript('speechSynthesis.pause()');
    if (method === 'resume') return contents.executeJavaScript('speechSynthesis.resume()');
    throw new Error('Unsupported tts method');
  }

  forget(extensionId: string): void {
    for (const [id, owner] of this.owners) if (owner === extensionId) this.owners.delete(id);
    this.release();
  }

  private contents(): Promise<WebContents> {
    if (this.ready) return this.ready;
    const view = new WebContentsView({ webPreferences: { partition: 'yalqen-speech', sandbox: true } });
    this.view = view;
    this.ready = view.webContents
      .loadURL('about:blank')
      .then(() => view.webContents.executeJavaScript(SPEECH_SCRIPT))
      .then(() => {
        void this.pump(view.webContents);
        return view.webContents;
      });
    this.ready.catch(() => this.close());
    return this.ready;
  }

  private async pump(contents: WebContents): Promise<void> {
    while (!contents.isDestroyed()) {
      let batch: SpeechEvent[];
      try {
        batch = (await contents.executeJavaScript('yalqenNext()')) as SpeechEvent[];
      } catch {
        return;
      }
      for (const { id, ...event } of batch) {
        const owner = this.owners.get(id);
        if (!owner) continue;
        if (TERMINAL.has(event.type)) this.owners.delete(id);
        this.send(owner, id, event);
      }
      this.release();
    }
  }

  private hold(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
  }

  private release(): void {
    if (this.owners.size > 0 || !this.view) return;
    this.hold();
    this.idle = setTimeout(() => this.close(), IDLE_CLOSE_MS);
    this.idle.unref();
  }

  private close(): void {
    this.hold();
    const view = this.view;
    this.view = null;
    this.ready = null;
    if (view && !view.webContents.isDestroyed()) view.webContents.close();
  }
}
