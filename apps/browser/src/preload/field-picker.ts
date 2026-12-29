import { ipcRenderer } from 'electron';
import { PageChannel, type PickerKey } from '../shared/types.js';

const PICKER_KEYS = new Set<string>(['ArrowUp', 'ArrowDown', 'Enter', 'Escape'] satisfies PickerKey[]);

interface OpenPicker {
  // The fields this picker fills; focus or typing elsewhere means the user moved on.
  fields: readonly Element[];
  filterField: HTMLInputElement | null;
  // Enter goes to the list only after an arrow key chose a row, so a form still submits on a plain Enter.
  armed: boolean;
}
let picker: OpenPicker | null = null;

export function pickerIsOpen(): boolean {
  return picker !== null;
}

export interface PickerAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
  // A picker opened from its button takes focus, so screen readers can reach it.
  focus: boolean;
}

export const isPainted = (color: string) => !/^rgba\(.*, 0\)$|\/ 0\)$/.test(color);

function isDrawn(element: Element): boolean {
  const { boxShadow, borderBottomWidth, borderBottomColor, backgroundColor } = getComputedStyle(element);
  return (
    boxShadow !== 'none' ||
    isPainted(backgroundColor) ||
    (parseFloat(borderBottomWidth) > 0 && isPainted(borderBottomColor))
  );
}

/** What the user sees as the field: many sites draw the box on a wrapper around a bare input. */
export function fieldBox(field: Element): Element {
  const { height } = field.getBoundingClientRect();
  let box: Element | null = field;
  for (let level = 0; box && level < 4; level++, box = box.parentElement) {
    if (box.getBoundingClientRect().height > height + 24) break;
    if (box !== field && box.querySelectorAll('input:not([type="hidden"]), textarea, select').length > 1) break;
    if (isDrawn(box)) return box;
  }
  return field;
}

export function anchorOf(field: Element, focus = false): PickerAnchor {
  const { x, y, width, height } = fieldBox(field).getBoundingClientRect();
  return { x, y, width, height, focus };
}

export async function withPicker<T>(
  request: () => Promise<T>,
  fields: readonly Element[],
  filterField: HTMLInputElement | null = null,
): Promise<T> {
  const open: OpenPicker = { fields, filterField, armed: false };
  picker = open;
  try {
    return await request();
  } finally {
    if (picker === open) picker = null;
  }
}

export function setupPickerKeys(): void {
  const close = () => ipcRenderer.send(PageChannel.pickerKey, 'Escape');
  window.addEventListener(
    'keydown',
    (event) => {
      if (!picker || !event.isTrusted || !PICKER_KEYS.has(event.key)) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.key === 'Enter' && !picker.armed) {
        close();
        return;
      }
      if (event.key !== 'Enter') picker.armed = event.key !== 'Escape';
      event.preventDefault();
      event.stopImmediatePropagation();
      ipcRenderer.send(PageChannel.pickerKey, event.key);
    },
    { capture: true },
  );
  window.addEventListener(
    'input',
    (event) => {
      if (!picker || !event.isTrusted) return;
      if (picker.filterField && event.target === picker.filterField) {
        picker.armed = false;
        ipcRenderer.send(PageChannel.pickerFilter, picker.filterField.value);
      } else close();
    },
    { capture: true },
  );
  window.addEventListener(
    'focusin',
    (event) => {
      if (picker && event.isTrusted && !picker.fields.includes(event.target as Element)) close();
    },
    { capture: true },
  );
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (picker && event.isTrusted) close();
    },
    { capture: true, passive: true },
  );
  window.addEventListener(
    'scroll',
    (event) => {
      const target = event.target;
      if (picker && (target === document || picker.fields.some((field) => (target as Node).contains(field)))) close();
    },
    { capture: true, passive: true },
  );
  window.addEventListener('resize', () => picker && close(), { passive: true });
  document.addEventListener('visibilitychange', () => picker && document.hidden && close());
}
