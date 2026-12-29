import { tearsOff } from '../../shared/tab-tear-off';
import type { TooltipTheme } from '../../shared/tooltip';
import type { AnchorRect, TabId, TabSnapshot, UiAction } from '../../shared/types';

export type DragGroup = 'pinned' | 'listed';
export type SplitSide = 'left' | 'right';

export interface TabDragHost {
  tabs(): TabSnapshot[];
  pinned(): TabSnapshot[];
  orderKey(): string;
  isShown(id: TabId): boolean;
  groupOf(id: TabId): TabSnapshot['group'];
  canNestFolder(name: string, target: string): boolean;
  canPlaceFolder(name: string, target: string): boolean;
  pageRect?(): DOMRect | undefined;
  /** Where the dragged tab would open beside the page; `dropped` once it was let go there. */
  onSplitDrop?(side: SplitSide | null, id: TabId, dropped: boolean): void;
  /** Where that pane is, for the tab to land in. */
  splitDropRect?(): DOMRect | undefined;
  theme(): TooltipTheme;
  send(action: UiAction): void;
}

interface Press {
  id: TabId;
  group: DragGroup;
  list: HTMLElement;
  item: HTMLElement;
  x: number;
  y: number;
  scrollTop: number;
  home: DOMRect;
  dragging: boolean;
  cancelled: boolean;
}

const DRAG_THRESHOLD = 4;
const SCROLL_EDGE = 28;
const SCROLL_STEP = 8;
// A row dragged a little past the sidebar is still being reordered, so the page's outer strips do not split.
const SPLIT_MARGIN = 0.1;
// How far past the sidebar's edge a row comes loose from the list.
const CARRY_DISTANCE = 12;
const CARRIED_MAX_WIDTH = 220;
const REST_MS = 80;
const REST_DISTANCE = 36;

// Pointer dragging of tab rows and folders in the sidebar: reorder, drop into a folder, nest folders, split the page.
export class TabDrag {
  lists: HTMLElement | undefined = $state();
  dragId: TabId | null = $state(null);
  group: DragGroup | null = $state(null);
  offset = $state({ x: 0, y: 0 });
  dropIndex: number | null = $state(null);
  dropFolder: string | null = $state(null);
  folderSlot: { target: string; after: boolean } | null = $state(null);
  dropPinRoot = $state(false);
  dropRow: number | null = $state(null);
  returningId: TabId | null = $state(null);
  carried = $state(false);
  tearing = $state(false);
  #settleOrder: string | null = $state(null);
  #press: Press | null = null;
  #folderPress: { name: string; x: number; y: number; dragging: boolean } | null = null;
  #pointer = { x: 0, y: 0 };
  #splitSide: SplitSide | null = null;
  #splitWanted: SplitSide | null = null;
  #splitTimer = 0;
  #rows: { id: TabId; top: number; bottom: number }[] = [];
  #from = -1;
  #scrollFrame = 0;
  #settleTimer = 0;
  #returnTimer = 0;
  #host: TabDragHost;

  constructor(host: TabDragHost) {
    this.#host = host;
    $effect(() => {
      if (this.#settleOrder !== null && this.#settleOrder !== host.orderKey()) this.#reset();
    });
  }

  get dragging(): boolean {
    return this.#press?.dragging ?? false;
  }

  style(id: TabId): string | undefined {
    if (id !== this.dragId) {
      const shift = this.#shift(id);
      return shift ? `translateY(${shift}px)` : undefined;
    }
    return this.#settleOrder === null || this.#settleOrder === this.#host.orderKey()
      ? `translate(${this.offset.x}px, ${this.offset.y}px)`
      : undefined;
  }

  // Rows between the dragged row and its slot step aside by one row, so the list shows the new order live.
  #shift(id: TabId): number {
    const slot = this.dropRow;
    const from = this.#from;
    if (slot === null || from < 0 || this.group !== 'listed') return 0;
    const index = this.#rows.findIndex((row) => row.id === id);
    if (index < 0) return 0;
    const step = this.#rows.length > 1 ? this.#rows[1].top - this.#rows[0].top : 0;
    if (from < slot && index > from && index < slot) return -step;
    if (slot <= from && index >= slot && index < from) return step;
    return 0;
  }

