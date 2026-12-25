import { MAX_LINK_HINTS, hintLabels } from '../shared/link-hints.js';

interface Point {
  x: number;
  y: number;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// Every box and point is in the coordinates of the top document.
interface Frame {
  document: Document;
  origin(): Point;
  clip(): Box;
  hit(x: number, y: number): Element | null;
}

interface Target {
  element: Element;
  frame: Frame;
}

interface Spot {
  box: Box;
  point: Point;
}

const ROLES = [
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'option',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem',
  'combobox',
  'textbox',
  'searchbox',
  'slider',
];
const CLICKABLE = [
  'a[href]',
  'button:enabled',
  'input:enabled:not([type="hidden" i])',
  'select:enabled',
  'textarea:enabled',
  'summary',
  'label',
  '[contenteditable]:not([contenteditable="false" i])',
  '[onclick]:not(html, body)',
  ...ROLES.map((role) => `[role="${role}" i]`),
].join(',');
const MIN_SIZE = 3;
const PROBES = [
  [0.5, 0.5],
  [0.15, 0.2],
  [0.85, 0.2],
  [0.15, 0.8],
  [0.85, 0.8],
];
const STYLE = `
  span {
    position: absolute;
    padding: 0 0.35em;
    border: 1px solid rgb(255 255 255 / 0.7);
    border-radius: 0.35em;
    background: #1b1c1f;
    box-shadow: 0 1px 4px rgb(0 0 0 / 0.45);
    color: #fff;
    font: 700 1em/1.45 system-ui, sans-serif;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    white-space: nowrap;
  }
  span[hidden] { display: none; }
  i { font-style: normal; opacity: 0.45; }
`;

let targets: Target[] = [];
let corners: Point[] = [];
let host: HTMLElement | null = null;
let tags: { label: string; tag: HTMLElement }[] = [];
let blurred: HTMLElement | null = null;
let listeners: AbortController | null = null;
let closing: PromiseWithResolvers<void> | null = null;

function parentOf(element: Element): Element | null {
  const root = element.getRootNode();
  return element.assignedSlot ?? element.parentElement ?? ((root as Partial<ShadowRoot>).host || null);
}

function deepHit(document: Document, x: number, y: number): Element | null {
  let found = document.elementFromPoint(x, y);
  while (found?.shadowRoot) {
    const inner = found.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === found) break;
    found = inner;
  }
  return found;
}

function intersect(a: Box, b: Box): Box {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

const topFrame: Frame = {
  document,
  origin: () => ({ x: 0, y: 0 }),
  clip: () => {
    const { offsetLeft, offsetTop, width, height } = visualViewport!;
    return { left: offsetLeft, top: offsetTop, right: offsetLeft + width, bottom: offsetTop + height };
  },
  hit: (x, y) => deepHit(document, x, y),
};

// Null for a frame of another site, and for a scaled one, whose inner coordinates do not match the page.
function childFrame(element: HTMLIFrameElement, parent: Frame): Frame | null {
  const inner = element.contentDocument;
  if (!inner || Math.abs(element.getBoundingClientRect().width - element.offsetWidth) > 1) return null;
  const origin = () => {
    const outer = parent.origin();
    const rect = element.getBoundingClientRect();
    const { paddingLeft, paddingTop } = getComputedStyle(element);
    return {
      x: outer.x + rect.left + element.clientLeft + parseFloat(paddingLeft),
      y: outer.y + rect.top + element.clientTop + parseFloat(paddingTop),
    };
  };
  return {
    document: inner,
    origin,
    clip: () => {
      const { x, y } = origin();
      const { clientWidth, clientHeight } = inner.documentElement;
      return intersect(parent.clip(), { left: x, top: y, right: x + clientWidth, bottom: y + clientHeight });
    },
    hit: (x, y) => {
      if (parent.hit(x, y) !== element) return null;
      const outer = origin();
      return deepHit(inner, x - outer.x, y - outer.y);
    },
  };
}

function cornerOf({ element, frame }: Target): Point {
  const { left, top } = element.getBoundingClientRect();
  const { x, y } = frame.origin();
  return { x: left + x, y: top + y };
}

function boxesOf({ element, frame }: Target): Box[] {
  const { x, y } = frame.origin();
  const clip = frame.clip();
  return [...element.getClientRects()]
    .map((rect) =>
      intersect(clip, { left: rect.left + x, top: rect.top + y, right: rect.right + x, bottom: rect.bottom + y }),
    )
    .filter((box) => box.right - box.left >= MIN_SIZE && box.bottom - box.top >= MIN_SIZE);
}

// A point where a click reaches this element itself, not something over it or a smaller target inside it.
function spotOf(target: Target, isTarget: (element: Element) => boolean): Spot | null {
  for (const box of boxesOf(target)) {
    for (const [across, down] of PROBES) {
      const point = {
        x: box.left + (box.right - box.left) * across,
        y: box.top + (box.bottom - box.top) * down,
      };
      let found = target.frame.hit(point.x, point.y);
      while (found && !isTarget(found)) found = parentOf(found);
      if (found === target.element) return { box, point };
    }
  }
  return null;
}

function hasOwnPointer(element: Element): boolean {
  if (getComputedStyle(element).cursor !== 'pointer') return false;
  const parent = parentOf(element);
  return !parent || getComputedStyle(parent).cursor !== 'pointer';
}

function collect(root: Document | ShadowRoot, frame: Frame, found: Target[], frames: Frame[]): void {
  for (const element of root.querySelectorAll('*')) {
    // Field names of a form shadow its properties, and a form is never clicked itself.
    if (element.localName === 'form') continue;
    if (element.shadowRoot) collect(element.shadowRoot, frame, found, frames);
    const target = { element, frame };
    if (element.localName === 'iframe') {
      const child = boxesOf(target).length > 0 ? childFrame(element as HTMLIFrameElement, frame) : null;
      if (child) {
        frames.push(child);
        collect(child.document, child, found, frames);
      }
    } else if (boxesOf(target).length > 0 && (element.matches(CLICKABLE) || hasOwnPointer(element))) found.push(target);
  }
}

// An input method would take the letters first while a text field has the focus.
function leaveTextField(): void {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  if (!(active instanceof HTMLElement)) return;
  if (!active.isContentEditable && !active.matches('input,textarea,iframe')) return;
  active.blur();
  blurred = active;
}

function draw(spots: Spot[], scale: number): void {
  host = document.createElementNS('http://www.w3.org/1999/xhtml', 'div') as HTMLElement;
  host.ariaHidden = 'true';
  host.popover = 'manual';
  const size = 12 / (scale * visualViewport!.scale);
  for (const [name, value] of Object.entries({
    all: 'initial',
    display: 'block',
    position: 'fixed',
    inset: '0',
    direction: 'ltr',
    'font-size': `${size}px`,
    'pointer-events': 'none',
  }))
    host.style.setProperty(name, value, 'important');
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLE);
  shadow.adoptedStyleSheets = [sheet];
  document.documentElement.append(host);
  // The top layer keeps the labels above open dialogs and full screen elements.
  host.showPopover();
  const origin = host.getBoundingClientRect();
  const clip = topFrame.clip();
  tags = hintLabels(spots.length).map((label, index) => {
    const { box } = spots[index];
    const tag = document.createElementNS('http://www.w3.org/1999/xhtml', 'span') as HTMLElement;
    const left = Math.min(box.left - size / 3, clip.right - size * (label.length + 1));
    const top = Math.min(box.top - size / 3, clip.bottom - size * 1.7);
    tag.style.left = `${Math.max(clip.left, left) - origin.left}px`;
    tag.style.top = `${Math.max(clip.top, top) - origin.top}px`;
    tag.textContent = label;
    return { label, tag };
  });
  shadow.append(...tags.map(({ tag }) => tag));
}

