import type { Rectangle, WebContentsView } from 'electron';
import type { DeviceFrame } from '../../shared/types.js';
import { applyDeviceMetrics, applyEmulation, clearEmulation, fitDevice } from '../devtools/devices.js';
import type { Tab } from './tab.js';
import { PANE_GLIDE_MS, SPLIT_GAP, slotRect, type PaneSlot } from '../../shared/split-layout.js';

export { SPLIT_GAP, slotRect, type PaneSlot };

const GLIDE = { animate: { duration: PANE_GLIDE_MS, easing: 'ease-out' as const } };
const GLIDE_MARGIN_MS = 40;
const LAYOUT_MS = 24;

interface Glide {
  to: Rectangle;
  radius: number;
  again: { glide: boolean } | null;
}

function sameRect(a: Rectangle, b: Rectangle): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export type DevToolsSide = 'right' | 'left' | 'bottom';
export const DEVTOOLS_SIDES: readonly DevToolsSide[] = ['right', 'left', 'bottom'];

export const DEVTOOLS_MIN_WIDTH = 280;
export const DEVTOOLS_MIN_HEIGHT = 160;
const PAGE_MIN_WIDTH = 320;
const PAGE_MIN_HEIGHT = 200;

export function devToolsSplit(
  area: Rectangle,
  size: number | null,
  side: DevToolsSide = 'right',
  gap = SPLIT_GAP,
): { page: Rectangle; tools: Rectangle } {
  const vertical = side === 'bottom';
  const length = vertical ? area.height : area.width;
  const room = Math.max(0, length - gap);
  const minTools = vertical ? DEVTOOLS_MIN_HEIGHT : DEVTOOLS_MIN_WIDTH;
  const minPage = vertical ? PAGE_MIN_HEIGHT : PAGE_MIN_WIDTH;
  const most = Math.max(Math.min(minTools, Math.floor(room / 2)), room - minPage);
  const tools = Math.max(0, Math.min(Math.max(size ?? Math.round(length * 0.4), minTools), most));
  const rest = room - tools;
  if (vertical) {
    return {
      page: { x: area.x, y: area.y, width: area.width, height: rest },
      tools: { x: area.x, y: area.y + area.height - tools, width: area.width, height: tools },
    };
  }
  if (side === 'left') {
    return {
      page: { x: area.x + tools + gap, y: area.y, width: rest, height: area.height },
      tools: { x: area.x, y: area.y, width: tools, height: area.height },
    };
  }
  return {
    page: { x: area.x, y: area.y, width: rest, height: area.height },
    tools: { x: area.x + area.width - tools, y: area.y, width: tools, height: area.height },
  };
}

export function devToolsSizeAt(area: Rectangle, side: DevToolsSide, position: number, gap = SPLIT_GAP): number {
  if (side === 'bottom') return Math.round(area.y + area.height - position - gap / 2);
  if (side === 'left') return Math.round(position - area.x - gap / 2);
  return Math.round(area.x + area.width - position - gap / 2);
}

function dividerRect(page: Rectangle, tools: Rectangle, side: DevToolsSide): Rectangle {
  if (side === 'bottom') return { x: page.x, y: page.y + page.height, width: page.width, height: SPLIT_GAP };
  if (side === 'left') return { x: tools.x + tools.width, y: page.y, width: SPLIT_GAP, height: page.height };
  return { x: page.x + page.width, y: page.y, width: SPLIT_GAP, height: page.height };
}

export class PagePlacement {
  bounds: Rectangle = { x: 0, y: 0, width: 0, height: 0 };
  radius = 0;
  devToolsSide: DevToolsSide = 'right';
  devToolsSizes: Record<DevToolsSide, number | null> = { right: null, left: null, bottom: null };

  private readonly glides = new Map<WebContentsView, Glide>();

  constructor(private readonly slotOf: (tab: Tab) => PaneSlot | null = () => null) {}

  area(tab: Tab): Rectangle {
    const slot = this.slotOf(tab);
    return slot ? slotRect(this.bounds, slot) : this.bounds;
  }

