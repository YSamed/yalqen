import path from 'node:path';
import { IS_MAC } from '../platform.js';

export type ScrollPhase = 'begin' | 'move' | 'end' | 'cancel';
type Listener = (phase: ScrollPhase, x: number, y: number) => void;

interface ScrollGestureModule {
  watch(listener: Listener): void;
  tap(): void;
}

const listeners = new Set<Listener>();
let loaded: ScrollGestureModule | null | undefined;

function nativeModule(): ScrollGestureModule | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (!IS_MAC) return loaded;
  try {
    const module = { exports: {} as ScrollGestureModule };
    process.dlopen(module, path.join(__dirname, '../../native/scroll-gesture.node'));
    module.exports.watch((phase, x, y) => {
      for (const listener of listeners) listener(phase, x, y);
    });
    loaded = module.exports;
  } catch (error) {
    console.warn('Swipes navigate without waiting for the fingers to lift:', error);
  }
  return loaded;
}

/** Reports trackpad scrolling in every window of the app; null where the system gives no phases. */
export function watchScrollGestures(listener: Listener): (() => void) | null {
  if (!nativeModule()) return null;
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function tapTrackpad(): void {
  nativeModule()?.tap();
}
