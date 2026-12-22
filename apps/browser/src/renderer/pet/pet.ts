export type PetMode = 'idle' | 'happy' | 'eat' | 'munch' | 'yawn' | 'sleep' | 'held';

export interface PetSurroundings {
  width: number;
  /** The size of one art pixel. */
  cell: number;
  hungry: boolean;
  playing: boolean;
  downloading: boolean;
  night: boolean;
  /** The system asks for reduced motion. */
  calm: boolean;
}

export interface Point {
  x: number;
  y: number;
}

export interface Leaf extends Point {
  from: Point;
  age: number;
}

export const MAX_LEAVES = 3;
const REACH = 2.2;
const STANCE = 0.66;
const CYCLE_SECONDS = 1.15;
// In cells, like the distances below. The body covers exactly what a planted paw slides back, so the paws never skate.
const SPEED = (2 * REACH) / STANCE / CYCLE_SECONDS;
const TURN_SECONDS = 0.95;
const EDGE = 21;
const HEADROOM = 33;
const MOUTH: Point = { x: 16.5, y: -11 };
const SLEEP_AFTER_SECONDS = 600;
const NIGHT_SLEEP_AFTER_SECONDS = 120;

const ease = (from: number, to: number, amount: number) => from + (to - from) * (1 - Math.exp(-amount));
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Where Bay Morfi is and what it is doing. Distances are in pixels from the bottom left of its space, times in seconds. */
export class Pet {
  mode: PetMode = 'idle';
  modeTime = 0;
  clock = 0;
  x = 60;
  y = 0;
  direction = 1;
  stride = 0;
  pace = 0;
  head: Point = { x: 0, y: 0 };
  sink = 0;
  landing = 0;
  lift = 0;
  groove = 0;
  /** 0 to 1 through a turn, or -1. */
  turn = -1;
  hungry = false;
  parcel: { age: number; dropped: number } | null = null;
  leaves: Leaf[] = [];
  bite = 0;
  private fall = 0;
  private walking = true;
  private planLeft = 7;
  private alone = 0;
  private playing = false;
  private queued: PetMode | null = null;

  step(dt: number, around: PetSurroundings): void {
    this.modeTime += dt;
    this.clock += dt;
    this.hungry = around.hungry;
    this.lift = ease(this.lift, 0, dt * 9);
    if (this.mode === 'held') return;
    this.settle(dt);
    this.react(dt, around);
    this.pose(dt);
    this.move(dt, around);
  }

  /** Returns true when this press fed the pet. */
  press(): boolean {
    this.alone = 0;
    if (this.mode === 'sleep' || this.mode === 'yawn') {
      this.setMode('idle');
      return false;
    }
    if (this.mode === 'eat' || this.mode === 'munch' || this.queued) return false;
    this.act(this.hungry ? 'eat' : 'happy');
    return this.hungry;
  }

  hold(point: Point, space: { width: number; height: number; cell: number }): void {
    if (this.mode === 'munch') return;
    this.mode = 'held';
    this.alone = 0;
    this.turn = -1;
    this.queued = null;
    this.pace = this.sink = this.groove = this.lift = 0;
    this.head = { x: 0, y: 0 };
    const left = EDGE * space.cell;
    this.x = clamp(point.x, left, Math.max(left, space.width - left));
    this.y = clamp(point.y, Math.min(-4, HEADROOM * space.cell - space.height), -4);
  }

  release(): void {
    if (this.mode !== 'held') return;
    this.fall = 0;
    this.setMode('happy');
  }

  /** The floor moved by this many pixels, down when positive. The pet falls after a floor that sank and rides one that rose. */
  floorMoved(distance: number): void {
    if (this.mode === 'held') return;
    if (distance > 0) this.y -= distance;
    else this.lift -= distance;
  }

  serve(places: Point[]): void {
    if (this.mode === 'held' || this.mode === 'munch' || this.queued === 'munch' || places.length === 0) return;
    this.wake();
    this.leaves = places
      .slice(0, MAX_LEAVES)
      .map((from, index) => ({ x: from.x, y: from.y, from, age: -0.25 - index * 0.75 }));
    this.act('munch');
  }

  clearLeaves(): void {
    this.leaves = [];
  }

  private setMode(mode: PetMode): void {
    this.mode = mode;
    this.modeTime = 0;
  }

  private act(mode: PetMode): void {
    if (this.turn >= 0) this.queued = mode;
    else this.setMode(mode);
  }

  private wake(): void {
    this.alone = 0;
    if (this.mode === 'sleep' || this.mode === 'yawn') this.setMode('idle');
  }

  private settle(dt: number): void {
    if (this.y < 0 || this.fall) {
      this.fall += 900 * dt;
      this.y += this.fall * dt;
      if (this.y >= 0) {
        this.y = 0;
        this.fall = this.fall > 150 ? -this.fall * 0.28 : 0;
        this.landing = 1;
      }
    }
    this.landing = ease(this.landing, 0, dt * 9);
  }