  place(tab: Tab, view: WebContentsView, metricsOnly = false, glide = false): Promise<void> | null {
    const area = this.pageArea(tab);
    const running = this.glides.get(view);
    if (running) {
      const changed = running.again || tab.emulation || running.radius !== this.radius || !sameRect(running.to, area);
      if (changed) running.again = { glide };
      return null;
    }
    if (!tab.emulation) {
      view.setBorderRadius(this.radius);
      // Docked DevTools move at once, so their page does too.
      if (glide && !tab.devToolsShown) this.glide(tab, view, area);
      else view.setBounds(area);
      return null;
    }
    const frame = fitDevice(tab.emulation, area);
    view.setBorderRadius(Math.round(frame.cornerRadius * frame.scale));
    view.setBounds({
      x: area.x + frame.x,
      y: area.y + frame.y,
      width: frame.viewWidth,
      height: frame.viewHeight,
    });
    const apply = metricsOnly ? applyDeviceMetrics : applyEmulation;
    return apply(view.webContents, tab.emulation, frame.scale).catch((error: unknown) => {
      console.warn('[emulation] could not apply device overrides:', error);
    });
  }

  // Electron leaves a view clipped to half its page when a glide is replaced midway, and ends every glide by setting the
  // bounds it was started with. A change that comes during one is therefore made again once it is over.
  private glide(tab: Tab, view: WebContentsView, area: Rectangle): void {
    const from = view.getBounds();
    const shifts = from.x !== area.x || from.y !== area.y;
    if (sameRect(from, area)) return view.setBounds(area);

    const started: Glide = { to: area, radius: this.radius, again: null };
    this.glides.set(view, started);
    const alive = () => tab.view === view && !!view.webContents && !view.webContents.isDestroyed();
    if (shifts) {
      // Any layout of the window while a view shifts, its own growth included, draws the page beside the view. So the view
      // grows first, and shifts once that and whatever else changed with it is laid out. A page is not painted outside
      // the page area, so one that would grow past it grows after the shift instead.
      const grown = { ...from, width: Math.max(from.width, area.width), height: Math.max(from.height, area.height) };
      const fits = from.x + grown.width <= this.bounds.x + this.bounds.width + 1;
      if (fits && !sameRect(from, grown)) view.setBounds(grown);
      const to = fits ? area : { ...area, width: Math.min(from.width, area.width) };
      setTimeout(() => {
        if (alive()) view.setBounds(to, GLIDE);
      }, LAYOUT_MS);
      if (!fits) started.again = { glide: false };
    } else {
      view.setBounds(area, GLIDE);
    }
    setTimeout(
      () => {
        this.glides.delete(view);
        if (started.again && alive()) void this.place(tab, view, true, started.again.glide);
      },
      (shifts ? LAYOUT_MS : 0) + PANE_GLIDE_MS + GLIDE_MARGIN_MS,
    );
  }

  pageArea(tab: Tab): Rectangle {
    const area = this.area(tab);
    const tools = tab.devToolsShown ? tab.devTools : null;
    if (!tools) return area;
    const split = devToolsSplit(area, this.devToolsSizes[this.devToolsSide], this.devToolsSide);
    tools.setBorderRadius(this.radius);
    tools.setBounds(split.tools);
    return split.page;
  }

  devToolsDivider(tab: Tab): (Rectangle & { value: number; side: DevToolsSide }) | null {
    if (!tab.devToolsShown || !tab.devTools) return null;
    const area = this.area(tab);
    const side = this.devToolsSide;
    const { page, tools } = devToolsSplit(area, this.devToolsSizes[side], side);
    const length = side === 'bottom' ? area.height : area.width;
    const value = length > 0 ? Math.round(((side === 'bottom' ? tools.height : tools.width) / length) * 100) : 0;
    return {
      ...dividerRect(page, tools, side),
      value,
      side,
    };
  }

  clearDevice(tab: Tab, view: WebContentsView): Promise<void> {
    this.place(tab, view);
    return clearEmulation(view.webContents).catch((error: unknown) => {
      console.warn('[emulation] could not clear device overrides:', error);
    });
  }

  deviceFrame(tab: Tab | undefined): DeviceFrame | null {
    if (!tab?.emulation) return null;
    const area = this.area(tab);
    const frame = fitDevice(tab.emulation, area);
    return { ...frame, x: frame.x + area.x - this.bounds.x };
  }
}
