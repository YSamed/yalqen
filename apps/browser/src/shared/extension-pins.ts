/** Pinned extensions shown as their own buttons in the sidebar; more than this go behind one extensions button. */
export const SIDEBAR_EXTENSION_SLOTS = 2;
const MAX_PINS = 50;
const EXTENSION_ID = /^[a-z0-9_-]{1,64}$/;

export interface PinnedExtensionView {
  id: string;
  title: string;
  /** A data URL of the toolbar icon, with its badge dot drawn in. */
  icon: string | null;
  badge: string | null;
}

export function sanitizeExtensionPins(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const pins = value.filter((id): id is string => typeof id === 'string' && EXTENSION_ID.test(id));
  return [...new Set(pins)].slice(0, MAX_PINS);
}

export function toggleExtensionPin(pins: readonly string[], id: string): string[] {
  return pins.includes(id) ? pins.filter((pin) => pin !== id) : [...pins, id];
}

/** Up to two pins get their own buttons; with more, the first two stay and the rest open from a third button. */
export function splitExtensionPins<T>(pins: readonly T[]): { shown: T[]; overflow: T[] } {
  if (pins.length <= SIDEBAR_EXTENSION_SLOTS) return { shown: [...pins], overflow: [] };
  return { shown: pins.slice(0, SIDEBAR_EXTENSION_SLOTS), overflow: pins.slice(SIDEBAR_EXTENSION_SLOTS) };
}
