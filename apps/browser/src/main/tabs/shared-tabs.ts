export interface MirrorTab {
  link: string;
  url: string;
  title: string;
  faviconUrl: string | null;
  pinnedUrl: string;
  group: string | null;
  space: string;
  inactiveSince: number;
}

export interface MirrorState {
  tabs: MirrorTab[];
  groupParents: Record<string, Record<string, string>>;
  // Spaces this window has opened, so another window does not fill them again with the tabs they were saved with.
  spaces: string[];
}

export interface MirrorChange {
  state: MirrorState;
  added: ReadonlySet<string>;
  removed: ReadonlySet<string>;
}

export interface MirrorTarget {
  mirrorState(): MirrorState;
  applyMirror(change: MirrorChange): void;
  activityOf(link: string): number | null;
}

const MIRROR_DELAY_MS = 150;

// Only what a window added or removed since it last agreed with the others travels, so a window that has not
// caught up yet cannot undo a close, a drag to another window or an archive somewhere else.
export function mirrorDelta(synced: ReadonlySet<string>, state: MirrorState): Omit<MirrorChange, 'state'> {
  const current = new Set(state.tabs.map((tab) => tab.link));
  return {
    added: new Set([...current].filter((link) => !synced.has(link))),
    removed: new Set([...synced].filter((link) => !current.has(link))),
  };
}

export function unionState(states: readonly MirrorState[]): MirrorState {
  const seen = new Set<string>();
  const tabs: MirrorTab[] = [];
  const groupParents: Record<string, Record<string, string>> = {};
  for (const state of states) {
    for (const tab of state.tabs) if (!seen.has(tab.link) && seen.add(tab.link)) tabs.push(tab);
    for (const [space, parents] of Object.entries(state.groupParents))
      groupParents[space] = { ...parents, ...groupParents[space] };
  }
  return { tabs, groupParents, spaces: [...new Set(states.flatMap((state) => state.spaces))] };
}

// Tabs the source also has take the source's order; the rest stay in the slots they held.
export function mirrorOrder<T>(local: readonly T[], keyOf: (item: T) => string, order: readonly string[]): T[] {
  const rank = new Map(order.map((key, index) => [key, index]));
  const shared = local
    .filter((item) => rank.has(keyOf(item)))
    .sort((a, b) => rank.get(keyOf(a))! - rank.get(keyOf(b))!);
  let next = 0;
  return local.map((item) => (rank.has(keyOf(item)) ? shared[next++] : item));
}

export class SharedTabs<W extends MirrorTarget> {
  private readonly synced = new WeakMap<W, Set<string>>();
  private readonly pending = new Set<W>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private applying = false;

  constructor(
    private readonly windows: () => readonly W[],
    private readonly enabled: () => boolean,
  ) {}

  changed(source: W): void {
    if (this.applying || !this.enabled() || !this.windows().includes(source)) return;
    this.pending.add(source);
    this.timer ??= setTimeout(() => this.flush(), MIRROR_DELAY_MS);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const sources = [...this.pending];
    this.pending.clear();
    if (!this.enabled()) return;
    const windows = this.windows();
    for (const source of sources) {
      if (!windows.includes(source)) continue;
      const state = source.mirrorState();
      const synced = this.synced.get(source);
      if (!synced) {
        this.joinNow(source);
        continue;
      }
      const delta = mirrorDelta(synced, state);
      this.remember(source, state);
      this.apply(
        windows.filter((window) => window !== source),
        { state, ...delta },
      );
    }
  }

  // A window opened later, or every window when the setting turns on, starts from the union so no tab is lost.
  join(window?: W): void {
    this.flush();
    this.joinNow(window);
  }

  private joinNow(window?: W): void {
    if (!this.enabled()) return;
    const windows = this.windows();
    const members = window ? windows.filter((item) => item === window || this.synced.has(item)) : windows;
    if (!members.length) return;
    const state = unionState(members.map((item) => item.mirrorState()));
    const all = new Set(state.tabs.map((tab) => tab.link));
    this.apply(members, { state, added: all, removed: new Set() });
    for (const member of members) this.remember(member, member.mirrorState());
  }

  leave(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
    for (const window of this.windows()) this.synced.delete(window);
  }

  activityOf(window: W, link: string): number | null {
    if (!this.enabled()) return null;
    let latest: number | null = null;
    for (const other of this.windows()) {
      if (other === window) continue;
      const activity = other.activityOf(link);
      if (activity !== null && (latest === null || activity > latest)) latest = activity;
    }
    return latest;
  }

  private remember(window: W, state: MirrorState): void {
    this.synced.set(window, new Set(state.tabs.map((tab) => tab.link)));
  }

  private apply(targets: readonly W[], change: MirrorChange): void {
    this.applying = true;
    try {
      for (const target of targets) {
        target.applyMirror(change);
        const synced = this.synced.get(target);
        if (!synced) continue;
        // A link counts as agreed only when this window really holds it; a copy it kept stays its own.
        const held = new Set(target.mirrorState().tabs.map((tab) => tab.link));
        for (const link of change.added) if (held.has(link)) synced.add(link);
        for (const link of change.removed) if (!held.has(link)) synced.delete(link);
      }
    } finally {
      this.applying = false;
    }
  }
}
