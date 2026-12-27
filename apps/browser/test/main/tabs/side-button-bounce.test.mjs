import assert from 'node:assert/strict';
import { test } from 'node:test';
import sideButtonBounce from '../../../dist/main/tabs/side-button-bounce.js';

const { sideButtonBounceFilter, SIDE_BUTTON_BOUNCE_MS } = sideButtonBounce;

function clock() {
  let time = 1000;
  return { now: () => time, at: (ms) => (time = ms) };
}

test('a press that repeats right after the release is dropped, down and up', () => {
  const { now, at } = clock();
  const drop = sideButtonBounceFilter(now);
  at(1000);
  assert.equal(drop('mouseDown', 'back'), false);
  at(1200);
  assert.equal(drop('mouseUp', 'back'), false);
  at(1205);
  assert.equal(drop('mouseDown', 'back'), true);
  at(1250);
  assert.equal(drop('mouseUp', 'back'), true);
});

test('a chain of repeats while the button is held stays dropped', () => {
  const { now, at } = clock();
  const drop = sideButtonBounceFilter(now);
  at(1000);
  drop('mouseDown', 'back');
  at(2000);
  drop('mouseUp', 'back');
  for (const [down, up] of [
    [2005, 2230],
    [2251, 2307],
    [2329, 2806],
  ]) {
    at(down);
    assert.equal(drop('mouseDown', 'back'), true);
    at(up);
    assert.equal(drop('mouseUp', 'back'), true);
  }
});

test('deliberate quick presses and switching buttons still go through', () => {
  const { now, at } = clock();
  const drop = sideButtonBounceFilter(now);
  at(1000);
  drop('mouseDown', 'back');
  at(1100);
  drop('mouseUp', 'back');
  at(1100 + SIDE_BUTTON_BOUNCE_MS);
  assert.equal(drop('mouseDown', 'back'), false);
  at(1200);
  assert.equal(drop('mouseUp', 'back'), false);
  at(1202);
  assert.equal(drop('mouseDown', 'forward'), false);
  assert.equal(drop('mouseUp', 'forward'), false);
});

test('other buttons and event types are never dropped', () => {
  const { now, at } = clock();
  const drop = sideButtonBounceFilter(now);
  at(1000);
  drop('mouseUp', 'back');
  at(1001);
  for (const button of ['left', 'middle', 'right', undefined]) assert.equal(drop('mouseDown', button), false);
  assert.equal(drop('mouseMove', 'back'), false);
});
