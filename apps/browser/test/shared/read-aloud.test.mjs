import assert from 'node:assert/strict';
import { test } from 'node:test';
import readAloud from '../../dist/shared/read-aloud.js';

const { ReadAloud, pickVoice, speechPieces } = readAloud;
const voice = (name, lang, more = {}) => ({ name, lang, localService: true, default: false, ...more });
const picked = (voices, ...languages) => pickVoice(voices, languages)?.name ?? null;

test('a network voice is never used, even when it is the only or the default one', () => {
  const network = voice('Google US English', 'en-US', { localService: false, default: true });
  assert.equal(picked([network], 'en-US', 'en'), null);
  assert.equal(picked([network, voice('David', 'en-GB')], 'en-US'), 'David');
  assert.equal(picked([], 'en'), null);
});

test('the interface language counts only when the page does not name its own', () => {
  const voices = [voice('Yelda', 'tr-TR', { default: true }), voice('Anna', 'de-DE'), voice('Thomas', 'fr-FR')];
  assert.equal(picked(voices, 'de', 'tr'), 'Anna');
  assert.equal(picked(voices, 'fi', 'tr'), null);
  assert.equal(picked(voices, '', 'fr'), 'Thomas');
  assert.equal(picked(voices, 'not a language', 'tr'), 'Yelda');
});

test('the region decides between voices of one language, and a bare language means its main region', () => {
  const voices = [
    voice('Amélie', 'fr-CA'),
    voice('Jacques', 'fr-FR'),
    voice('Joana', 'pt-PT'),
    voice('Luciana', 'pt-BR'),
  ];
  assert.equal(picked(voices, 'fr'), 'Jacques');
  assert.equal(picked(voices, 'fr-CA'), 'Amélie');
  assert.equal(picked(voices, 'fr-BE'), 'Amélie');
  assert.equal(picked(voices, 'pt'), 'Luciana');
  assert.equal(picked([voice('Nora', 'nb-NO')], 'no'), 'Nora');
  assert.equal(picked([voice('English', 'en-us-nyc')], 'en_US'), 'English');
});

test('the joke voices of macOS lose against its natural voice, and the voice chosen in the system wins', () => {
  const voices = [voice('Albert', 'en-US'), voice('Eddy (English (US))', 'en-US'), voice('Samantha', 'en-US')];
  assert.equal(picked(voices, 'en'), 'Samantha');
  assert.equal(picked([...voices, voice('Ava', 'en-US', { default: true })], 'en'), 'Ava');
  assert.equal(picked([voice('Eddy (German)', 'de-DE'), voice('Anna', 'de-DE')], 'de'), 'Anna');
});

test('long paragraphs become short pieces without losing text', () => {
  const sentence = 'This sentence has a middling length and ends here. ';
  const long = sentence.repeat(40);
  const words = 'word '.repeat(200);
  const solid = '😀'.repeat(300) + 'a';
  const pieces = speechPieces(['Title', ' \n ', '***', long, words, solid], 'en');
  assert.deepEqual([...new Set(pieces.map((piece) => piece.block))], [0, 3, 4, 5]);
  assert.ok(pieces.every((piece) => piece.text.length <= 200));
  const joined = (block) =>
    pieces
      .filter((piece) => piece.block === block)
      .map((piece) => piece.text)
      .join('');
  assert.equal(joined(3), long.trim());
  assert.equal(joined(4), words.trim());
  assert.equal(joined(5), solid);
  assert.ok(pieces.every((piece) => piece.text.isWellFormed()));
  assert.ok(pieces.filter((piece) => piece.block === 3).every((piece) => piece.text.trim().endsWith('.')));
  const ends = pieces.filter((piece) => piece.block === 3);
  assert.equal(ends[0].start, 0);
  assert.equal(ends.at(-1).end, 1);
  assert.equal(speechPieces(['Text'], 'not a language').length, 1);
});

function reader(texts = ['One.', 'Two.', 'Three.']) {
  const said = [];
  const log = { cancelled: 0, changes: [] };
  const engine = {
    speak: (text, on) => said.push({ text, on }),
    cancel: () => {
      log.cancelled++;
      // Chromium reports a cancelled utterance as an error.
      said.at(-1)?.on.failed();
    },
  };
  const aloud = new ReadAloud(speechPieces(texts, 'en'), engine, () =>
    log.changes.push([aloud.state, aloud.current?.block ?? null]),
  );
  return { aloud, said, log };
}

test('reading goes on piece by piece and ends by itself', () => {
  const { aloud, said, log } = reader();
  aloud.start(1);
  said[0].on.end();
  said[1].on.end();
  assert.deepEqual(
    said.map(({ text }) => text),
    ['Two.', 'Three.'],
  );
  assert.equal(aloud.state, 'idle');
  assert.equal(aloud.current, null);
  assert.deepEqual(log.changes, [
    ['speaking', 1],
    ['speaking', 2],
    ['idle', null],
  ]);
});

test('a pause goes on from the last word, also after a second pause', () => {
  const { aloud, said, log } = reader(['One two three four.']);
  aloud.start(0);
  said[0].on.word(4);
  aloud.pause();
  assert.equal(aloud.state, 'paused');
  assert.equal(log.cancelled, 2);
  said[0].on.word(8);
  said[0].on.end();
  assert.equal(said.length, 1);
  aloud.resume();
  assert.equal(said[1].text, 'two three four.');
  said[1].on.word(4);
  aloud.pause();
  aloud.resume();
  assert.equal(said[2].text, 'three four.');
});

test('stop ends the speech, and late events change nothing', () => {
  const { aloud, said, log } = reader();
  aloud.start(0);
  aloud.stop();
  assert.equal(log.cancelled, 2);
  aloud.stop();
  aloud.resume();
  said[0].on.end();
  assert.equal(said.length, 1);
  assert.equal(log.cancelled, 2);
});

test('losing the voice to another page pauses without silencing that page', () => {
  const { aloud, said, log } = reader();
  aloud.start(0);
  said[0].on.end();
  said[1].on.failed();
  assert.equal(aloud.state, 'paused');
  assert.equal(log.cancelled, 1);
  aloud.resume();
  assert.equal(said[2].text, 'Two.');
});

test('closing the reader from a change keeps the next piece silent', () => {
  const said = [];
  const aloud = new ReadAloud(
    speechPieces(['One.', 'Two.'], 'en'),
    { speak: (text, on) => said.push(on), cancel() {} },
    () => {
      if (aloud.current?.block === 1) aloud.stop();
    },
  );
  aloud.start(0);
  said[0].end();
  assert.equal(said.length, 1);
  assert.equal(aloud.state, 'idle');
});
