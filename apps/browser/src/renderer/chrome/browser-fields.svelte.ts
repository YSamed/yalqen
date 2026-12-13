import type { BrowserState, TabId, TabSnapshot } from '../../shared/types';

class Field<T> {
  value: T = $state.raw() as T;
  constructor(value: T) {
    this.value = value;
  }
}

/**
 * The window state with one signal per top-level field. Svelte walks every reaction below a signal that changes,
 * even ones whose value turns out the same, so reading `tabs` through one signal for the whole state made each push,
 * a download's progress too, walk the dependencies of every tab row. A field changes only when its value does
 * (reuseBrowserState keeps unchanged parts), so a push now walks only what reads the parts that changed.
 */
export class BrowserFields {
  // Plain maps on purpose: each entry is a signal of its own, and a new key is announced through #added.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #fields = new Map<keyof BrowserState, Field<unknown>>();
  // One signal per tab as well, so a change to one tab reaches only that tab's row.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #tabs = new Map<TabId, Field<TabSnapshot | undefined>>();
  #tabList: TabSnapshot[] | null = null;
  // A field a push has not sent yet is read through this, so its readers come back once it arrives.
  #added = $state(0);

  constructor(state: BrowserState) {
    this.set(state);
  }

  get<K extends keyof BrowserState>(key: K): BrowserState[K] {
    const field = this.#fields.get(key);
    if (field) return field.value as BrowserState[K];
    void this.#added;
    return undefined as BrowserState[K];
  }

  /** The tab with this id as the last push sent it, or undefined once it has closed. */
  tab(id: TabId): TabSnapshot | undefined {
    return this.#tabs.get(id)?.value;
  }

  set(state: BrowserState): void {
    this.#setTabs(state.tabs);
    let added = false;
    for (const key of Object.keys(state) as (keyof BrowserState)[]) {
      const field = this.#fields.get(key);
      if (field) field.value = state[key];
      else {
        this.#fields.set(key, new Field(state[key]));
        added = true;
      }
    }
    // A field the new state leaves out reads as missing, as it would on the plain object.
    for (const [key, field] of this.#fields) if (!(key in state)) field.value = undefined;
    if (added) this.#added++;
  }

  #setTabs(tabs: TabSnapshot[]): void {
    if (tabs === this.#tabList) return;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to this call
    const open = new Set<TabId>();
    for (const tab of tabs) {
      open.add(tab.id);
      const field = this.#tabs.get(tab.id);
      if (field) field.value = tab;
      else this.#tabs.set(tab.id, new Field<TabSnapshot | undefined>(tab));
    }
    // A closed tab's signal stays, emptied, so a row that reads it while it leaves, or comes back with the same id,
    // keeps reading the signal that gets its updates. The closed ones are dropped once there are many of them.
    const closed = this.#tabs.size - open.size;
    for (const [id, field] of this.#tabs) {
      if (open.has(id)) continue;
      if (closed > 1000) this.#tabs.delete(id);
      else field.value = undefined;
    }
    this.#tabList = tabs;
  }
}
