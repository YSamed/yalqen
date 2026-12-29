import { ipcRenderer } from 'electron';
import {
  autofillField,
  autofillValues,
  type AutofillAvailability,
  type AutofillData,
  type AutofillKind,
} from '../shared/autofill.js';
import type { OneTimeCodeAvailability } from '../shared/one-time-code.js';
import { PageChannel } from '../shared/types.js';
import {
  codeBoxes,
  codeField,
  codeGroup,
  control,
  editable,
  fillableFields,
  setValue,
  valueFor,
  type Control,
} from './autofill-fields.js';
import { anchorOf, pickerIsOpen, setupPickerKeys, withPicker, type PickerAnchor } from './field-picker.js';
import { createPickerButton, placePickerButton, setPickerIcon, type PickerIcon } from './picker-button.js';

interface Offer {
  mode: 'record' | 'code';
  label: string;
  icon: PickerIcon;
}

interface FillRequest {
  input: Control;
  anchor: PickerAnchor;
  host: HTMLElement;
  // False once the user moved to another field or page while the picker was open.
  unchanged: () => boolean;
}

async function codeOffer(input: Control): Promise<Offer | null> {
  const code = (await ipcRenderer.invoke(PageChannel.oneTimeCodeAvailable)) as OneTimeCodeAvailability;
  return code.available && codeField(input) ? { mode: 'code', label: code.label, icon: 'mail' } : null;
}

async function recordOffer(input: Control, kind: AutofillKind): Promise<Offer | null> {
  const available = (await ipcRenderer.invoke(PageChannel.autofillAvailable)) as AutofillAvailability;
  if (!available[kind] || !editable(input)) return null;
  return kind === 'card'
    ? { mode: 'record', label: available.cardLabel, icon: 'card' }
    : { mode: 'record', label: available.addressLabel, icon: 'home' };
}

function offerFor(input: Control): Promise<Offer | null> | null {
  const field = autofillField(input.autocomplete);
  if (field) return editable(input) ? recordOffer(input, field.kind) : null;
  return codeField(input) ? codeOffer(input) : null;
}

async function fillCode({ input, anchor, host, unchanged }: FillRequest): Promise<void> {
  if (!codeField(input)) return;
  const code = (await withPicker(() => ipcRenderer.invoke(PageChannel.chooseOneTimeCode, anchor), [input, host])) as
    string | null;
  if (typeof code !== 'string' || !/^\d{4,8}$/.test(code) || !unchanged() || !codeField(input)) return;
  const boxes = codeBoxes(input, code.length);
  if (boxes.length === 1) {
    if (input.maxLength < 0 || input.maxLength >= code.length) setValue(input, code);
  } else boxes.forEach((box, index) => setValue(box, code[index]));
}

async function fillRecord({ input, anchor, host, unchanged }: FillRequest): Promise<void> {
  const description = autofillField(input.autocomplete);
  const entries = fillableFields(input).map((input) => ({
    input,
    value: input.value,
    autocomplete: input.autocomplete,
    form: input.form,
  }));
  if (!description || !entries.length) return;
  const record = (await withPicker(
    () => ipcRenderer.invoke(PageChannel.chooseAutofill, description.kind, anchor),
    [...entries.map((entry) => entry.input), host],
  )) as AutofillData | null;
  const current = fillableFields(input);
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
    const value = valueFor(entry.input, autofillField(entry.autocomplete)!.field, values);
    if (value !== null) setValue(entry.input, value);
  }
}

export function setupAutofill(): void {
  if (window !== window.top || !['https:', 'http:'].includes(location.protocol)) return;
  let host: HTMLElement | null = null,
    button: HTMLButtonElement | null = null,
    target: Control | null = null;
  let generation = 0,
    picking = false,
    mode: Offer['mode'] = 'record';
  // Without the target, scrolling cannot bring the button back.
  const hide = () => {
    target = null;
    if (host) placePickerButton(host, null);
  };
  const position = () => {
    if (!host) return;
    // Beside the last box of a split code, not over the second one.
    const end = mode === 'code' && target instanceof HTMLInputElement ? codeGroup(target).at(-1) : undefined;
    placePickerButton(host, target && editable(target) ? (end ?? target) : null);
  };
  const pick = async (input: Control, focus = false) => {
    if (picking || pickerIsOpen()) return;
    const run = generation,
      url = location.href;
    picking = true;
    if (button) button.ariaDisabled = 'true';
    try {
      await (mode === 'code' ? fillCode : fillRecord)({
        input,
        anchor: anchorOf(input, focus),
        host: host!,
        unchanged: () => generation === run && location.href === url,
      });
    } catch {
    } finally {
      picking = false;
      if (button) button.ariaDisabled = null;
      position();
    }
  };
  const show = (input: Control, offer: Offer) => {
    target = input;
    mode = offer.mode;
    if (!host) {
      ({ host, button } = createPickerButton(() => target && void pick(target, true), position));
      host.dataset.yalqenAutofill = '';
    }
    setPickerIcon(button!, offer.icon);
    button!.ariaLabel = offer.label;
    button!.title = offer.label;
    position();
  };
  setupPickerKeys();
  const shown = (event: Event) =>
    event.isTrusted && target !== null && event.target === target && host?.hidden === false;
  document.addEventListener(
    'click',
    (event) => {
      if (shown(event) && mode === 'record' && event.button === 0 && !target!.value) void pick(target!);
    },
    { capture: true },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'ArrowDown' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!shown(event) || pickerIsOpen() || picking) return;
      event.preventDefault();
      void pick(target!);
    },
    { capture: true },
  );
  document.addEventListener(
    'focusin',
    async (event) => {
      if (host && event.target === host) return;
      // The list hands the focus back to the field right before its answer arrives.
      if (picking && event.target === target) return;
      const run = ++generation;
      const input = event.target;
      const offering = control(input) ? offerFor(input) : null;
      if (!offering) return hide();
      try {
        const offer = await offering;
        if (run !== generation) return;
        if (offer) show(input as Control, offer);
        else hide();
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
