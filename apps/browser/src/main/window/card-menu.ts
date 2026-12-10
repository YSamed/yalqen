import type { KeyboardEvent, MenuItem, MenuItemConstructorOptions } from 'electron';
import type { CardMenuRow } from '../../shared/types.js';

export interface CardMenu {
  items: CardMenuRow[];
  picks: Map<number, () => void>;
}

// Native menus flip a checkbox before its click runs, so handlers read the new value from item.checked.
export function cardMenu(template: MenuItemConstructorOptions[]): CardMenu {
  const picks = new Map<number, () => void>();
  let nextId = 1;
  const rows = (items: MenuItemConstructorOptions[]): CardMenuRow[] =>
    items
      .filter((item) => item.visible !== false)
      .map((item): CardMenuRow => {
        const id = nextId++;
        const label = item.label ?? '';
        const enabled = item.enabled !== false;
        if (item.type === 'separator') return { id, label, type: 'separator', enabled };
        if (Array.isArray(item.submenu)) return { id, label, type: 'submenu', enabled, items: rows(item.submenu) };
        const type = item.type === 'checkbox' || item.type === 'radio' ? item.type : 'normal';
        const checked = item.checked === true;
        const click = item.click;
        if (click && enabled) {
          const after = type === 'checkbox' ? !checked : type === 'radio' ? true : checked;
          picks.set(id, () => click({ checked: after } as MenuItem, undefined, {} as KeyboardEvent));
        }
        return type === 'normal'
          ? { id, label, type, enabled: enabled && !!click }
          : { id, label, type, enabled, checked };
      });
  return { items: rows(template), picks };
}
