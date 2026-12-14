import { execFile } from 'node:child_process';
import { freemem, totalmem } from 'node:os';
import { DISCARD_AFTER_MINUTES } from '../../shared/types.js';

// An 8 GB machine reports a little under 8 GiB, so the line sits below that.
const LOW_MEMORY_BYTES = 7.5 * 1024 ** 3;

export function defaultDiscardAfterMinutes(totalBytes = totalmem()): 15 | 30 {
  return totalBytes < LOW_MEMORY_BYTES ? 15 : 30;
}

export const DEFAULT_DISCARD_AFTER_MINUTES = defaultDiscardAfterMinutes();
const DISCARD_CHECK_MS = 15_000;
export const PRESSURE_MIN_IDLE_MS = 60_000;

export type MemoryPressure = 'normal' | 'warning' | 'critical';

export interface DiscardCandidate {
  live: boolean;
  active: boolean;
  pinned: boolean;
  loading: boolean;
  audible: boolean;
  devToolsOpen: boolean;
  edited: boolean;
  keepAwake: boolean;
  inactiveSince: number;
}

export function isDiscardAfterMinutes(value: unknown): value is (typeof DISCARD_AFTER_MINUTES)[number] {
  return (DISCARD_AFTER_MINUTES as readonly unknown[]).includes(value);
}

function isDiscardable(tab: DiscardCandidate): boolean {
  return tab.live && !tab.active && !tab.loading && !tab.audible && !tab.devToolsOpen && !tab.edited && !tab.keepAwake;
}

// The timer never empties pinned tabs: they are the mail and chat people leave open to hear from.
export function shouldDiscard(tab: DiscardCandidate, now: number, afterMinutes: number): boolean {
  return afterMinutes > 0 && isDiscardable(tab) && !tab.pinned && now - tab.inactiveSince >= afterMinutes * 60_000;
}

// Under memory pressure pinned tabs can go too, but only once no other tab is left to empty, as Firefox does.
export function pressureVictim<T extends DiscardCandidate>(tabs: readonly T[], now: number): T | null {
  let oldest: T | null = null;
  for (const tab of tabs) {
    if (!isDiscardable(tab) || now - tab.inactiveSince < PRESSURE_MIN_IDLE_MS) continue;
    if (
      !oldest ||
      (oldest.pinned && !tab.pinned) ||
      (oldest.pinned === tab.pinned && tab.inactiveSince < oldest.inactiveSince)
    )
      oldest = tab;
  }
  return oldest;
}

const MB = 1024 * 1024;
// Chromium's Windows evaluator: machines with at least 1.5 GB use 1000/400 MB of available memory, smaller ones 500/200 MB.
const LARGE_MEMORY_BYTES = 1536 * MB;

export function availablePressureLevel(availableBytes: number, totalBytes: number): MemoryPressure {
  const large = totalBytes >= LARGE_MEMORY_BYTES;
  const available = availableBytes / MB;
  if (available <= (large ? 400 : 200)) return 'critical';
  if (available <= (large ? 1000 : 500)) return 'warning';
  return 'normal';
}

function readMemoryPressure(): Promise<MemoryPressure> {
  // Node reads available memory without a child process: MemAvailable on Linux, available physical memory on Windows.
  if (process.platform !== 'darwin') return Promise.resolve(availablePressureLevel(freemem(), totalmem()));
  return new Promise((resolve) => {
    execFile('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], (error, stdout) => {
      resolve(error ? 'normal' : parsePressureLevel(stdout));
    });
  });
}

export function parsePressureLevel(output: string): MemoryPressure {
  const level = Number(output.trim());
  if (level >= 4) return 'critical';
  if (level >= 2) return 'warning';
  return 'normal';
}

interface DiscardableTabs {
  discardCandidates(): (DiscardCandidate & { id: string })[];
  discard(id: string): boolean;
  discardInactive(now: number, afterMinutes: number): number;
}

interface MemorySaverHost {
  tabSets(): DiscardableTabs[];
  afterMinutes(): number;
}

export function startMemorySaver(host: MemorySaverHost): () => void {
  const nextPressureVictim = () =>
    pressureVictim(
      host.tabSets().flatMap((tabs) => tabs.discardCandidates().map((tab) => ({ ...tab, tabs }))),
      Date.now(),
    );
  const discardUnderPressure = (count: number) => {
    for (let i = 0; i < count; i++) {
      const victim = nextPressureVictim();
      if (!victim?.tabs.discard(victim.id)) return;
    }
  };
  const timer = setInterval(() => {
    const minutes = host.afterMinutes();
    if (minutes === 0) return;
    for (const tabs of host.tabSets()) tabs.discardInactive(Date.now(), minutes);
    if (!nextPressureVictim()) return;
    void readMemoryPressure().then((pressure) => {
      if (pressure !== 'normal') discardUnderPressure(pressure === 'critical' ? 3 : 1);
    });
  }, DISCARD_CHECK_MS);
  return () => clearInterval(timer);
}
