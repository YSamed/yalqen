import fs from 'node:fs';
import type { Event, Input, InputEvent, WebContents } from 'electron';
import { MAX_LINK_HINTS, hintLabels } from '../../shared/link-hints.js';
import { pageScriptPath } from '../app/paths.js';

const WORLD = 1080;
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn']);

interface Hints {
  end(): void;
  release(): void;
  readonly active: boolean;
}

const running = new WeakMap<WebContents, Hints>();
let script: string | undefined;

const run = (contents: WebContents, code: string): Promise<unknown> =>
  contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]);

export function hintLetter({ key, code }: Pick<Input, 'key' | 'code'>): string | null {
  // A keyboard without Latin letters, or an input method, still reports which key it was.
  const letter = /^[a-z]$/i.test(key) ? key : /^Key([A-Z])$/.exec(code)?.[1];
  return letter?.toLowerCase() ?? null;
}

export function hasLinkHints(contents: WebContents): boolean {
  return running.get(contents)?.active ?? false;
}

interface LinkHintOptions {
  /** How much the phone view shrinks the page to fit the window. */
  deviceScale?: number;
  onEmpty?: () => void;
}

/** Shows the labels, or removes the ones on screen. */
export function toggleLinkHints(contents: WebContents, options: LinkHintOptions = {}): void {
  const previous = running.get(contents);
  if (previous?.active) {
    previous.end();
    return;
  }
  previous?.release();
  running.set(contents, startLinkHints(contents, options));
}

// The keys are taken here, before the page or a frame in it sees them; the page script only draws and finds the point.
function startLinkHints(contents: WebContents, { deviceScale = 1, onEmpty }: LinkHintOptions): Hints {
  let active = true;
  let labels: string[] | null = null;
  let typed = '';
  const early: string[] = [];
  const held = new Set<string>();
  const scale = () => contents.getZoomFactor() * deviceScale;

  const stop = () => {
    active = false;
    contents.off('blur', end);
    contents.off('destroyed', stop);
    contents.off('render-process-gone', stop);
    contents.off('did-start-navigation', onNavigation);
    contents.off('input-event', onPointer);
    if (held.size === 0) release();
  };
  const release = () => contents.off('before-input-event', onKey);
  const end = () => {
    if (!active) return;
    stop();
    if (!contents.isDestroyed()) void run(contents, 'globalThis.__yalqenLinkHints?.hide()').catch(() => {});
  };
  const onNavigation = ({ isMainFrame }: { isMainFrame: boolean }) => {
    if (isMainFrame) end();
  };
  const onPointer = (_event: Event, { type }: InputEvent) => {
    if (type === 'mouseDown' || type === 'mouseWheel') end();
  };

  const pick = async (index: number) => {
    stop();
    const point = (await run(contents, `globalThis.__yalqenLinkHints.pick(${index})`)) as {
      x: number;
      y: number;
    } | null;
    if (!point || contents.isDestroyed()) return;
    const at = { x: Math.round(point.x * scale()), y: Math.round(point.y * scale()) };
    contents.sendInputEvent({ type: 'mouseMove', ...at });
    contents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at });
    contents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at });
  };
  const show = () => void run(contents, `globalThis.__yalqenLinkHints.type(${JSON.stringify(typed)})`).catch(end);
  const press = (letter: string) => {
    if (!active) return;
    if (!labels) {
      early.push(letter);
      return;
    }
    const next = typed + letter;
    if (!labels.some((label) => label.startsWith(next))) return;
    typed = next;
    const index = labels.indexOf(typed);
    if (index >= 0) void pick(index).catch(() => {});
    else show();
  };

  const onKey = (event: Event, input: Input) => {
    if (input.type === 'keyUp') {
      if (held.delete(input.code)) event.preventDefault();
      if (!active && held.size === 0) release();
      return;
    }
    // The last letter may still be down when the labels are gone; its repeats must not reach the clicked field.
    if (input.isAutoRepeat && held.has(input.code)) {
      event.preventDefault();
      return;
    }
    held.delete(input.code);
    if (!active || MODIFIER_KEYS.has(input.key)) return;
    if (input.control || input.meta || input.alt) {
      // Holding the shortcut that opened the labels would open and close them in turn.
      if (input.isAutoRepeat) event.preventDefault();
      return;
    }
    if (/^F\d+$/.test(input.key)) return;
    event.preventDefault();
    held.add(input.code);
    if (input.key === 'Escape') end();
    else if (input.key === 'Backspace') {
      if (!labels) early.pop();
      else if (typed) {
        typed = typed.slice(0, -1);
        show();
      }
    } else {
      const letter = hintLetter(input);
      if (letter) press(letter);
    }
  };

  contents.focus();
  contents.on('before-input-event', onKey);
  contents.on('blur', end);
  contents.on('destroyed', stop);
  contents.on('render-process-gone', stop);
  contents.on('did-start-navigation', onNavigation);
  contents.on('input-event', onPointer);

  void (async () => {
    script ??= fs.readFileSync(pageScriptPath('link-hints'), 'utf8');
    const count = await run(
      contents,
      `(() => {
      if(!globalThis.__yalqenLinkHints){${script}\nglobalThis.__yalqenLinkHints=YalqenLinkHints;}
      return globalThis.__yalqenLinkHints.show(${scale()});
    })()`,
    );
    if (!active) return;
    if (typeof count !== 'number' || !(count > 0 && count <= MAX_LINK_HINTS)) {
      end();
      onEmpty?.();
      return;
    }
    labels = hintLabels(count);
    for (const letter of early) press(letter);
    await run(contents, 'globalThis.__yalqenLinkHints.closed()');
    if (active) stop();
  })().catch(end);

  return {
    end,
    release,
    get active() {
      return active;
    },
  };
}
