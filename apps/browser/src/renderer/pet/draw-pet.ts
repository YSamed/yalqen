import { legOffset, type Pet } from './pet';
import { PET_COLORS, PET_SPRITES, type PetSprite } from './sprites';

// All in cells, the pixels of the art.
export const PET_COLUMNS = 44;
export const PET_ROWS = 37;
const GROUND = 36;
const CENTER_CELL = 12.5;
const GROUND_CELL = 22;

/** The size of a cell in CSS pixels. Whole device pixels keep the art crisp: 3 on Retina, 2 on ordinary displays. */
export function cellSize(ratio: number): number {
  return Math.max(1, Math.round(1.5 * ratio)) / ratio;
}

const S = PET_SPRITES;
const painted = new Map<PetSprite, HTMLCanvasElement>();

function paint(sprite: PetSprite): HTMLCanvasElement {
  const known = painted.get(sprite);
  if (known) return known;
  const canvas = document.createElement('canvas');
  canvas.width = sprite.rows[0].length;
  canvas.height = sprite.rows.length;
  const context = canvas.getContext('2d')!;
  sprite.rows.forEach((row, y) =>
    [...row].forEach((color, x) => {
      if (color === '.') return;
      context.fillStyle = PET_COLORS[color];
      context.fillRect(x, y, 1, 1);
    }),
  );
  painted.set(sprite, canvas);
  return canvas;
}

function headSprite({ mode, modeTime, clock, sink, bite, leaves }: Pet): PetSprite {
  if (mode === 'sleep') return sink > 1.5 ? S.headShut : S.headIdle;
  if (mode === 'yawn') return modeTime > 1.5 ? S.headShut : modeTime > 0.3 ? S.headYawn : S.headIdle;
  if (mode === 'happy') return S.headHappy;
  if (mode === 'munch') {
    const open = bite > 0 ? Math.sin(modeTime * 22) > 0 : leaves.some((leaf) => leaf.age > 0.35);
    return open ? S.headBite : S.headIdle;
  }
  if (clock % 3.7 < 0.13) return S.headShut;
  return mode === 'eat' && modeTime > 0.4 && Math.sin(modeTime * 15) > 0 ? S.headBite : S.headIdle;
}

export function drawLeaf(canvas: HTMLCanvasElement): void {
  canvas.width = S.leaf.rows[0].length;
  canvas.height = S.leaf.rows.length;
  canvas.getContext('2d')!.drawImage(paint(S.leaf), 0, 0);
}

/** `scale` is the size of a cell in device pixels. */
export function drawPet(canvas: HTMLCanvasElement, pet: Pet, scale: number): void {
  const width = PET_COLUMNS * scale;
  const height = PET_ROWS * scale;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const g = canvas.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, width, height);
  g.imageSmoothingEnabled = false;
  g.translate(width / 2, GROUND * scale);

  const put = (sprite: PetSprite, dx = 0, dy = 0) => {
    const image = paint(sprite);
    const x = Math.round((dx - CENTER_CELL) * scale) + sprite.x * scale;
    const y = Math.round((dy - GROUND_CELL) * scale) + sprite.y * scale;
    g.drawImage(image, x, y, image.width * scale, image.height * scale);
  };

  if (pet.mode === 'held') {
    put(Math.floor(pet.clock * 6) % 2 ? S.heldB : S.heldA);
    return;
  }

  g.save();
  g.fillStyle = 'rgb(0 0 0 / 0.28)';
  g.fillRect(-11 * scale, 0, 22 * scale, scale);
  g.beginPath();
  g.rect(-40 * scale, -40 * scale, 80 * scale, 40 * scale);
  g.clip();
  const facing = pet.turn > 0.64 ? -pet.direction : pet.direction;
  g.scale(facing, 1);
  const ride = pet.turn >= 0.1 && pet.turn < 0.9 ? drawTurning(pet, put) : drawSideways(pet, put, g, facing, scale);
  if (pet.parcel) {
    const { age, dropped } = pet.parcel;
    const slid = Math.min(1, dropped / 0.5);
    g.globalAlpha = Math.max(0, Math.min(1, (1.8 - dropped) * 2));
    put(S.parcel, -16 * slid, (dropped ? 18 * slid * slid : ride) - 14 * Math.max(0, 1 - age / 0.35) ** 2);
  }
  g.restore();
}

