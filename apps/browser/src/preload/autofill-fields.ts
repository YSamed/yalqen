import { autofillField } from '../shared/autofill.js';
import { isOneTimeCodeField } from '../shared/one-time-code.js';

export type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export function control(value: unknown): value is Control {
  return (
    value instanceof HTMLInputElement || value instanceof HTMLTextAreaElement || value instanceof HTMLSelectElement
  );
}

export function editable(input: Control): boolean {
  return (
    input.isConnected &&
    !input.disabled &&
    !('readOnly' in input && input.readOnly) &&
    (!(input instanceof HTMLInputElement) ||
      ['text', 'email', 'tel', 'number', 'month', 'search'].includes(input.type)) &&
    input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  );
}

export function fillableFields(target: Control): Control[] {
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

export function valueFor(input: Control, field: string, values: Record<string, string>): string | null {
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

export function codeField(input: Control): input is HTMLInputElement {
  return input instanceof HTMLInputElement && editable(input) && isOneTimeCodeField(input);
}

export function codeBoxes(input: HTMLInputElement, length: number): HTMLInputElement[] {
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
