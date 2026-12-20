import assert from 'node:assert/strict';
import { test } from 'node:test';
import historySwipe from '../../../dist/main/window/history-swipe.js';

function setup(t, { phases = true, canGo = () => true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 10_000;
  const finished = [];
  const shown = [];
  const swipe = new historySwipe.HistorySwipe(
    {
      canGo,
      show: (direction, progress, armed) => shown.push({ direction, progress, armed }),
      finish: (direction, navigate) => finished.push([direction, navigate]),
    },
    phases,
    () => now,
  );
  const wait = (ms) => {
    now += ms;
    t.mock.timers.tick(ms);
  };
  return {
    swipe,
    shown,
    finished,
    wait,
    // Fingers on the trackpad: the system reports the motion and the page that it leaves it alone.
    drag(steps, { ms = 16, y = 0, page = true } = {}) {
      for (const x of steps) {
        swipe.move(x, y);
        if (page) swipe.fromPage(x);
        wait(ms);
      }
    },
  };
}

test('the arrow follows the fingers and the page changes when they lift', (t) => {
  const { swipe, shown, finished, drag } = setup(t);
  swipe.begin();
  drag([-20, -30, -30]);
  assert.deepEqual(shown.at(-1), { direction: 'back', progress: 0.8, armed: false });
  drag([-40]);
  assert.deepEqual(shown.at(-1), { direction: 'back', progress: 1, armed: true });
  assert.deepEqual(finished, []);
  swipe.end();
  assert.deepEqual(finished, [['back', true]]);
});

test('pulling the fingers back before lifting them stays on the page', (t) => {
  const { swipe, shown, finished, drag } = setup(t);
  swipe.begin();
  drag([60, 60, -20]);
  assert.equal(shown.at(-1).armed, true);
  drag([-30, -30]);
  assert.equal(shown.at(-1).armed, false);
  swipe.end();
  assert.deepEqual(finished, [['forward', false]]);
});

test('a short fast flick navigates, the same distance moved slowly does not', (t) => {
  const { swipe, finished, drag } = setup(t);
  swipe.begin();
  drag([-25, -25], { ms: 10 });
  swipe.end();
  swipe.begin();
  drag([-10, -10, -10, -10, -10], { ms: 60 });
  swipe.end();
  assert.deepEqual(finished, [
    ['back', true],
    ['back', false],
  ]);
});

test('a flick that ends before the page answers still navigates, but not over sideways content', (t) => {
  const { swipe, finished, drag, wait } = setup(t);
  swipe.begin();
  drag([-40, -40], { ms: 10, page: false });
  swipe.end();
  assert.deepEqual(finished, []);
  swipe.fromPage(-40);
  assert.deepEqual(finished, [['back', true]]);

  swipe.begin();
  drag([-60, -60], { page: false });
  swipe.end();
  wait(700);
  swipe.fromPage(-5);
  assert.equal(finished.length, 1);
});

test('vertical scrolling and drifting show nothing or let go of the arrow', (t) => {
  const { swipe, shown, finished, drag } = setup(t);
  swipe.begin();
  drag([-10, -10, -10], { y: 10 });
  drag([-200]);
  swipe.end();
  assert.deepEqual([shown, finished], [[], []]);

  swipe.begin();
  drag([-30]);
  drag([-2, -2], { y: 40 });
  assert.deepEqual(finished, [['back', false]]);
  drag([-200]);
  swipe.end();
  assert.equal(finished.length, 1);
});

test('a little vertical motion at the start does not lose the swipe', (t) => {
  const { swipe, finished, drag } = setup(t);
  swipe.begin();
  drag([-3, -5], { y: 5 });
  drag([-40, -70]);
  swipe.end();
  assert.deepEqual(finished, [['back', true]]);
});

test('momentum after a swipe does not navigate again', (t) => {
  const { swipe, finished, drag } = setup(t);
  swipe.begin();
  drag([-70, -70]);
  swipe.end();
  for (let i = 0; i < 40; i++) swipe.fromPage(-50);
  assert.deepEqual(finished, [['back', true]]);
});

test('without history in that direction there is no arrow', (t) => {
  const { swipe, shown, finished, drag } = setup(t, { canGo: (direction) => direction === 'forward' });
  swipe.begin();
  drag([-70, -70]);
  swipe.end();
  assert.deepEqual([shown, finished], [[], []]);
});

test('without phases a long enough swipe navigates at once, and only once until the scrolling pauses', (t) => {
  const { swipe, finished, wait } = setup(t, { phases: false });
  const scroll = (steps) => {
    for (const x of steps) {
      swipe.fromPage(x);
      wait(16);
    }
  };
  scroll([-35, -35, -35]);
  assert.deepEqual(finished, [['back', true]]);
  scroll(Array(80).fill(-35));
  assert.equal(finished.length, 1);
  wait(700);
  scroll([40, 0, 40, 40]);
  assert.deepEqual(finished.slice(1), [['forward', false]]);
  wait(200);
  assert.deepEqual(finished.at(-1), ['forward', false]);
  scroll([40, 40, 40]);
  assert.deepEqual(finished.at(-1), ['forward', true]);
});