type Put = (sprite: PetSprite, dx?: number, dy?: number) => void;

function drawTurning(pet: Pet, put: Put): number {
  const hop = -Math.abs(Math.sin(pet.turn * Math.PI * 4)) * 0.7;
  const second = Math.floor(pet.turn * 8) % 2 === 1;
  const front = pet.turn >= 0.36 && pet.turn < 0.64;
  if (front) put(second ? S.frontB : S.frontA, 0, hop);
  else put(second ? S.threeQuarterB : S.threeQuarterA, 0, hop);
  return hop;
}

function drawSideways(pet: Pet, put: Put, g: CanvasRenderingContext2D, facing: number, scale: number): number {
  const { mode, modeTime, clock, pace, groove, sink } = pet;
  const swing = Math.sin(clock * Math.PI * 1.9);
  const beat = Math.abs(swing);
  const wave = pet.stride * Math.PI * 2;
  const bob =
    -Math.abs(Math.sin(wave * 2)) * 0.55 * pace +
    Math.sin(clock * 2.2) * 0.22 * (1 - pace) +
    pet.landing * 1.2 -
    beat * 0.6 * groove;
  const ride = sink + bob;

  for (const [x, phase] of [
    [0, 0.5],
    [9, 0.25],
  ]) {
    const leg = legOffset(pet, phase);
    put(S.farLeg, x + leg.x, leg.y);
  }
  put(S.tail, Math.sin(wave * 2) * 0.4 * pace, ride);
  put(
    headSprite(pet),
    pet.head.x + Math.sin(wave * 2 - 0.9) * 0.7 * pace,
    pet.head.y + sink * 0.9 + Math.sin(wave * 2 - 0.4) * 0.35 * pace + bob * 0.6 + (0.7 - beat * 1.9) * groove,
  );
  if (sink < 3.2) {
    const back = legOffset(pet, 0);
    const front = legOffset(pet, 0.75);
    put(S.nearLeg, back.x, back.y);
    put(S.nearLeg, 16 + front.x, front.y - Math.max(0, swing) * 1.5 * groove);
  }
  put(S.shell, 0, ride);
  if (sink > 2.4) put(S.foldedPaws);
  if (mode === 'eat' && modeTime < 2.3) {
    const berry = modeTime < 1.1 ? S.berry : modeTime < 1.7 ? S.berryHalf : S.berryEnd;
    put(berry, 1, -18 * Math.max(0, 1 - modeTime / 0.35) ** 2);
  }

  // Signs over the head stay readable when the pet faces left.
  const sign = (sprite: PetSprite, center: number, dx: number, dy: number, opacity: number) => {
    g.save();
    g.globalAlpha = Math.max(0, Math.min(1, opacity));
    if (facing < 0) {
      g.translate((center + dx - CENTER_CELL) * 2 * scale, 0);
      g.scale(-1, 1);
    }
    put(sprite, dx, dy);
    g.restore();
  };
  const float = (speed: number, offset: number) => (clock * speed + offset) % 1;
  if (groove > 0.05) {
    [S.noteBlue, S.notePink].forEach((note, index) => {
      const at = float(0.42, index / 2);
      sign(note, 25.5, (index ? 5 : -3) + Math.sin(at * 9) * 0.8, 3 - at * 12, Math.sin(at * Math.PI) * 1.6 * groove);
    });
  }
  if (mode === 'happy')
    sign(S.heart, 25.5, Math.sin(modeTime * 6) * 0.6, -modeTime * 4, Math.min(modeTime * 8, (1.6 - modeTime) * 3));
  if (pet.hungry && mode === 'idle' && sink < 0.5)
    sign(S.craving, 25.5, 0, Math.round(Math.sin(clock * 4) * 0.8) - 1, 1);
  if (mode === 'sleep' && sink > 3) {
    for (const offset of [0, 0.5]) {
      const at = float(0.35, offset);
      sign(S.snooze, 28.5, at * 4, 2 - at * 13, Math.sin(at * Math.PI) * 1.2);
    }
  }
  return ride;
}