  pressTab(event: PointerEvent & { currentTarget: HTMLElement }, id: TabId, group: DragGroup): void {
    if (event.button !== 0 || !event.isPrimary || !this.lists || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (this.#settleOrder !== null) this.#reset();
    this.#press = {
      id,
      group,
      list: event.currentTarget.parentElement!,
      item: event.currentTarget,
      x: event.clientX,
      y: event.clientY,
      scrollTop: this.lists.scrollTop,
      home: event.currentTarget.getBoundingClientRect(),
      dragging: false,
      cancelled: false,
    };
  }

  pressFolder(event: PointerEvent, name: string): void {
    if (event.button !== 0 || !event.isPrimary || event.ctrlKey || event.metaKey || event.shiftKey) return;
    this.#folderPress = { name, x: event.clientX, y: event.clientY, dragging: false };
  }

  move(event: PointerEvent): void {
    if (this.#folderPress) {
      this.#moveFolder(event);
      return;
    }
    const press = this.#press;
    if (!press || press.cancelled || !event.isPrimary) return;
    this.#pointer = { x: event.clientX, y: event.clientY };
    if (!press.dragging) {
      if (Math.hypot(this.#pointer.x - press.x, this.#pointer.y - press.y) < DRAG_THRESHOLD) return;
      press.dragging = true;
      this.dragId = press.id;
      this.group = press.group;
      this.#captureRows(press);
    }
    this.#track();
    if (this.#scrollSpeed() !== 0 && !this.#scrollFrame) this.#scrollFrame = requestAnimationFrame(this.#autoScroll);
  }

  release(event: PointerEvent): void {
    if (this.#folderPress) {
      this.#finishFolder();
      return;
    }
    const press = this.#press;
    if (!press || !event.isPrimary) return;
    if (press.dragging) {
      suppressNextClick();
      if (
        !press.cancelled &&
        tearsOff({ x: event.clientX, y: event.clientY }, { width: innerWidth, height: innerHeight })
      ) {
        this.#host.send({ type: 'move-tab-to-new-window', id: press.id, x: event.screenX, y: event.screenY });
        this.end();
        return;
      }
      // A quick drop counts even when the preview was still waiting for the pointer to slow down.
      const side = press.cancelled ? null : this.#splitSideAt();
      if (side) {
        clearTimeout(this.#splitTimer);
        this.#setCarried(false, this.#host.splitDropRect?.(), true);
        this.#host.send({ type: 'split-tab', id: press.id, side });
        this.#splitSide = null;
        this.#host.onSplitDrop?.(side, press.id, true);
        this.end();
        return;
      }
      if (!press.cancelled && (this.dropFolder || this.dropPinRoot)) {
        this.#host.send({ type: 'move-tab-to-group', id: press.id, name: this.dropFolder });
        this.end();
        return;
      }
      if (!press.cancelled && (press.group === 'listed' ? this.#commitRow(press) : this.#commitMove(press))) {
        this.#settle();
        return;
      }
      this.#setCarried(false, press.home);
      this.#returnHome(press.id);
    }
    this.end();
  }

  // Escape: returns false when no drag was in progress, so the caller can use the key itself.
  escape(): boolean {
    if (this.#folderPress) {
      this.#cancelFolder();
      return true;
    }
    if (!this.#press?.dragging) return false;
    this.#press.cancelled = true;
    this.#setCarried(false, this.#press.home);
    this.#reset();
    return true;
  }

  end(): void {
    this.#cancelFolder();
    this.#press = null;
    this.#reset();
  }

  #moveFolder(event: PointerEvent): void {
    const press = this.#folderPress;
    if (!press || !event.isPrimary) return;
    this.#pointer = { x: event.clientX, y: event.clientY };
    if (!press.dragging && Math.hypot(this.#pointer.x - press.x, this.#pointer.y - press.y) < DRAG_THRESHOLD) return;
    press.dragging = true;
    const heading = this.#folderDropAt();
    const target = heading?.dataset.folder;
    const rect = heading?.getBoundingClientRect();
    const middle = !!rect && inMiddle((this.#pointer.y - rect.top) / rect.height);
    this.dropFolder = target && middle && this.#host.canNestFolder(press.name, target) ? target : null;
    this.folderSlot = this.dropFolder ? null : this.#folderSlotAt(press.name);
  }

  // The top half of a folder card places the folder before it; the bottom half after it, or before its first subfolder.
  #folderSlotAt(name: string): { target: string; after: boolean } | null {
    const card = document
      .elementsFromPoint(this.#pointer.x, this.#pointer.y)
      .map((element) => (element as HTMLElement).closest<HTMLElement>('[data-folder-card]'))
      .find((element) => element !== null);
    if (!card) return null;
    const rect = card.getBoundingClientRect();
    const next = card.nextElementSibling as HTMLElement | null;
    let target = card.dataset.folderCard!,
      after = this.#pointer.y >= rect.top + rect.height / 2;
    if (after && next?.dataset.folderParent === target) [target, after] = [next.dataset.folderCard!, false];
    return this.#host.canPlaceFolder(name, target) ? { target, after } : null;
  }

  #finishFolder(): void {
    const press = this.#folderPress;
    if (press?.dragging) {
      suppressNextClick();
      if (this.dropFolder) this.#host.send({ type: 'move-tab-group', name: press.name, parent: this.dropFolder });
      else if (this.folderSlot) this.#host.send({ type: 'reorder-tab-group', name: press.name, ...this.folderSlot });
    }
    this.#cancelFolder();
  }

  #cancelFolder(): void {
    this.#folderPress = null;
    this.dropFolder = null;
    this.folderSlot = null;
  }

  #folderDropAt(): HTMLElement | undefined {
    return document
      .elementsFromPoint(this.#pointer.x, this.#pointer.y)
      .find(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          (element.hasAttribute('data-folder') || element.hasAttribute('data-pin-root')),
      );
  }

  #captureRows(press: Press): void {
    const scroll = this.lists?.scrollTop ?? 0;
    this.#rows =
      press.group === 'listed'
        ? [...press.list.querySelectorAll<HTMLElement>(':scope > [data-tab-id]')].map((item) => {
            const rect = item.getBoundingClientRect();
            return { id: item.dataset.tabId!, top: rect.top + scroll, bottom: rect.bottom + scroll };
          })
        : [];
    this.#from = this.#rows.findIndex((row) => row.id === press.id);
  }

  #rowSlotAt(): number | null {
    if (this.#from < 0) return null;
    const y = this.#pointer.y + (this.lists?.scrollTop ?? 0);
    const index = this.#rows.findIndex((row) => y < (row.top + row.bottom) / 2);
    const slot = index < 0 ? this.#rows.length : index;
    return slot === this.#from || slot === this.#from + 1 ? null : slot;
  }

  #commitRow(press: Press): boolean {
    const slot = this.dropRow;
    if (slot === null) return false;
    const after = slot >= this.#rows.length;
    const target = this.#rows[after ? this.#rows.length - 1 : slot];
    if (!target || target.id === press.id) return false;
    this.#host.send({ type: 'move-row', id: press.id, target: target.id, after });
    return true;
  }

  #splitSideAt(): SplitSide | null {
    const page = this.#host.pageRect?.();
    const { x, y } = this.#pointer;
    if (!this.#press || this.#host.isShown(this.#press.id) || !page) return null;
    const margin = page.width * SPLIT_MARGIN;
    if (x < page.left + margin || x > page.right - margin || y < page.top || y > page.bottom) return null;
    return x < page.left + page.width / 2 ? 'left' : 'right';
  }

  // The page makes room only once the pointer slows down, or a tab on its way to the right would first push it left.
  #aimSplit(next: SplitSide | null, id: TabId): void {
    if (next === this.#splitWanted) return;
    this.#splitWanted = next;
    clearTimeout(this.#splitTimer);
    if (next === null || next === this.#splitSide) this.#setSplitSide(next, id);
    else this.#awaitRest(next, id);
  }

  #awaitRest(side: SplitSide, id: TabId): void {
    const { x, y } = this.#pointer;
    this.#splitTimer = window.setTimeout(() => {
      if (Math.hypot(this.#pointer.x - x, this.#pointer.y - y) > REST_DISTANCE) this.#awaitRest(side, id);
      else this.#setSplitSide(side, id);
    }, REST_MS);
  }

  #setSplitSide(next: SplitSide | null, id: TabId = ''): void {
    if (next === this.#splitSide) return;
    this.#splitSide = next;
    this.#host.send({ type: 'preview-split', id: next ? id : null, side: next ?? 'right' });
    this.#host.onSplitDrop?.(next, id, false);
  }

  // Past the sidebar the interface cannot draw over the page, so the main process shows the tab under the cursor.
  #leavesList(bounds: DOMRect): boolean {
    const { x, y } = this.#pointer;
    return x < bounds.left - CARRY_DISTANCE || x > bounds.right + CARRY_DISTANCE || y < 0 || y >= innerHeight;
  }

  #setCarried(next: boolean, to?: DOMRect, opens = false): void {
    const press = this.#press;
    if (next === this.carried || !press) return;
    this.carried = next;
    if (!next) {
      this.#host.send({ type: 'settle-tab', to: to ? plainRect(to) : null, opens });
      return;
    }
    // The row as it is drawn now, which is where the pointer lifts it from.
    const row = plainRect(press.item.getBoundingClientRect());
    row.width = Math.min(row.width, CARRIED_MAX_WIDTH);
    const grab = {
      x: Math.min(Math.max(press.x - press.home.left, 0), row.width - 16),
      y: Math.min(Math.max(press.y - press.home.top, 0), row.height),
    };
    this.#host.send({ type: 'carry-tab', id: press.id, row, grab, theme: this.#host.theme() });
  }

  #setTearing(next: boolean): void {
    if (next === this.tearing) return;
    this.tearing = next;
    this.#host.send({ type: 'preview-tear-off', id: next ? (this.#press?.id ?? null) : null });
  }

  #track(): void {
    const press = this.#press;
    const lists = this.lists;
    if (!press || !lists) return;
    const horizontal = press.group === 'pinned';
    const bounds = lists.getBoundingClientRect();
    const scrolled = lists.scrollTop - press.scrollTop;
    const content = lists.lastElementChild?.getBoundingClientRect();
    const homeTop = press.home.top - bounds.top + press.scrollTop;
    const contentHeight = (content?.bottom ?? bounds.bottom) - bounds.top + lists.scrollTop;
    const minY = -homeTop;
    const maxY = contentHeight - press.home.height - homeTop;
    const minX = bounds.left - press.home.left;
    const maxX = bounds.right - press.home.right;
    if (press.cancelled) return;
    this.#setCarried(this.#leavesList(bounds));
    this.#setTearing(tearsOff(this.#pointer, { width: innerWidth, height: innerHeight }));
    // While the tab is under the cursor elsewhere, its row waits dimmed in its own place.
    this.offset = this.carried
      ? { x: 0, y: 0 }
      : {
          x: horizontal ? Math.min(Math.max(this.#pointer.x - press.x, minX), maxX) : 0,
          y: Math.min(Math.max(this.#pointer.y - press.y + scrolled, minY), maxY),
        };
    if (horizontal) this.dropIndex = this.#slotAt(press);
    else this.dropRow = this.#rowSlotAt();
    this.#aimSplit(this.#splitSideAt(), press.id);
    const folderTarget = this.carried ? undefined : this.#folderDropAt();
    const folder = folderTarget?.dataset.folder;
    this.dropFolder = folder && folder !== this.#host.groupOf(press.id) ? folder : null;
    this.dropPinRoot = folderTarget?.hasAttribute('data-pin-root') ?? false;
    if (this.carried || folder || this.dropPinRoot) {
      this.dropIndex = null;
      this.dropRow = null;
    }
  }

  #slotAt(press: Press): number | null {
    const { x, y } = this.#pointer;
    let nearest: { index: number; rect: DOMRect } | null = null;
    let nearestDistance = Infinity;
    for (const item of press.list.querySelectorAll<HTMLElement>(':scope > [data-drag-index]')) {
      const rect = item.getBoundingClientRect();
      if (item === press.item) {
        rect.x -= this.offset.x;
        rect.y -= this.offset.y;
      }
      const dx = Math.max(rect.left - x, 0, x - rect.right);
      const dy = Math.max(rect.top - y, 0, y - rect.bottom);
      const distance = Math.hypot(dx, dy);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = { index: Number(item.dataset.dragIndex), rect };
      }
    }
    if (!nearest) return null;
    const { index, rect } = nearest;
    const before = x < rect.left + rect.width / 2;
    const slot = before ? index : index + 1;
    const from = this.#host.pinned().findIndex((tab) => tab.id === press.id);
    return from < 0 || slot === from || slot === from + 1 ? null : slot;
  }

  #scrollSpeed(): number {
    const lists = this.lists;
    if (!lists || this.carried) return 0;
    const { top, bottom } = lists.getBoundingClientRect();
    if (this.#pointer.y < top + SCROLL_EDGE && lists.scrollTop > 0) return -SCROLL_STEP;
    if (this.#pointer.y > bottom - SCROLL_EDGE && lists.scrollTop + lists.clientHeight < lists.scrollHeight)
      return SCROLL_STEP;
    return 0;
  }

  #autoScroll = (): void => {
    const speed = this.#press?.dragging && !this.#press.cancelled ? this.#scrollSpeed() : 0;
    if (speed === 0 || !this.lists) {
      this.#scrollFrame = 0;
      return;
    }
    this.lists.scrollTop += speed;
    this.#track();
    this.#scrollFrame = requestAnimationFrame(this.#autoScroll);
  };

  #commitMove(press: Press): boolean {
    const group = this.#host.pinned();
    if (this.dropIndex === null || !group.some((tab) => tab.id === press.id)) return false;
    const tabs = this.#host.tabs();
    const from = tabs.findIndex((tab) => tab.id === press.id);
    const before = group[this.dropIndex];
    const target = before ? tabs.indexOf(before) : tabs.indexOf(group[group.length - 1]) + 1;
    const toIndex = target > from ? target - 1 : target;
    if (toIndex === from) return false;
    this.#host.send({ type: 'move-tab', id: press.id, toIndex });
    return true;
  }

  #settle(): void {
    this.#press = null;
    this.dropIndex = null;
    cancelAnimationFrame(this.#scrollFrame);
    this.#scrollFrame = 0;
    this.#settleOrder = this.#host.orderKey();
    clearTimeout(this.#settleTimer);
    this.#settleTimer = window.setTimeout(() => this.#reset(), 400);
  }

  #returnHome(id: TabId): void {
    this.returningId = id;
    clearTimeout(this.#returnTimer);
    this.#returnTimer = window.setTimeout(() => (this.returningId = null), 220);
  }

  #reset(): void {
    clearTimeout(this.#splitTimer);
    this.#splitWanted = null;
    this.#setSplitSide(null);
    this.#setTearing(false);
    if (this.carried) {
      this.carried = false;
      this.#host.send({ type: 'settle-tab', to: null });
    }
    this.dragId = null;
    this.group = null;
    this.dropFolder = null;
    this.dropPinRoot = false;
    this.dropIndex = null;
    this.dropRow = null;
    this.#rows = [];
    this.#from = -1;
    this.offset = { x: 0, y: 0 };
    this.#settleOrder = null;
    clearTimeout(this.#settleTimer);
    cancelAnimationFrame(this.#scrollFrame);
    this.#scrollFrame = 0;
  }
}

function plainRect({ x, y, width, height }: DOMRect): AnchorRect {
  return { x, y, width, height };
}

function inMiddle(fraction: number): boolean {
  return fraction > 0.3 && fraction < 0.7;
}

function suppressNextClick(): void {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }));
}
