import { type BaseWindow, type Rectangle } from 'electron';
import { TransientOverlay } from './transient-overlay.js';

const WIDTH = 460;
const HEIGHT = 96;
const TOP_INSET = 12;
const VISIBLE_MS = 2600;
const ICON_LINE_HEIGHT = 20;
const MAX_ICONS = 4;

/** A plain line, or a line led by a small stack of site icons. */
export type NoticeLine = string | { text: string; icons: string[] };

const PAGE = `<!doctype html>
<html>
<head>
<meta charset="UTF-8">
<style>
  :root { color-scheme: light dark; --chip: rgb(255 255 255 / 0.96); --ink: #1a1b1e; --muted: #5d6068; --rim: rgb(16 18 24 / 0.1); }
  @media (prefers-color-scheme: dark) { :root { --chip: rgb(38 40 45 / 0.96); --ink: #f2f3f5; --muted: #a9adb5; --rim: rgb(255 255 255 / 0.14); } }
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  body { display: flex; justify-content: center; align-items: flex-start; padding-top: 4px; font: 13px/1.4 -apple-system, system-ui, sans-serif; }
  .chip {
    max-width: calc(100% - 24px); padding: 8px 14px; border-radius: 12px;
    background: var(--chip); color: var(--ink);
    box-shadow: 0 0 0 1px var(--rim), 0 6px 18px rgb(0 0 0 / 0.2);
    opacity: 0;
  }
  .line { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .line + .line { color: var(--muted); font-size: 12px; }
  .line.iconed { display: flex; align-items: center; gap: 7px; height: ${ICON_LINE_HEIGHT}px; }
  .stack { display: flex; flex: none; }
  .stack img { width: 14px; height: 14px; border-radius: 4px; background: var(--chip); box-shadow: 0 0 0 1.5px var(--chip); }
  .stack img + img { margin-left: -4px; }
  .chip.play .stack img { animation: pop 320ms cubic-bezier(0.3, 1.5, 0.5, 1) both; }
  @keyframes pop { from { opacity: 0; transform: scale(0.4); } }
  .chip.play { animation: notice ${VISIBLE_MS}ms ease-out both; }
  @keyframes notice {
    0% { opacity: 0; transform: translateY(-6px); }
    8%, 85% { opacity: 1; transform: translateY(0); }
    100% { opacity: 0; transform: translateY(0); }
  }
  @media (prefers-reduced-motion: reduce) {
    .chip.play { animation-name: fade; }
    .chip.play .stack img { animation: none; }
    @keyframes fade { 0%, 100% { opacity: 0; } 8%, 85% { opacity: 1; } }
  }
</style>
</head>
<body>
<div class="chip" id="chip" role="status"></div>
<script>
  const chip = document.getElementById('chip');
  window.show = (lines) => {
    let icon = 0;
    chip.replaceChildren(...lines.map((entry) => {
      const line = document.createElement('div');
      line.className = 'line';
      if (typeof entry === 'string') {
        line.textContent = entry;
        return line;
      }
      line.classList.add('iconed');
      const stack = document.createElement('span');
      stack.className = 'stack';
      for (const src of entry.icons) {
        const img = document.createElement('img');
        img.alt = '';
        img.onerror = () => img.remove();
        img.style.animationDelay = 150 + icon++ * 70 + 'ms';
        img.src = src;
        stack.append(img);
      }
      const text = document.createElement('span');
      text.textContent = entry.text;
      line.append(stack, text);
      return line;
    }));
    chip.classList.remove('play');
    void chip.offsetWidth;
    chip.classList.add('play');
  };
</script>
</body>
</html>`;

interface PageNoticeHost {
  window: BaseWindow;
  area: () => Rectangle;
}

export class PageNotice {
  private readonly overlay: TransientOverlay;

  constructor(private readonly host: PageNoticeHost) {
    this.overlay = new TransientOverlay(host.window, PAGE, VISIBLE_MS, '[page-notice] could not load the notice:');
  }

  show(lines: NoticeLine[]): void {
    if (this.host.window.isDestroyed()) return;
    const area = this.host.area();
    const width = Math.min(WIDTH, area.width);
    const shown = lines.map((line) =>
      typeof line === 'string'
        ? line
        : { text: line.text, icons: line.icons.filter((icon) => /^(https?|data):/i.test(icon)).slice(0, MAX_ICONS) },
    );
    const height = Math.max(HEIGHT, 58 + (lines.length - 1) * ICON_LINE_HEIGHT);
    this.overlay.show(
      { x: Math.round(area.x + (area.width - width) / 2), y: area.y + TOP_INSET, width, height },
      shown,
    );
  }

  destroy(): void {
    this.overlay.destroy();
  }
}
