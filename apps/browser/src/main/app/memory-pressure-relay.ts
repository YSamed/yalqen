import { freemem, totalmem } from 'node:os';
import type { WebContents } from 'electron';
import { detachDebugger, withDebugger } from '../devtools/page-debugger.js';
import { availablePressureLevel, type MemoryPressure } from '../tabs/memory-saver.js';

const CHECK_MS = 15_000;
const RANK: Record<MemoryPressure, number> = { normal: 0, warning: 1, critical: 2 };
const CHROMIUM_LEVEL = { warning: 'moderate', critical: 'critical' } as const;

// Chromium itself watches system memory on macOS and Windows and tells every process when it runs low; with
// KillSpareRenderOnMemoryPressure that also ends the spare renderer. It has no such watcher on Linux, so there
// Yalqen passes on what it reads itself, once each time memory gets tighter.
export function nextPressureSignal(
  previous: MemoryPressure,
  current: MemoryPressure,
): (typeof CHROMIUM_LEVEL)[keyof typeof CHROMIUM_LEVEL] | null {
  return current !== 'normal' && RANK[current] > RANK[previous] ? CHROMIUM_LEVEL[current] : null;
}

export async function signalMemoryPressure(contents: WebContents, level: 'moderate' | 'critical'): Promise<void> {
  if (contents.isDestroyed()) return;
  try {
    // A notification sent from any page reaches every process, the browser process included.
    await withDebugger(contents, () => contents.debugger.sendCommand('Memory.simulatePressureNotification', { level }));
  } catch {
    // A page whose debugger another client holds is skipped; the next tighter reading tries again.
  } finally {
    detachDebugger(contents);
  }
}

export function relayMemoryPressure(
  contents: () => WebContents | undefined,
  read: () => MemoryPressure = () => availablePressureLevel(freemem(), totalmem()),
): () => void {
  let previous: MemoryPressure = 'normal';
  const timer = setInterval(() => {
    const current = read();
    const level = nextPressureSignal(previous, current);
    previous = current;
    const target = level && contents();
    if (level && target) void signalMemoryPressure(target, level);
  }, CHECK_MS);
  timer.unref();
  return () => clearInterval(timer);
}
