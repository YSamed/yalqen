import assert from 'node:assert/strict';
import { test } from 'node:test';
import frame from '../../dist/shared/frame-theme.js';

test('bright colors are softened so dark-mode sidebar text stays readable', () => {
  const amount = frame.readableFrameAmount(['#ffe600'], 100, 'dark');
  assert.ok(amount < 100);
  assert.equal(frame.readableFrameAmount(['#1b2a6b'], 80, 'dark'), 80);
});

test('several colors make a diagonal gradient', () => {
  assert.match(
    frame.frameGradient(['#ff0000', '#0000ff'], 40),
    /^linear-gradient\(160deg, color-mix\(in srgb, rgb\(from #ff0000/,
  );
  assert.match(frame.frameGradient(['#ff0000'], 40), /^linear-gradient\(to bottom/);
});

const mint = '#1d9a6c';
const graphite = '#6b6e76';
const following = { colors: [mint], intensity: 50, texture: 'none', textureStrength: 40 };

test('a profile keeps its accent beside the frame and older profiles read it from the first color', () => {
  assert.equal(frame.frameAccent({ ...following, colors: [frame.CHARCOAL], accent: graphite }, mint), graphite);
  assert.equal(frame.frameAccent(following, graphite), mint);
  assert.equal(frame.frameAccent(undefined, graphite), graphite);
});

test('only palette colors are kept as a profile accent', () => {
  assert.equal(frame.sanitizeFrameTheme({ ...following, accent: graphite }).accent, graphite);
  assert.equal('accent' in frame.sanitizeFrameTheme({ ...following, accent: frame.CHARCOAL }), false);
  assert.equal('accent' in frame.sanitizeFrameTheme(following), false);
});

test('changing the window color leaves the accent alone and shows the chosen color at full strength', () => {
  const charcoal = frame.withWindowColors(following, [frame.CHARCOAL], mint);
  assert.deepEqual(charcoal.colors, [frame.CHARCOAL]);
  assert.equal(charcoal.intensity, 100);
  assert.equal(frame.followsAccent(charcoal, mint), false);
  const lowered = { ...charcoal, intensity: 70 };
  assert.equal(frame.withWindowColors(lowered, [frame.CHARCOAL, '#000000'], mint).intensity, 70);
  assert.deepEqual(frame.withWindowColors(charcoal, ['#a', 'blue'], mint).colors, [frame.CHARCOAL]);
  const four = ['#111111', '#222222', '#333333', '#444444'];
  assert.deepEqual(frame.withWindowColors(charcoal, four, mint).colors, four.slice(0, 3));
});

test('changing the accent keeps an own window color and its texture, and moves a following one', () => {
  const own = { ...following, colors: [frame.CHARCOAL], intensity: 100, texture: 'grain' };
  assert.deepEqual(frame.withAccent(own, mint, graphite), own);
  const moved = frame.withAccent({ ...following, texture: 'dots' }, mint, graphite);
  assert.deepEqual(moved.colors, [graphite]);
  assert.equal(moved.texture, 'dots');
});

test('following the accent again restores the default look', () => {
  const own = { ...following, colors: [frame.CHARCOAL, '#000000'], intensity: 100, texture: 'grain' };
  assert.deepEqual(frame.followingAccent(own, graphite), {
    colors: [graphite],
    intensity: 50,
    texture: 'none',
    textureStrength: 40,
  });
});

test('charcoal at full strength stays readable in dark mode and is softened in light mode', () => {
  assert.equal(frame.readableFrameAmount([frame.CHARCOAL], 100, 'dark'), 100);
  assert.ok(frame.readableFrameAmount([frame.CHARCOAL], 100, 'light') < 100);
});
