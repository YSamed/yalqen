import { fieldBox, isPainted } from './field-picker.js';

const PICKER_ICONS = {
  key: 'M3 8a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0zM8 8h5.5M11.5 8v2M13.5 8v2',
  sparkle: 'M8 2.5c.4 2.9 2.6 5.1 5.5 5.5-2.9.4-5.1 2.6-5.5 5.5-.4-2.9-2.6-5.1-5.5-5.5 2.9-.4 5.1-2.6 5.5-5.5z',
  card: 'M2 4h12v8H2zM2 6.75h12M4.5 9.75h2.5',
  home: 'M2 7 8 2l6 5M4 6v7h8V6M6.5 13V9h3v4',
  mail: 'M2.5 4h11v8h-11zM2.5 4.5 8 8.5l5.5-4',
};
export type PickerIcon = keyof typeof PICKER_ICONS;

const SIZE = 28;
const INSET = 4;

// The host takes the color of the text next to it, so the icon is readable on any page, light or dark.
const STYLES = `
  button {
    all: initial;
    box-sizing: border-box;
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    border-radius: 6px;
    color: color-mix(in srgb, currentColor 65%, transparent);
    cursor: pointer;
  }
  button:is(:hover, :focus-visible) {
    background: color-mix(in srgb, currentColor 16%, transparent);
    color: inherit;
  }
  button:focus-visible {
    outline: 2px solid;
    outline-offset: -2px;
  }
`;

export function setPickerIcon(button: HTMLButtonElement, icon: PickerIcon): void {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const [name, value] of Object.entries({
    width: '16',
    height: '16',
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.4',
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
  host.style.cssText = `all: initial !important; position: fixed !important; z-index: 2147483647 !important;`;
  const button = document.createElement('button');
  button.type = 'button';
  button.addEventListener('click', (event) => {
    if (event.isTrusted) pick();
  });
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLES);
  shadow.adoptedStyleSheets = [sheet];
  shadow.append(button);
  document.documentElement.append(host);
  document.addEventListener('scroll', position, { capture: true, passive: true });
  window.addEventListener('resize', position, { passive: true });
  return { host, button };
}

/** Puts the button inside the end of the field, or hides it without a field or while the field is out of view. */
export function placePickerButton(host: HTMLElement, field: Element | null): void {
  const rect = field && fieldBox(field).getBoundingClientRect();
  const style = (name: string, value: string) => host.style.setProperty(name, value, 'important');
  host.hidden = !rect || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth;
  style('display', host.hidden ? 'none' : 'block');
  if (!rect || host.hidden) return;
  // A low field gets a smaller button, so it never reaches past the edges.
  const size = Math.max(20, Math.min(SIZE, rect.height - INSET));
  const inside = rect.right - size - INSET;
  const middle = rect.top + rect.height / 2;
  // The site's own button, such as "show password", keeps its place; ours then goes next to the field.
  const under = document.elementsFromPoint(inside + size / 2, middle).find((element) => element !== host);
  const text = getComputedStyle(field!).color;
  // Code fields that draw their own digits hide the text, and in a tiny box the button would cover everything.
  const roomy = isPainted(text) && rect.width >= size * 3;
  const free = roomy && (!under || under.contains(field));
  const left = free ? inside : Math.min(rect.right + 6, innerWidth - size - INSET);
  style('width', `${size}px`);
  style('height', `${size}px`);
  style('left', `${Math.max(0, left)}px`);
  style('top', `${Math.max(0, Math.min(middle - size / 2, innerHeight - size))}px`);
  style('color', free ? text : getComputedStyle(field!.parentElement ?? field!).color);
}