function watch(frames: Frame[]): void {
  listeners = new AbortController();
  const options = { capture: true, passive: true, signal: listeners.signal };
  const close = () => hide();
  // A page that has just loaded or scrolled still reports it after the labels are drawn in the right places.
  const closeIfMoved = () => {
    const moved = targets.some((target, index) => {
      const { x, y } = cornerOf(target);
      return Math.hypot(x - corners[index].x, y - corners[index].y) > 1;
    });
    if (moved) hide();
  };
  visualViewport!.addEventListener('resize', closeIfMoved, options);
  visualViewport!.addEventListener('scroll', closeIfMoved, options);
  for (const frame of [topFrame, ...frames]) {
    const view = frame.document.defaultView;
    for (const type of ['pointerdown', 'wheel']) view?.addEventListener(type, close, options);
    for (const type of ['scroll', 'resize']) view?.addEventListener(type, closeIfMoved, options);
  }
}

export function show(scale: number): number {
  hide();
  leaveTextField();
  const candidates: Target[] = [];
  const frames: Frame[] = [];
  collect(document, topFrame, candidates, frames);
  const elements = new Set(candidates.map(({ element }) => element));
  const reachable = new Map<Element, { target: Target; spot: Spot }>();
  for (const target of candidates) {
    const spot = spotOf(target, (element) => elements.has(element));
    if (spot) reachable.set(target.element, { target, spot });
  }
  const shown = [...reachable.values()]
    .filter(({ target: { element } }) => {
      if (element.localName !== 'label') return true;
      const { control } = element as HTMLLabelElement;
      return control && !reachable.has(control);
    })
    .slice(0, MAX_LINK_HINTS);
  targets = shown.map(({ target }) => target);
  corners = targets.map(cornerOf);
  closing = Promise.withResolvers();
  if (targets.length === 0) {
    hide();
    return 0;
  }
  draw(
    shown.map(({ spot }) => spot),
    scale,
  );
  watch(frames);
  return targets.length;
}

export function closed(): Promise<void> | undefined {
  return closing?.promise;
}

export function type(typed: string): void {
  for (const { label, tag } of tags) {
    tag.hidden = !label.startsWith(typed);
    const done = document.createElementNS('http://www.w3.org/1999/xhtml', 'i');
    done.textContent = typed;
    tag.replaceChildren(done, label.slice(typed.length));
  }
}

export function hide(): void {
  listeners?.abort();
  listeners = null;
  host?.remove();
  host = null;
  targets = [];
  corners = [];
  tags = [];
  if (blurred?.isConnected && document.activeElement === document.body) blurred.focus({ preventScroll: true });
  blurred = null;
  closing?.resolve();
  closing = null;
}

// The page may have changed since the labels were drawn, so the point is looked up again.
export function pick(index: number): Point | null {
  const target = host?.isConnected ? targets[index] : undefined;
  const elements = new Set(targets.map(({ element }) => element));
  const spot = target?.element.isConnected ? spotOf(target, (element) => elements.has(element)) : null;
  if (spot) blurred = null;
  hide();
  if (!spot) return null;
  const { offsetLeft, offsetTop, scale } = visualViewport!;
  return { x: (spot.point.x - offsetLeft) * scale, y: (spot.point.y - offsetTop) * scale };
}
