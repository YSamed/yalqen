import { ipcRenderer } from 'electron';
import { PageChannel, type PickerKey } from '../shared/types.js';
import { autofillField, autofillValues, type AutofillAvailability, type AutofillData } from '../shared/autofill.js';
import { isOneTimeCodeField, type OneTimeCodeAvailability } from '../shared/one-time-code.js';
import { accentHex, DEFAULT_ACCENT } from '../shared/accent.js';

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
function control(value: unknown): value is Control {
  return (
    value instanceof HTMLInputElement || value instanceof HTMLTextAreaElement || value instanceof HTMLSelectElement
  );
}
function editable(input: Control): boolean {
  return (
    input.isConnected &&
    !input.disabled &&
    !('readOnly' in input && input.readOnly) &&
    (!(input instanceof HTMLInputElement) ||
      ['text', 'email', 'tel', 'number', 'month', 'search'].includes(input.type)) &&
    input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  );
}
function fields(target: Control): Control[] {
  const description = autofillField(target.autocomplete);
  if (!description || !editable(target)) return [];
  const all = target.form
    ? Array.from(target.form.elements).filter(control)
    : Array.from(document.querySelectorAll('input,textarea,select'))
        .filter(control)
        .filter((input) => !input.form);
  return all
    .filter((input) => {
      const field = autofillField(input.autocomplete);
      return field && field.kind === description.kind && field.section === description.section && editable(input);
    })
    .slice(0, 100);
}
function valueFor(input: Control, field: string, values: Record<string, string>): string | null {
  let value = values[field] ?? '';
  if (!value) return null;
  if (field === 'cc-exp' && input instanceof HTMLInputElement && input.type === 'month')
    value = `${values['cc-exp-year']}-${values['cc-exp-month']}`;
  if (field === 'cc-exp-year' && input instanceof HTMLInputElement && input.maxLength === 2) value = value.slice(-2);
  if (input instanceof HTMLSelectElement) {
    const match = Array.from(input.options).find(
      (option) =>
        !option.disabled &&
        (option.value.toLowerCase() === value.toLowerCase() ||
          option.textContent?.trim().toLowerCase() === value.toLowerCase() ||
          (field === 'country' && option.textContent?.trim().toLowerCase() === values['country-name']?.toLowerCase()) ||
          (field === 'cc-exp-month' && /^\d{1,2}$/.test(option.value) && +option.value === +value)),
    );
    return match?.value ?? null;
  }
  if (input.maxLength >= 0 && value.length > input.maxLength) return null;
  if (input instanceof HTMLInputElement && ['email', 'number'].includes(input.type) && /\n/.test(value)) return null;
  return value;
}
export function setValue(input: Control, value: string): void {
  const prototype =
    input instanceof HTMLInputElement
      ? HTMLInputElement.prototype
      : input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
function codeField(input: Control): input is HTMLInputElement {
  return input instanceof HTMLInputElement && editable(input) && isOneTimeCodeField(input);
}
function codeBoxes(input: HTMLInputElement, length: number): HTMLInputElement[] {
  if (input.maxLength !== 1) return [input];
  for (let root = input.parentElement, depth = 0; root && depth < 4; root = root.parentElement, depth++) {
    const boxes = Array.from(root.querySelectorAll('input')).filter(
      (box) => box.maxLength === 1 && editable(box) && box.type !== 'email',
    );
    const start = boxes.indexOf(input);
    if (start >= 0 && boxes.length - start >= length) return boxes.slice(start, start + length);
  }
  return [];
}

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

export function anchorOf(element: Element, focus = false): PickerAnchor {
  const { x, y, width, height } = element.getBoundingClientRect();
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

function setupPickerKeys(): void {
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

const PICKER_ICONS = {
  key: 'M3 8a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0zM8 8h5.5M11.5 8v2M13.5 8v2',
  sparkle: 'M8 2.5c.4 2.9 2.6 5.1 5.5 5.5-2.9.4-5.1 2.6-5.5 5.5-.4-2.9-2.6-5.1-5.5-5.5 2.9-.4 5.1-2.6 5.5-5.5z',
  card: 'M2 4h12v8H2zM2 6.75h12M4.5 9.75h2.5',
  home: 'M2 7 8 2l6 5M4 6v7h8V6M6.5 13V9h3v4',
  mail: 'M2.5 4h11v8h-11zM2.5 4.5 8 8.5l5.5-4',
};
export type PickerIcon = keyof typeof PICKER_ICONS;

let accent = accentHex(DEFAULT_ACCENT);
const styled = new Map<HTMLButtonElement, PickerIcon>();

function applyPickerStyle(button: HTMLButtonElement, icon: PickerIcon): void {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  // Opaque, because the button sits over whatever the page draws next to the field.
  const background = dark ? `color-mix(in srgb, ${accent} 18%, #1c1c1e)` : `color-mix(in srgb, ${accent} 12%, #ffffff)`;
  // Mixed toward the page tone so every accent keeps 3:1 against the tinted background (WCAG non-text contrast).
  const color = dark ? `color-mix(in srgb, ${accent} 80%, #ffffff)` : `color-mix(in srgb, ${accent} 70%, #000000)`;
  button.style.cssText = `all: initial; box-sizing: border-box; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 7px; border: 1px solid color-mix(in srgb, ${accent} 50%, transparent); background: ${background}; color: ${color}; box-shadow: 0 1px 3px rgb(0 0 0 / 0.2); cursor: pointer; outline: revert;`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const [name, value] of Object.entries({
    width: '15',
    height: '15',
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    svg.setAttribute(name, value);
  path.setAttribute('d', PICKER_ICONS[icon]);
  svg.append(path);
  button.replaceChildren(svg);
}

/** The button beside a field, in a closed shadow root. Only a real click runs `pick`, never a page script. */
export function createPickerButton(
  pick: () => void,
  position: () => void,
): { host: HTMLElement; button: HTMLButtonElement } {
  const host = document.createElement('div');
  host.style.cssText =
    'all: initial !important; position: fixed !important; z-index: 2147483647 !important; width: 28px !important; height: 28px !important;';
  const button = document.createElement('button');
  button.type = 'button';
  button.addEventListener('click', (event) => {
    if (event.isTrusted) pick();
  });
  host.attachShadow({ mode: 'closed' }).append(button);
  document.documentElement.append(host);
  document.addEventListener('scroll', position, { capture: true, passive: true });
  window.addEventListener('resize', position, { passive: true });
  return { host, button };
}

/** Puts the button at the end of the field, or hides it without a field or while the field is out of view. */
export function placePickerButton(host: HTMLElement, field: Element | null): void {
  const rect = field?.getBoundingClientRect();
  const style = (name: string, value: string) => host.style.setProperty(name, value, 'important');
  host.hidden = !rect || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth;
  style('display', host.hidden ? 'none' : 'block');
  if (!rect || host.hidden) return;
  style('left', `${Math.max(0, Math.min(rect.right + 6, innerWidth - 32))}px`);
  style('top', `${Math.max(0, Math.min(rect.top + (rect.height - 28) / 2, innerHeight - 28))}px`);
}

// The accent is read again on every show, so a changed accent reaches the next button.
export function stylePickerButton(button: HTMLButtonElement, icon: PickerIcon): void {
  styled.set(button, icon);
  applyPickerStyle(button, icon);
  void (ipcRenderer.invoke(PageChannel.pickerAccent) as Promise<unknown>)
    .then((next) => {
      if (typeof next !== 'string' || !/^#[0-9a-f]{6}$/i.test(next) || next === accent) return;
      accent = next;
      for (const [known, name] of styled) if (known.isConnected) applyPickerStyle(known, name);
    })
    .catch(() => {});
}

export function setupAutofill(): void {
  if (window !== window.top || !['https:', 'http:'].includes(location.protocol)) return;
  let host: HTMLElement | null = null,
    button: HTMLButtonElement | null = null,
    target: Control | null = null;
  let generation = 0,
    picking = false,
    mode: 'record' | 'code' = 'record';
  // Without the target, scrolling cannot bring the button back.
  const hide = () => {
    target = null;
    if (host) placePickerButton(host, null);
  };
  const position = () => {
    if (host) placePickerButton(host, target && editable(target) ? target : null);
  };
  const fillCode = async (input: Control, anchor: Element, unchanged: () => boolean) => {
    if (!codeField(input)) return;
    const code = (await withPicker(
      () => ipcRenderer.invoke(PageChannel.chooseOneTimeCode, anchorOf(anchor, anchor === button)),
      [input, host!],
    )) as string | null;
    if (typeof code !== 'string' || !/^\d{4,8}$/.test(code) || !unchanged() || !codeField(input)) return;
    const boxes = codeBoxes(input, code.length);
    if (boxes.length === 1) {
      if (input.maxLength < 0 || input.maxLength >= code.length) setValue(input, code);
    } else boxes.forEach((box, index) => setValue(box, code[index]));
  };
  const fillRecord = async (input: Control, anchor: Element, unchanged: () => boolean) => {
    const description = autofillField(input.autocomplete);
    const entries = fields(input).map((input) => ({
      input,
      value: input.value,
      autocomplete: input.autocomplete,
      form: input.form,
    }));
    if (!description || !entries.length) return;
    const record = (await withPicker(
      () => ipcRenderer.invoke(PageChannel.chooseAutofill, description.kind, anchorOf(anchor, anchor === button)),
      [...entries.map((entry) => entry.input), host!],
    )) as AutofillData | null;
    const current = fields(input);
    if (
      !record ||
      record.kind !== description.kind ||
      !unchanged() ||
      current.length !== entries.length ||
      entries.some(
        (entry, index) =>
          entry.input !== current[index] ||
          entry.input.value !== entry.value ||
          entry.input.autocomplete !== entry.autocomplete ||
          entry.input.form !== entry.form,
      )
    )
      return;
    const values = autofillValues(record, document.documentElement.lang || navigator.language);
    for (const entry of entries) {
      if (!unchanged() || entry.input.autocomplete !== entry.autocomplete || entry.input.form !== entry.form) break;
      if (entry.value || !editable(entry.input) || entry.input.value !== entry.value) continue;
      const field = autofillField(entry.autocomplete)!;
      const value = valueFor(entry.input, field.field, values);
      if (value !== null) setValue(entry.input, value);
    }
  };
  const pick = async (input: Control, anchor: Element) => {
    if (picking || pickerIsOpen()) return;
    const run = generation,
      url = location.href;
    const unchanged = () => generation === run && location.href === url;
    picking = true;
    if (button) button.ariaDisabled = 'true';
    try {
      await (mode === 'code' ? fillCode : fillRecord)(input, anchor, unchanged);
    } catch {
    } finally {
      picking = false;
      if (button) button.ariaDisabled = null;
      position();
    }
  };
  const show = (input: Control, label: string, icon: PickerIcon) => {
    target = input;
    if (!host) {
      ({ host, button } = createPickerButton(() => target && void pick(target, button!), position));
      host.dataset.yalqenAutofill = '';
    }
    stylePickerButton(button!, icon);
    button!.ariaLabel = label;
    button!.title = label;
    position();
  };
  setupPickerKeys();
  const shown = (event: Event) =>
    event.isTrusted && target !== null && event.target === target && host?.hidden === false;
  document.addEventListener(
    'click',
    (event) => {
      if (shown(event) && mode === 'record' && event.button === 0 && !target!.value) void pick(target!, target!);
    },
    { capture: true },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'ArrowDown' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!shown(event) || pickerIsOpen() || picking) return;
      event.preventDefault();
      void pick(target!, target!);
    },
    { capture: true },
  );
  document.addEventListener(
    'focusin',
    async (event) => {
      if (host && event.target === host) return;
      const run = ++generation;
      const input = event.target;
      if (control(input) && !autofillField(input.autocomplete) && codeField(input)) {
        try {
          const code = (await ipcRenderer.invoke(PageChannel.oneTimeCodeAvailable)) as OneTimeCodeAvailability;
          if (run !== generation || !codeField(input) || !code.available) {
            if (run === generation) hide();
            return;
          }
          mode = 'code';
          show(input, code.label, 'mail');
        } catch {
          hide();
        }
        return;
      }
      if (!control(input) || !editable(input) || !autofillField(input.autocomplete)) {
        hide();
        return;
      }
      const description = autofillField(input.autocomplete)!;
      try {
        const available = (await ipcRenderer.invoke(PageChannel.autofillAvailable)) as AutofillAvailability;
        if (run !== generation || !editable(input) || !available[description.kind]) {
          if (run === generation) hide();
          return;
        }
        mode = 'record';
        show(
          input,
          description.kind === 'card' ? available.cardLabel : available.addressLabel,
          description.kind === 'card' ? 'card' : 'home',
        );
      } catch {
        hide();
      }
    },
    { capture: true },
  );
  document.addEventListener(
    'focusout',
    () => {
      window.setTimeout(() => {
        if (document.activeElement !== target && document.activeElement !== host) hide();
      }, 0);
    },
    { capture: true },
  );
}
