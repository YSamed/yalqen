import assert from 'node:assert/strict';
import { test } from 'node:test';
import media from '../../../dist/main/tabs/media.js';

const { parsePageMedia, pickFrameMedia, mediaSeekScript, mediaSkipScript, pipSwitch } = media;

test('page media keeps the trimmed title, the times and the track actions', () => {
  assert.deepEqual(
    parsePageMedia({
      title: '  Midnight City ',
      duration: 243.5,
      position: 61,
      paused: false,
      rate: 1.5,
      actions: 'nexttrack',
    }),
    {
      title: 'Midnight City',
      duration: 243.5,
      position: 61,
      paused: false,
      rate: 1.5,
      canPrevious: false,
      canNext: true,
    },
  );
});

test('page media drops untrusted shapes and non-finite times', () => {
  assert.equal(parsePageMedia(null), null);
  assert.equal(parsePageMedia('song'), null);
  assert.deepEqual(parsePageMedia({ title: 'x'.repeat(500), duration: Infinity, position: -1 }), {
    title: 'x'.repeat(300),
    duration: null,
    position: null,
    paused: true,
    rate: 1,
    canPrevious: false,
    canNext: false,
  });
  const tracks = parsePageMedia({ actions: 'previoustrack,nexttrack,seekto' });
  assert.deepEqual([tracks.canPrevious, tracks.canNext], [true, true]);
  assert.equal(parsePageMedia({ actions: ['nexttrack'] }).canNext, false);
});

test('the seek script embeds only the given number', () => {
  assert.match(mediaSeekScript(-10), /main\.currentTime \+ -10\)/);
});

test('the skip script runs only the two track actions', () => {
  assert.match(mediaSkipScript('next'), /detail: 'nexttrack'/);
  assert.match(mediaSkipScript('previous'), /detail: 'previoustrack'/);
});

test('leaving a tab that plays media floats its video, and coming back brings it home', () => {
  const playing = { id: 'a', playingMedia: 1, pip: false };
  const idle = { id: 'b', playingMedia: 0, pip: false };
  assert.deepEqual(pipSwitch(true, playing, idle), { enter: true, exit: false });
  assert.deepEqual(pipSwitch(true, idle, { ...playing, pip: true }), { enter: false, exit: true });
});

test('the video stays put when the setting is off, nothing plays, or the tab already floats', () => {
  const idle = { id: 'b', playingMedia: 0, pip: false };
  assert.equal(pipSwitch(false, { id: 'a', playingMedia: 1, pip: false }, idle).enter, false);
  assert.equal(pipSwitch(true, { id: 'a', playingMedia: 0, pip: false }, idle).enter, false);
  assert.equal(pipSwitch(true, { id: 'a', playingMedia: 1, pip: true }, idle).enter, false);
  assert.equal(pipSwitch(true, undefined, idle).enter, false);
  assert.equal(pipSwitch(true, idle, idle).enter, false);
});

test('a floating video still comes home after the setting is turned off', () => {
  assert.equal(pipSwitch(false, undefined, { id: 'a', playingMedia: 1, pip: true }).exit, true);
});

test('the player follows the frame with sound, then the frame it last followed', () => {
  const clip = { frame: 'page', raw: { position: 3, duration: 5, paused: false, audible: false } };
  const video = { frame: 'player', raw: { position: 60, duration: 240, paused: false, audible: true } };
  const empty = { frame: 'ad', raw: null };
  assert.equal(pickFrameMedia([clip, empty, video], null), video);
  const paused = { ...video, raw: { ...video.raw, paused: true } };
  const other = { ...paused, frame: 'other' };
  assert.equal(pickFrameMedia([clip, other, paused], 'player'), paused);
  assert.equal(pickFrameMedia([], null), null);
});
