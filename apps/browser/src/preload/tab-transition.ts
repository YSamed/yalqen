import { ipcRenderer } from 'electron';
import { PageChannel } from '../shared/types.js';

const DURATION_MS = 140;

export function setupTabTransition(): void {
  if (window !== window.top) return;
  let animation: Animation | null = null;
  let waiting: number | null = null;
  const cancel = () => {
    animation?.cancel();
    animation = null;
    waiting = null;
  };
  let reducedMotion: MediaQueryList | null = null;
  const play = (startedAt: number) => {
    const root = document.documentElement;
    if (Date.now() - startedAt > DURATION_MS || document.readyState !== 'complete' || !root) return;
    if (reducedMotion?.matches) return;
    const opacity = Number(getComputedStyle(root).opacity);
    const current = root.animate([{ opacity: opacity * 0.88 }, { opacity }], {
      id: 'yalqen-tab-transition',
      duration: DURATION_MS,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
    animation = current;
    void current.finished.then(
      () => {
        if (animation === current) animation = null;
      },
      () => {},
    );
  };
  ipcRenderer.on(PageChannel.tabTransition, (_event, startedAt: number | null) => {
    cancel();
    if (typeof startedAt !== 'number') return;
    if (!reducedMotion) {
      reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
      reducedMotion.addEventListener('change', cancel);
      document.addEventListener('visibilitychange', () => {
        const switched = waiting;
        cancel();
        if (!document.hidden && switched !== null) play(switched);
      });
    }
    // The switch can reach the page before the page learns that it is visible.
    if (document.hidden) waiting = startedAt;
    else play(startedAt);
  });
  window.addEventListener('pagehide', cancel);
}
