import { ipcRenderer } from 'electron';
import { accentHex, DEFAULT_ACCENT } from '../shared/accent.js';
import { PageChannel } from '../shared/types.js';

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
