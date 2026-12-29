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

/** A newly dropped extension goes first, so it is in sight even when the row has room for a single one. */
export function pinExtensionFirst(pins: readonly string[], id: string): string[] {
  return [id, ...pins.filter((pin) => pin !== id)];
}

/** The last of the free slots opens the pins that do not fit; a single slot goes to the first pin instead. */
export function splitExtensionPins<T>(pins: readonly T[], slots: number): { shown: T[]; overflow: T[] } {
  if (pins.length <= slots) return { shown: [...pins], overflow: [] };
  if (slots <= 1) return { shown: pins.slice(0, 1), overflow: [] };
  return { shown: pins.slice(0, slots - 1), overflow: pins.slice(slots - 1) };
}
