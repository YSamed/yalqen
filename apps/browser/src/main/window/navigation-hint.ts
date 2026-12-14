import { type BaseWindow, type Rectangle } from 'electron';
import { TransientOverlay } from './transient-overlay.js';

export type HistoryDirection = 'back' | 'forward';

const SIZE = 72;
const EDGE_INSET = 8;
const VISIBLE_MS = 750;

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
    width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center;
    background: var(--chip); color: var(--ink);
    box-shadow: 0 0 0 1px var(--rim), 0 6px 18px rgb(0 0 0 / 0.22);
    opacity: 0;
  }
  svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
  .chip.back { --from: -18px; }
  .chip.forward { --from: 18px; }
  .chip.forward svg { transform: scaleX(-1); }
  .chip.play { animation: hint ${VISIBLE_MS}ms cubic-bezier(0.22, 1, 0.36, 1) both; }
  @keyframes hint {
    0% { opacity: 0; transform: translateX(var(--from)) scale(0.8); }
    22% { opacity: 1; transform: translateX(0) scale(1); }
    70% { opacity: 1; transform: translateX(0) scale(1); }
    100% { opacity: 0; transform: translateX(0) scale(0.94); }
  }
  @media (prefers-reduced-motion: reduce) {
    .chip.play { animation-name: fade; }
    @keyframes fade { 0%, 100% { opacity: 0; } 15%, 70% { opacity: 1; } }
  }
</style>
</head>
<body>
<div class="chip" id="chip"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></div>
<script>
  const chip = document.getElementById('chip');
  window.show = (direction) => {
    chip.className = 'chip ' + direction;
    void chip.offsetWidth;
    chip.classList.add('play');
  };
</script>
</body>
</html>`;

interface NavigationHintHost {
  window: BaseWindow;
  area: () => Rectangle;
}

export class NavigationHint {
  private readonly overlay: TransientOverlay;

  constructor(private readonly host: NavigationHintHost) {
    this.overlay = new TransientOverlay(host.window, PAGE, VISIBLE_MS, '[navigation-hint] could not load the hint:');
  }

  show(direction: HistoryDirection): void {
    if (this.host.window.isDestroyed()) return;
    const area = this.host.area();
    const x = direction === 'back' ? area.x + EDGE_INSET : area.x + area.width - SIZE - EDGE_INSET;
    this.overlay.show({ x, y: Math.round(area.y + (area.height - SIZE) / 2), width: SIZE, height: SIZE }, direction);
  }

  destroy(): void {
    this.overlay.destroy();
  }
}
