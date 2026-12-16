import type { WebContents } from 'electron';

const MAX_RELOADS = 2;
const MAX_CRASHES = 3;
const CRASH_WINDOW_MS = 60_000;

export interface InterfaceBridgeOptions {
  bridge?: string;
  /** The interface keeps crashing, so reloading it again would only loop. */
  onStuck?: () => void;
}

export function watchInterfaceBridge(contents: WebContents, options: InterfaceBridgeOptions = {}): void {
  const { bridge = 'yalqen', onStuck } = options;
  let reloads = 0;
  let crashes: number[] = [];
  contents.on('preload-error', (_event, preloadPath, error) => {
    console.error('[window] the interface preload failed:', preloadPath, error);
  });
  contents.on('render-process-gone', (_event, { reason }) => {
    if (reason === 'clean-exit') return;
    const now = Date.now();
    crashes = [...crashes.filter((time) => now - time < CRASH_WINDOW_MS), now];
    if (crashes.length >= MAX_CRASHES) {
      onStuck?.();
      return;
    }
    // Reloading inside the event would run while Chromium still tears the process down.
    setImmediate(() => {
      if (!contents.isDestroyed()) contents.reload();
    });
  });
  contents.on('did-finish-load', () => {
    contents.executeJavaScript(`typeof window.${bridge} === 'object'`, false).then(
      (ready: unknown) => {
        if (ready === true || contents.isDestroyed() || reloads >= MAX_RELOADS) return;
        reloads += 1;
        console.warn(`[window] the interface loaded without its preload; reloading it (${reloads}/${MAX_RELOADS})`);
        contents.reload();
      },
      () => {},
    );
  });
}
