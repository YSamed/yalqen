import type { TabId } from '../../shared/types.js';

const MAX_NEIGHBORS = 10;
const SWITCHES_FOR_FULL_WEIGHT = 3;
// A switch after a long pause is a new errand, not the two tabs being used together.
export const CO_USE_WINDOW_MS = 2 * 60_000;

// Kept in memory only: which tabs the user switches between, never written to disk.
export class CoUse {
  private readonly counts = new Map<TabId, Map<TabId, number>>();

  switched(from: TabId, to: TabId, elapsed: number): void {
    if (from === to || elapsed > CO_USE_WINDOW_MS) return;
    this.bump(from, to);
    this.bump(to, from);
  }

  weight(a: TabId, b: TabId): number {
    const count = Math.max(this.counts.get(a)?.get(b) ?? 0, this.counts.get(b)?.get(a) ?? 0);
    return Math.min(1, count / SWITCHES_FOR_FULL_WEIGHT);
  }

  forget(id: TabId): void {
    for (const neighbor of this.counts.get(id)?.keys() ?? []) this.counts.get(neighbor)?.delete(id);
    this.counts.delete(id);
  }

  private bump(from: TabId, to: TabId): void {
    let neighbors = this.counts.get(from);
    if (!neighbors) this.counts.set(from, (neighbors = new Map()));
    neighbors.set(to, (neighbors.get(to) ?? 0) + 1);
    if (neighbors.size <= MAX_NEIGHBORS) return;
    const [weakest] = [...neighbors]
      .filter(([id]) => id !== to)
      .reduce((low, entry) => (entry[1] < low[1] ? entry : low));
    neighbors.delete(weakest);
    this.counts.get(weakest)?.delete(from);
  }
}
