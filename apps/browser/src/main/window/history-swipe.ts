export type HistoryDirection = 'back' | 'forward';

// Distances are scrolled pixels, so they include the system's pointer acceleration.
const ARM_DISTANCE = 100;
const DISARM_DISTANCE = 75;
const AXIS_DISTANCE = 8;
// Fingers often land with a little vertical motion, so only a clearly vertical start rules a swipe out.
const VERTICAL_START = 24;
// A short fast flick counts too, like a full swipe.
const FLICK_DISTANCE = 30;
const FLICK_SPEED = 0.5;
const SPEED_WINDOW_MS = 80;
const MAX_DRIFT = 60;
const LATE_PAGE_MS = 600;
const IDLE_MS = 160;
const COOLDOWN_MS = 650;

interface HistorySwipeHost {
  canGo(direction: HistoryDirection): boolean;
  show(direction: HistoryDirection, progress: number, armed: boolean): void;
  finish(direction: HistoryDirection, navigate: boolean): void;
}

interface Swipe {
  x: number;
  y: number;
  direction: HistoryDirection | null;
  armed: boolean;
  // The page scrolls nothing sideways under the pointer, so the swipe is free to navigate.
  free: boolean;
  lifted: boolean;
  recent: { at: number; x: number }[];
}

/**
 * Turns a sideways trackpad swipe into going back or forward. With phases the arrow follows the fingers and the swipe
 * navigates when they lift; without them it navigates as soon as it is long enough.
 */
export class HistorySwipe {
  private swipe: Swipe | null = null;
  private timer: NodeJS.Timeout | null = null;
  private locked = false;
  private navigatedAt = -Infinity;

  constructor(
    private readonly host: HistorySwipeHost,
    private readonly phases: boolean,
    private readonly now: () => number = () => performance.now(),
  ) {}

  begin(): void {
    this.cancel();
    this.swipe = { x: 0, y: 0, direction: null, armed: false, free: false, lifted: false, recent: [] };
  }

  move(x: number, y: number): void {
    const swipe = this.swipe;
    if (!swipe || swipe.lifted) return;
    swipe.x += x;
    swipe.y += Math.abs(y);
    const at = this.now();
    swipe.recent = [...swipe.recent.filter((move) => at - move.at <= SPEED_WINDOW_MS), { at, x }];
    if (!swipe.direction) {
      const distance = Math.abs(swipe.x);
      const sideways = distance >= AXIS_DISTANCE && distance >= swipe.y * 1.3;
      if (!sideways && swipe.y < VERTICAL_START) return;
      const direction = swipe.x < 0 ? 'back' : 'forward';
      if (!sideways || !this.host.canGo(direction)) {
        this.swipe = null;
        return;
      }
      swipe.direction = direction;
    }
    const distance = this.distance(swipe);
    if (swipe.y > MAX_DRIFT && swipe.y > distance) return this.cancel();
    swipe.armed = distance >= (swipe.armed ? DISARM_DISTANCE : ARM_DISTANCE);
    if (swipe.free) this.host.show(swipe.direction, Math.min(1, distance / ARM_DISTANCE), swipe.armed);
  }

  end(): void {
    const swipe = this.swipe;
    if (!swipe || swipe.lifted) return;
    if (!swipe.direction || !(swipe.armed || this.flicked(swipe))) return this.cancel();
    if (swipe.free) return this.navigate(swipe.direction);
    // A quick flick can end before the page has answered.
    swipe.lifted = true;
    this.wait(LATE_PAGE_MS);
  }

  cancel(): void {
    this.stopWaiting();
    const swipe = this.swipe;
    this.swipe = null;
    if (swipe?.direction && swipe.free) this.host.finish(swipe.direction, false);
  }

  /** The page saw a sideways scroll it does not use itself; 0 means the scroll turned vertical. */
  fromPage(x: number): void {
    if (this.phases) {
      if (!this.swipe || x === 0) return;
      this.swipe.free = true;
      if (this.swipe.lifted && this.swipe.direction) this.navigate(this.swipe.direction);
      return;
    }
    this.wait(IDLE_MS);
    if (this.locked || this.now() - this.navigatedAt < COOLDOWN_MS) return;
    if (x === 0) return this.cancel();
    if (!this.swipe) this.begin();
    this.wait(IDLE_MS);
    this.swipe!.free = true;
    this.move(x, 0);
    if (this.swipe?.armed && this.swipe.direction) {
      // Momentum keeps scrolling after this, so the next swipe has to wait for a pause.
      this.locked = true;
      this.navigate(this.swipe.direction);
      this.wait(IDLE_MS);
    }
  }

  /** Another gesture for the same motion should not navigate twice. */
  get justNavigated(): boolean {
    return this.now() - this.navigatedAt < COOLDOWN_MS;
  }

  private navigate(direction: HistoryDirection): void {
    this.stopWaiting();
    this.swipe = null;
    this.navigatedAt = this.now();
    this.host.finish(direction, true);
  }

  private distance(swipe: Swipe): number {
    return Math.max(0, swipe.direction === 'back' ? -swipe.x : swipe.x);
  }

  private flicked(swipe: Swipe): boolean {
    const at = this.now();
    const recent = swipe.recent.filter((move) => at - move.at <= SPEED_WINDOW_MS);
    const travelled = recent.reduce((sum, move) => sum + move.x, 0) * (swipe.direction === 'back' ? -1 : 1);
    const last = recent.at(-1)?.x ?? 0;
    const pulledBack = swipe.direction === 'back' ? last > 0 : last < 0;
    return !pulledBack && this.distance(swipe) >= FLICK_DISTANCE && travelled / SPEED_WINDOW_MS >= FLICK_SPEED;
  }

  private wait(ms: number): void {
    this.stopWaiting();
    this.timer = setTimeout(() => {
      this.locked = false;
      this.cancel();
    }, ms);
  }

  private stopWaiting(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