  private react(dt: number, { cell, playing, downloading, night, calm }: PetSurroundings): void {
    this.alone += dt;
    if (playing !== this.playing) {
      this.playing = playing;
      this.walking = !playing;
      this.planLeft = 7;
      if (playing) this.wake();
    }
    if (downloading && !this.parcel) {
      this.wake();
      this.parcel = { age: 0, dropped: 0 };
    }
    if (this.mode === 'idle' && this.turn < 0 && !playing && !this.parcel) {
      if (night && this.alone > NIGHT_SLEEP_AFTER_SECONDS) this.setMode('yawn');
      else if (this.alone > SLEEP_AFTER_SECONDS) this.setMode('sleep');
    }
    const grooving = playing && this.mode === 'idle' && this.turn < 0 && !this.walking && !calm;
    this.groove = ease(this.groove, grooving ? 1 : 0, dt * 6);
    this.carry(dt, downloading);
    this.munch(dt, cell);
    if (this.mode === 'yawn' && this.modeTime > 1.8) this.setMode('sleep');
    else if (this.mode === 'happy' && this.modeTime > 1.6) this.setMode('idle');
    else if (this.mode === 'eat' && this.modeTime > 2.5) this.setMode('happy');
  }

  private carry(dt: number, downloading: boolean): void {
    const { parcel } = this;
    if (!parcel) return;
    parcel.age += dt;
    if (parcel.dropped === 0 && (downloading || parcel.age < 1 || this.turn >= 0)) return;
    if (parcel.dropped === 0 && this.mode === 'idle') this.setMode('happy');
    parcel.dropped += dt;
    if (parcel.dropped > 1.8) this.parcel = null;
  }

  private munch(dt: number, cell: number): void {
    if (this.mode !== 'munch') return;
    this.bite -= dt;
    const mouth = { x: this.x + this.direction * MOUTH.x * cell, y: MOUTH.y * cell };
    this.leaves = this.leaves.filter((leaf) => {
      leaf.age += dt;
      const flown = clamp(leaf.age / 0.8, 0, 1);
      leaf.x = leaf.from.x + (mouth.x - leaf.from.x) * flown * flown * (3 - 2 * flown);
      leaf.y = leaf.from.y + (mouth.y - leaf.from.y) * flown * flown;
      if (flown < 1) return true;
      this.bite = 0.5;
      return false;
    });
    if (this.leaves.length === 0 && this.bite < 0) this.setMode('happy');
  }

  private pose(dt: number): void {
    const { mode } = this;
    const eating = mode === 'eat' && this.modeTime > 0.4;
    const chew = eating ? Math.sin(this.modeTime * 15) * 0.45 : 0;
    let height = 0;
    if (eating) height = 5;
    else if (mode === 'happy') height = -1;
    else if (mode === 'sleep') height = 4.4;
    else if (mode === 'yawn') height = -1.4;
    else if (this.hungry || mode === 'munch') height = -0.8;
    this.head.y = ease(this.head.y, height, dt * (eating || mode === 'happy' ? 11 : 5)) + chew * dt * 8;
    this.head.x = ease(this.head.x, mode === 'sleep' ? -1 : 0, dt * 5);
    this.sink = ease(this.sink, mode === 'sleep' ? 4 : 0, dt * 5);
  }

  private move(dt: number, { width, cell, playing, calm }: PetSurroundings): void {
    this.planLeft -= dt;
    if (this.planLeft < 0) {
      this.walking = !this.walking;
      const least = this.walking ? 6 : playing ? 7 : 1.5;
      this.planLeft = least + Math.random() * (this.walking ? 5 : 2);
    }
    if (this.turn >= 0) {
      this.turn += dt / TURN_SECONDS;
      if (this.turn >= 1) this.finishTurn();
    }
    // Read after the turn: the old direction would see the same edge again and spin forever.
    const left = EDGE * cell;
    const right = Math.max(left, width - left);
    const atEdge = this.direction > 0 ? right - this.x < 3 : this.x - left < 3;
    const free = this.mode === 'idle' && !calm;
    const going = free && this.turn < 0 && this.walking && !atEdge && this.sink < 0.4 && this.y === 0;
    this.pace = ease(this.pace, going ? 1 : 0, dt * 6);
    if (this.pace < 0.02 && !going) this.pace = 0;
    this.stride = (this.stride + (dt / CYCLE_SECONDS) * this.pace) % 1;
    this.x = clamp(this.x + this.direction * this.pace * SPEED * cell * dt, left, right);
    if (atEdge && free && this.turn < 0 && this.pace < 0.06) this.turn = 0;
  }

  private finishTurn(): void {
    this.turn = -1;
    this.direction = -this.direction;
    this.walking = true;
    this.planLeft = Math.max(this.planLeft, 4);
    if (this.queued) this.setMode(this.queued);
    this.queued = null;
  }
}

/** How far a leg is from its resting place, in cells. */
export function legOffset(pet: Pet, phase: number): Point {
  const at = (pet.stride + phase) % 1;
  if (at < STANCE) return { x: REACH * (1 - (2 * at) / STANCE) * pet.pace, y: 0 };
  const swing = (at - STANCE) / (1 - STANCE);
  return {
    x: (-REACH + 2 * REACH * swing * swing * (3 - 2 * swing)) * pet.pace,
    y: -Math.sin(Math.PI * swing) * 1.7 * pet.pace,
  };
}
