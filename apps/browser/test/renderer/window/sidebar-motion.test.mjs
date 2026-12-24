import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveSidebar } from '../../../src/renderer/window/sidebar-motion.ts';

const TIMER_LATENESS = 4;

// One thread, and a screen whose frame times waver as real ones do. `busy(frame)` is how long the thread stays taken
// once it has run that frame.
function play(t, { hz = 60, busy = () => 2, stopAt = Infinity } = {}) {
  const length = 1000 / hz;
  let now = 0;
  let tick = 0;
  let frame = 0;
  const callbacks = [];
  const timers = [];
  const events = [];
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (run, delay) =>
    timers.push({ run, at: now + Math.max(0, delay) + TIMER_LATENESS }),
  );
  globalThis.requestAnimationFrame = (run) => callbacks.push(run);
  const stop = moveSidebar({
    from: 190,
    to: 7,
    duration: 160,
    ease: (progress) => 1 - (1 - progress) ** 3,
    draw: (width) => events.push({ type: 'draw', width, frame }),
    send: (width) => events.push({ type: 'send', width, frame }),
    done: () => events.push({ type: 'done', frame }),
  });
  while (callbacks.length > 0 && frame < 100) {
    tick = Math.max(tick + 1, Math.floor(now / length + 1e-6));
    now = Math.max(now, tick * length);
    frame += 1;
    if (frame === stopAt) stop();
    for (const run of callbacks.splice(0)) run(tick * length + (frame % 2) * 1.5);
    now += busy(frame);
    while (timers.length > 0 && timers[0].at < Math.max(now, (tick + 1) * length)) {
      const { run, at } = timers.shift();
      now = Math.max(now, at);
      run();
    }
  }
  delete globalThis.requestAnimationFrame;
  return events;
}

const widths = (events, type) => events.filter((event) => event.type === type).map((event) => event.width);

function assertInStep(events) {
  let page = 190;
  for (const { type, width } of events) {
    if (type === 'send') page = width;
    if (type === 'draw') assert.equal(page, width, `the page is at ${page} while the sidebar is drawn at ${width}`);
  }
}

test('gives the page each position one frame before the sidebar is drawn there', (t) => {
  const events = play(t);
  assertInStep(events);
  assert.ok(widths(events, 'draw').length >= 9);
  assert.equal(widths(events, 'draw').at(-1), 7);
  assert.equal(widths(events, 'send').at(-1), 7);
  assert.equal(events.at(-1).type, 'done');
});

test('keeps the two in step on a 120 Hz screen', (t) => {
  const events = play(t, { hz: 120 });
  assertInStep(events);
  assert.ok(widths(events, 'draw').length >= 18);
});

test('waits out a long first frame instead of opening a gap', (t) => {
  const events = play(t, { busy: (frame) => (frame === 1 ? 21 : 2) });
  assertInStep(events);
  assert.equal(widths(events, 'draw').at(-1), 7);
});

test('keeps the page moving on a machine that is late for every frame', (t) => {
  const events = play(t, { busy: () => 24 });
  assert.ok(new Set(widths(events, 'send')).size >= 3, `sent ${widths(events, 'send')}`);
  assert.equal(widths(events, 'send').at(-1), 7);
  assert.equal(events.at(-1).type, 'done');
});

test('goes quiet once stopped', (t) => {
  const events = play(t, { stopAt: 5 });
  assert.ok(events.length > 0);
  assert.ok(events.every((event) => event.frame < 5 && event.type !== 'done'));
});
