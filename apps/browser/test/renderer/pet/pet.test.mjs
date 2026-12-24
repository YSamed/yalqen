import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pet } from '../../../src/renderer/pet/pet.ts';

const FRAME = 1 / 60;
const around = (extra = {}) => ({
  width: 240,
  cell: 2,
  hungry: false,
  playing: false,
  downloading: false,
  night: false,
  calm: false,
  ...extra,
});

function run(pet, seconds, surroundings = around(), each = () => {}) {
  for (let time = 0; time < seconds; time += FRAME) {
    pet.step(FRAME, surroundings);
    each(pet);
  }
}

test('walks to both ends of its space, turns there and never leaves it', () => {
  const pet = new Pet();
  const seen = { left: false, right: false, turns: 0 };
  let direction = pet.direction;
  run(pet, 180, around(), ({ x, direction: next }) => {
    assert.ok(x >= 42 && x <= 198, `x ${x}`);
    if (x < 46) seen.left = true;
    if (x > 194) seen.right = true;
    if (next !== direction) seen.turns++;
    direction = next;
  });
  assert.ok(seen.left && seen.right);
  assert.ok(seen.turns >= 2 && seen.turns < 20, `${seen.turns} turns`);
});

test('a smaller pet uses more of the space and takes the same steps', () => {
  const pet = new Pet();
  const strides = { distance: 0, cycles: 0 };
  let [x, stride, furthest] = [pet.x, pet.stride, 0];
  run(pet, 60, around({ cell: 1.5 }), (now) => {
    strides.distance += Math.abs(now.x - x);
    strides.cycles += (now.stride - stride + 1) % 1;
    [x, stride] = [now.x, now.stride];
    furthest = Math.max(furthest, x);
  });
  assert.ok(furthest > 205 && furthest <= 208.5, `reached ${furthest}`);
  const cellsPerCycle = strides.distance / strides.cycles / 1.5;
  assert.ok(
    Math.abs(cellsPerCycle - (2 * 2.2) / 0.66) < 0.05,
    `${cellsPerCycle} cells per cycle, so the paws would skate`,
  );
});

test('a press feeds it only while it is hungry', () => {
  const pet = new Pet();
  run(pet, 0.1);
  assert.equal(pet.press(), false);
  assert.equal(pet.mode, 'happy');
  run(pet, 2, around({ hungry: true }));
  assert.equal(pet.press(), true);
  assert.equal(pet.mode, 'eat');
  assert.equal(pet.press(), false, 'a second press during the meal feeds nothing');
  run(pet, 5);
  assert.equal(pet.mode, 'idle');
});

test('a press during a turn waits until the turn ends', () => {
  const pet = new Pet();
  while (pet.turn < 0) pet.step(FRAME, around());
  pet.press();
  assert.equal(pet.mode, 'idle');
  run(pet, 1);
  assert.equal(pet.mode, 'happy');
});

test('falls asleep after ten minutes alone, sooner at night, and a press only wakes it', () => {
  const day = new Pet();
  run(day, 590);
  assert.notEqual(day.mode, 'sleep');
  run(day, 20);
  assert.equal(day.mode, 'sleep');
  day.hungry = true;
  assert.equal(day.press(), false);
  assert.equal(day.mode, 'idle');

  const night = new Pet();
  run(night, 130, around({ night: true }));
  assert.equal(night.mode, 'sleep');
});

test('stays awake with music and nods only while it stands', () => {
  const pet = new Pet();
  let nodded = false;
  run(pet, 700, around({ playing: true }), ({ groove }) => (nodded ||= groove > 0.9));
  assert.equal(pet.mode === 'sleep', false);
  assert.ok(nodded);
  run(pet, 1);
  assert.ok(pet.groove < 0.05);
});

test('carries a parcel until the download ends, then drops it', () => {
  const pet = new Pet();
  run(pet, 30, around({ downloading: true }));
  assert.equal(pet.parcel.dropped, 0);
  run(pet, 4);
  assert.equal(pet.parcel, null);
});

test('eats at most three leaves, one for each cleaned tab', () => {
  const pet = new Pet();
  pet.serve(Array.from({ length: 6 }, (_, index) => ({ x: 20, y: -300 + index * 30 })));
  assert.equal(pet.leaves.length, 3);
  run(pet, 1.5);
  assert.ok(pet.leaves.length < 3);
  run(pet, 4);
  assert.equal(pet.leaves.length, 0);
  run(pet, 2);
  assert.equal(pet.mode, 'idle');
});

test('a held pet stays in its space, then falls back to the floor', () => {
  const pet = new Pet();
  pet.hold({ x: 900, y: -900 }, { width: 240, height: 300, cell: 2 });
  assert.deepEqual([pet.x, pet.y], [198, -234]);
  run(pet, 1);
  assert.equal(pet.y, -234);
  pet.release();
  run(pet, 2);
  assert.equal(pet.y, 0);
});

test('a floor that moves does not make the pet jump', () => {
  const pet = new Pet();
  pet.floorMoved(-60);
  assert.equal(pet.y + pet.lift, 60);
  run(pet, 1);
  assert.ok(Math.abs(pet.y + pet.lift) < 0.1);
  pet.floorMoved(60);
  assert.ok(Math.abs(pet.y + pet.lift + 60) < 0.1);
  run(pet, 2);
  assert.ok(Math.abs(pet.y + pet.lift) < 0.1);
});

test('stays in place when the system asks for reduced motion', () => {
  const pet = new Pet();
  run(pet, 60, around({ calm: true, playing: true }));
  assert.equal(pet.x, 60);
  assert.equal(pet.groove, 0);
});
