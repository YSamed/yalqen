import assert from 'node:assert/strict';
import { test } from 'node:test';
import memorySaver from '../../../dist/main/tabs/memory-saver.js';

const {
  DEFAULT_DISCARD_AFTER_MINUTES,
  defaultDiscardAfterMinutes,
  availablePressureLevel,
  PRESSURE_MIN_IDLE_MS,
  isDiscardAfterMinutes,
  parsePressureLevel,
  pressureVictim,
  shouldDiscard,
} = memorySaver;

const MINUTE = 60_000;
const idle = {
  live: true,
  active: false,
  pinned: false,
  loading: false,
  audible: false,
  devToolsOpen: false,
  edited: false,
  keepAwake: false,
  inactiveSince: 0,
};

test('a background tab is discarded once it has been idle long enough', () => {
  assert.equal(shouldDiscard(idle, 30 * MINUTE - 1, 30), false);
  assert.equal(shouldDiscard(idle, 30 * MINUTE, 30), true);
});

test('discarding can be turned off', () => {
  assert.equal(shouldDiscard(idle, 1000 * MINUTE, 0), false);
});

test('tabs the user still relies on are kept in memory', () => {
  const now = 1000 * MINUTE;
  for (const keep of ['active', 'pinned', 'loading', 'audible', 'devToolsOpen', 'edited', 'keepAwake']) {
    assert.equal(shouldDiscard({ ...idle, [keep]: true }, now, 30), false, keep);
  }
  assert.equal(shouldDiscard({ ...idle, live: false }, now, 30), false);
});

test('only the offered durations are accepted', () => {
  assert.equal(isDiscardAfterMinutes(DEFAULT_DISCARD_AFTER_MINUTES), true);
  assert.equal(isDiscardAfterMinutes(0), true);
  assert.equal(isDiscardAfterMinutes(45), false);
  assert.equal(isDiscardAfterMinutes('30'), false);
});

test('under memory pressure the longest idle background tab goes first', () => {
  const now = 1000 * MINUTE;
  const tabs = [
    { ...idle, id: 'recent', inactiveSince: now - PRESSURE_MIN_IDLE_MS },
    { ...idle, id: 'oldest-but-playing', inactiveSince: 0, audible: true },
    { ...idle, id: 'old', inactiveSince: now - 10 * MINUTE },
    { ...idle, id: 'just-left', inactiveSince: now - 1000 },
  ];
  assert.equal(pressureVictim(tabs, now).id, 'old');
  assert.equal(
    pressureVictim(
      tabs.filter((tab) => tab.id !== 'old'),
      now,
    ).id,
    'recent',
  );
  assert.equal(pressureVictim([{ ...idle, active: true }], now), null);
});

test('under memory pressure pinned tabs go only after every other idle tab', () => {
  const now = 1000 * MINUTE;
  const tabs = [
    { ...idle, id: 'old-pinned', pinned: true, inactiveSince: 0 },
    { ...idle, id: 'older-pinned', pinned: true, inactiveSince: -MINUTE },
    { ...idle, id: 'recent', inactiveSince: now - PRESSURE_MIN_IDLE_MS },
  ];
  assert.equal(pressureVictim(tabs, now).id, 'recent');
  const pinnedOnly = tabs.filter((tab) => tab.pinned);
  assert.equal(pressureVictim(pinnedOnly, now).id, 'older-pinned');
  assert.equal(pressureVictim([...pinnedOnly, { ...idle, id: 'playing', audible: true }], now).id, 'older-pinned');
});

test('sites the user keeps awake are never discarded, even under pressure', () => {
  const now = 1000 * MINUTE;
  const awake = { ...idle, id: 'awake', keepAwake: true };
  assert.equal(shouldDiscard(awake, now, 30), false);
  assert.equal(pressureVictim([awake, { ...awake, id: 'pinned-awake', pinned: true }], now), null);
});

test('the kernel pressure level is read as normal, warning or critical', () => {
  assert.equal(parsePressureLevel('1\n'), 'normal');
  assert.equal(parsePressureLevel('2\n'), 'warning');
  assert.equal(parsePressureLevel('4\n'), 'critical');
  assert.equal(parsePressureLevel(''), 'normal');
});

test('available memory sets the pressure level on Windows and Linux', () => {
  const MB = 1024 * 1024;
  const large = 16 * 1024 * MB;
  const small = 1024 * MB;
  assert.equal(availablePressureLevel(1001 * MB, large), 'normal');
  assert.equal(availablePressureLevel(1000 * MB, large), 'warning');
  assert.equal(availablePressureLevel(400 * MB, large), 'critical');
  assert.equal(availablePressureLevel(501 * MB, small), 'normal');
  assert.equal(availablePressureLevel(500 * MB, small), 'warning');
  assert.equal(availablePressureLevel(200 * MB, small), 'critical');
});

test('machines with less than 8 GB of memory discard background tabs after 15 minutes', () => {
  const GiB = 1024 ** 3;
  assert.equal(defaultDiscardAfterMinutes(4 * GiB), 15);
  assert.equal(defaultDiscardAfterMinutes(7 * GiB), 15);
  assert.equal(defaultDiscardAfterMinutes(7.8 * GiB), 30, 'an 8 GB machine reports a little under 8 GiB');
  assert.equal(defaultDiscardAfterMinutes(16 * GiB), 30);
  assert.equal(isDiscardAfterMinutes(defaultDiscardAfterMinutes(4 * GiB)), true);
});
