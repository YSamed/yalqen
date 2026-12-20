import { type BaseWindow, type Rectangle } from 'electron';
import type { HistoryDirection } from './history-swipe.js';
import { TransientOverlay } from './transient-overlay.js';

const SIZE = 88;
const VISIBLE_MS = 750;
const FINISH_MS = 320;

const PAGE = `<!doctype html>
<html>
<head>
<meta charset="UTF-8">
<style>
  :root { color-scheme: light dark; --chip: rgb(255 255 255 / 0.94); --ink: #1a1b1e; --rim: rgb(16 18 24 / 0.1); }
  @media (prefers-color-scheme: dark) { :root { --chip: rgb(38 40 45 / 0.94); --ink: #f2f3f5; --rim: rgb(255 255 255 / 0.14); } }
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  body { display: grid; place-items: center; }
  .chip {
    --progress: 0; --side: -1;
    width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center;
    background: var(--chip); color: var(--ink);
    box-shadow: 0 0 0 1px var(--rim), 0 6px 18px rgb(0 0 0 / 0.22);
    opacity: 0;
  }
  svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
  .chip.forward { --side: 1; }
  .chip.forward svg { transform: scaleX(-1); }
  .chip.play { animation: hint ${VISIBLE_MS}ms cubic-bezier(0.22, 1, 0.36, 1) both; }
  @keyframes hint {
    0% { opacity: 0; transform: translateX(calc(var(--side) * 18px)) scale(0.8); }
    22%, 70% { opacity: 1; transform: none; }
    100% { opacity: 0; transform: scale(0.94); }
  }
  /* The chip waits behind the page edge and comes out as far as the fingers have moved. */
  .chip.swipe {
    opacity: min(1, var(--progress) * 2.5);
    transform: translateX(calc(var(--side) * (1 - var(--progress)) * 66px)) scale(calc(0.7 + var(--progress) * 0.3));
    transition: transform 70ms linear, opacity 70ms linear, background-color 140ms ease-out, color 140ms ease-out;
  }
  .chip.armed {
    background: var(--accent); color: #fff; transform: scale(1.14);
    transition: transform 260ms cubic-bezier(0.34, 1.56, 0.64, 1), background-color 140ms ease-out, color 140ms ease-out;
  }
  .chip.cancel { --progress: 0; transition: transform 220ms cubic-bezier(0.23, 1, 0.32, 1), opacity 220ms ease-out; }
  .chip.go { background: var(--accent); color: #fff; animation: go ${FINISH_MS}ms cubic-bezier(0.22, 1, 0.36, 1) both; }
  @keyframes go {
    0% { opacity: 1; transform: scale(1.14); }
    35% { opacity: 1; transform: scale(1.22); }
    100% { opacity: 0; transform: scale(0.9); }
  }
  @media (prefers-reduced-motion: reduce) {
    .chip, .chip.swipe, .chip.armed { transform: none; }
    .chip.play, .chip.go { animation-name: fade; }
    @keyframes fade { 0%, 100% { opacity: 0; } 15%, 70% { opacity: 1; } }
  }
</style>
</head>
<body>
<div class="chip" id="chip"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></div>
<script>
  const chip = document.getElementById('chip');
  let swiping = false;
  window.show = ({ direction, state, progress, accent }) => {
    if (accent) chip.style.setProperty('--accent', accent);
    const follows = state === 'swipe' || state === 'armed';
    if (follows && !swiping) {
      chip.style.setProperty('--progress', 0);
      chip.className = 'chip ' + direction + ' swipe';
      void chip.offsetWidth;
    }
    if (follows) chip.style.setProperty('--progress', progress);
    else if (state === 'cancel') chip.style.removeProperty('--progress');
    swiping = follows;
    chip.className = 'chip ' + direction + ' ' + ({ swipe: 'swipe', armed: 'swipe armed', cancel: 'swipe cancel' }[state] ?? '');
    if (state !== 'play' && state !== 'go') return;
    void chip.offsetWidth;
    chip.classList.add(state);
  };
</script>
</body>
</html>`;

interface NavigationHintHost {
  window: BaseWindow;
  area: () => Rectangle;
  accent: () => string;
}

export class NavigationHint {
  private readonly overlay: TransientOverlay;

  constructor(private readonly host: NavigationHintHost) {
    this.overlay = new TransientOverlay(host.window, PAGE, VISIBLE_MS, '[navigation-hint] could not load the hint:');
  }

  show(direction: HistoryDirection): void {
    if (this.host.window.isDestroyed()) return;
    this.overlay.show(this.bounds(direction), { direction, state: 'play' });
  }

  warm(): void {
    if (!this.host.window.isDestroyed()) this.overlay.warm();
  }

  follow(direction: HistoryDirection, progress: number, armed: boolean): void {
    if (this.host.window.isDestroyed()) return;
    const state = armed ? 'armed' : 'swipe';
    this.overlay.hold(this.bounds(direction), { direction, state, progress, accent: this.host.accent() });
  }

  finish(direction: HistoryDirection, navigated: boolean): void {
    if (this.host.window.isDestroyed()) return;
    const state = navigated ? 'go' : 'cancel';
    this.overlay.show(this.bounds(direction), { direction, state, accent: this.host.accent() }, FINISH_MS);
  }

  destroy(): void {
    this.overlay.destroy();
  }

  private bounds(direction: HistoryDirection): Rectangle {
    const area = this.host.area();
    const x = direction === 'back' ? area.x : area.x + area.width - SIZE;
    return { x, y: Math.round(area.y + (area.height - SIZE) / 2), width: SIZE, height: SIZE };
  }
}
