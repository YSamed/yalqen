import assert from 'node:assert/strict';
import { test } from 'node:test';
import translate from '../../../dist/main/tabs/translate.js';

const {
  applyPartScript,
  applyScript,
  applySelectionScript,
  chunkTexts,
  normalizeLanguage,
  parseCollected,
  parseTranslation,
  translatePage,
  restoreScript,
  translateSelection,
  translateTexts,
  TranslationCache,
} = translate;

const reply = (lines, source = 'en') => ({
  ok: true,
  json: async () => [[[lines.join('\n'), 'original', null, null, 1]], null, source],
});

test('texts are grouped by size and count', () => {
  assert.deepEqual(chunkTexts(['a', 'b', 'c']), [[0, 1, 2]]);
  assert.deepEqual(chunkTexts(['x'.repeat(3000), 'y'.repeat(3000)]), [[0], [1]]);
  const many = Array.from({ length: 300 }, () => 'w');
  assert.deepEqual(
    chunkTexts(many).map((chunk) => chunk.length),
    [128, 128, 44],
  );
  assert.deepEqual(chunkTexts([]), []);
});

test('engine responses are joined and their source language read', () => {
  assert.deepEqual(
    parseTranslation([
      [
        ['Merhaba ', 'Hello '],
        ['dünya', 'world'],
      ],
      null,
      'en',
    ]),
    {
      text: 'Merhaba dünya',
      source: 'en',
    },
  );
  assert.equal(parseTranslation('nope'), null);
  assert.equal(parseTranslation([]), null);
  assert.equal(normalizeLanguage('EN'), null);
  assert.equal(normalizeLanguage('en'), 'en');
  assert.equal(normalizeLanguage(null), null);
});

test('collected pages are validated', () => {
  assert.deepEqual(parseCollected({ token: 't', texts: ['a'] }), { token: 't', texts: ['a'] });
  assert.equal(parseCollected({ token: 't', texts: [1] }), null);
  assert.equal(parseCollected(null), null);
});

test('a batch maps back to its texts', async () => {
  const requests = [];
  const fetchLike = async (url, init) => {
    requests.push({ url, body: init.body });
    return reply(['Bir', 'İki', 'Üç']);
  };
  const result = await translateTexts(fetchLike, ['One', 'Two', 'Three'], 'tr');
  assert.deepEqual(result, { texts: ['Bir', 'İki', 'Üç'], source: 'en' });
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /tl=tr/);
  assert.equal(requests[0].body, `q=${encodeURIComponent('One\nTwo\nThree')}`);
});

test('a reshaped batch of two is retried one text at a time', async () => {
  let calls = 0;
  const fetchLike = async (_url, init) => {
    calls++;
    const q = decodeURIComponent(init.body.slice(2));
    return q.includes('\n') ? reply(['Hepsi tek satırda']) : reply([`çeviri:${q}`]);
  };
  const result = await translateTexts(fetchLike, ['a', 'b'], 'tr');
  assert.deepEqual(result.texts, ['çeviri:a', 'çeviri:b']);
  assert.equal(calls, 3);
});

test('a failing engine rejects', async () => {
  await assert.rejects(translateTexts(async () => ({ ok: false, json: async () => null }), ['a'], 'tr'));
});

test('duplicate texts are translated once and mapped back in their original order', async () => {
  const requests = [];
  const input = Array.from({ length: 120 }, (_, index) => (index % 2 ? 'Two' : 'One'));
  const result = await translateTexts(
    async (_url, init) => {
      requests.push(decodeURIComponent(init.body.slice(2)));
      return reply(['Bir', 'İki']);
    },
    input,
    'tr',
  );
  assert.deepEqual(requests, ['One\nTwo']);
  assert.deepEqual(
    result.texts,
    input.map((text) => (text === 'One' ? 'Bir' : 'İki')),
  );

  const again = await translateTexts(async () => reply(['Un', 'Deux'], 'fr'), ['One', 'Two'], 'en');
  assert.deepEqual(again.texts, ['Un', 'Deux']);
});

test('cancellation stops line-by-line retries after a reshaped batch', async () => {
  let cancelled = false;
  let calls = 0;
  const result = await translateTexts(
    async () => {
      calls++;
      cancelled = true;
      return reply(['merged']);
    },
    ['a', 'b'],
    'tr',
    { cancelled: () => cancelled },
  );
  assert.equal(calls, 1);
  assert.deepEqual(result.texts, ['a', 'b']);
});

test('a reshaped batch is split in halves that are retried together', async () => {
  const requests = [];
  const fetchLike = async (_url, init) => {
    const q = decodeURIComponent(init.body.slice(2));
    requests.push(q);
    // The engine merges lines whenever the batch holds the text "b".
    if (q.split('\n').includes('b') && q.includes('\n')) return reply(['merged']);
    return reply(q.split('\n').map((line) => `tr:${line}`));
  };
  const texts = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const result = await translateTexts(fetchLike, texts, 'tr');
  assert.deepEqual(
    result.texts,
    texts.map((text) => `tr:${text}`),
  );
  // One batch, then halves: [a b c d] [e f g h], then [a b] [c d], then [a] [b]. Retrying each text in
  // turn took nine requests, one after another.
  assert.deepEqual(requests, [texts.join('\n'), 'a\nb\nc\nd', 'e\nf\ng\nh', 'a\nb', 'c\nd', 'a', 'b']);
});

test('cancellation during a split retry stops the rest of the batch', async () => {
  let calls = 0;
  const result = await translateTexts(
    async () => {
      calls++;
      return reply([calls === 1 ? 'merged' : 'translated']);
    },
    ['a', 'b', 'c', 'd', 'e'],
    'tr',
    { cancelled: () => calls >= 2 },
  );
  // Both halves were already asked for; neither is split again.
  assert.equal(calls, 3);
  assert.deepEqual(result.texts, ['a', 'b', 'c', 'd', 'e']);
});

test('a failed worker prevents other workers from retrying or starting queued chunks', async () => {
  const pending = [];
  let calls = 0;
  const result = translateTexts(
    async () => {
      calls++;
      if (calls === 1) throw new Error('engine failed');
      return new Promise((resolve) => pending.push(resolve));
    },
    Array.from({ length: 1000 }, (_, index) => `text ${index}`),
    'tr',
  );
  await assert.rejects(result, /engine failed/);
  assert.equal(calls, 4);
  pending.forEach((resolve) => resolve(reply(['merged'])));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 4);
});

test('a cancelled run applies nothing', async () => {
  const scripts = [];
  const target = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_id, [{ code }]) => {
      scripts.push(code);
      return { token: 'tok', texts: ['Hello'] };
    },
  };
  const result = await translatePage(target, async () => reply(['Merhaba']), 'tr', { cancelled: () => true });
  assert.equal(result, null);
  assert.equal(scripts.length, 1);
});

test('a finished run writes each batch under the page token as it arrives', async () => {
  const scripts = [];
  const target = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_id, [{ code }]) => {
      scripts.push(code);
      return scripts.length === 1 ? { token: 'tok', texts: ['Hello'] } : true;
    },
  };
  const result = await translatePage(target, async () => reply(['Merhaba']), 'tr', { cancelled: () => false });
  assert.deepEqual(result, { source: 'en' });
  assert.deepEqual(scripts.slice(1), [applyPartScript('tok', [0], ['Merhaba'])]);
});

test('the first batch reaches the page before later batches come back', async () => {
  const scripts = [];
  const texts = Array.from({ length: 300 }, (_, index) => `line ${index}`);
  const target = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_id, [{ code }]) => {
      scripts.push(code);
      return scripts.length === 1 ? { token: 'tok', texts } : true;
    },
  };
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let calls = 0;
  const fetchLike = async (_url, init) => {
    const lines = decodeURIComponent(init.body.slice(2)).split('\n');
    if (++calls > 1) await gate;
    return reply(lines.map((line) => `tr ${line}`));
  };
  const run = translatePage(target, fetchLike, 'tr', { cancelled: () => false });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(scripts.length, 2);
  assert.match(scripts[1], /tr line 0/);
  release();
  assert.deepEqual(await run, { source: 'en' });
  assert.ok(scripts.length >= 3 && scripts.length <= 4, String(scripts.length));
  const written = scripts.slice(1).join('');
  for (const text of texts) assert.ok(written.includes(`"tr ${text}"`), text);
});

test('a run cancelled after writing puts back only its own changes', async () => {
  const scripts = [];
  let cancelled = false;
  const target = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_id, [{ code }]) => {
      scripts.push(code);
      if (scripts.length === 1) return { token: 'tok', texts: Array.from({ length: 300 }, (_, i) => `t${i}`) };
      cancelled = true;
      return true;
    },
  };
  const fetchLike = async (_url, init) => {
    const lines = decodeURIComponent(init.body.slice(2)).split('\n');
    await new Promise((resolve) => setTimeout(resolve, 5));
    return reply(lines.map((line) => `x${line}`));
  };
  assert.equal(await translatePage(target, fetchLike, 'tr', { cancelled: () => cancelled }), null);
  assert.equal(scripts.at(-1), restoreScript('tok'));
});

test('a failed run puts back what it already wrote and rejects', async () => {
  const scripts = [];
  const target = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_id, [{ code }]) => {
      scripts.push(code);
      return scripts.length === 1 ? { token: 'tok', texts: Array.from({ length: 300 }, (_, i) => `t${i}`) } : true;
    },
  };
  let calls = 0;
  const fetchLike = async (_url, init) => {
    if (++calls > 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { ok: false, json: async () => null };
    }
    return reply(decodeURIComponent(init.body.slice(2)).split('\n'));
  };
  await assert.rejects(translatePage(target, fetchLike, 'tr', { cancelled: () => false }), /request failed/);
  assert.equal(scripts.at(-1), restoreScript('tok'));
});

test('a page replaced mid-run stops the run without restoring anything', async () => {
  const scripts = [];
  const target = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_id, [{ code }]) => {
      scripts.push(code);
      return scripts.length === 1 ? { token: 'tok', texts: Array.from({ length: 300 }, (_, i) => `t${i}`) } : false;
    },
  };
  const fetchLike = async (_url, init) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return reply(decodeURIComponent(init.body.slice(2)).split('\n'));
  };
  assert.equal(await translatePage(target, fetchLike, 'tr', { cancelled: () => false }), null);
  assert.ok(scripts.every((code) => code !== restoreScript('tok')));
});

test('translating again reuses earlier translations without a request', async () => {
  const cache = new TranslationCache();
  const requests = [];
  const fetchLike = async (_url, init) => {
    const q = decodeURIComponent(init.body.slice(2));
    requests.push(q);
    return reply(
      q.split('\n').map((line) => `tr:${line}`),
      'de',
    );
  };
  const first = await translateTexts(fetchLike, ['Hallo', 'Welt'], 'tr', { cache });
  assert.deepEqual(first, { texts: ['tr:Hallo', 'tr:Welt'], source: 'de' });
  const reported = [];
  const second = await translateTexts(fetchLike, ['Welt', 'neu', 'Hallo', 'Welt'], 'tr', {
    cache,
    onTranslated: (indices, texts) => reported.push([indices, texts]),
  });
  assert.deepEqual(second, { texts: ['tr:Welt', 'tr:neu', 'tr:Hallo', 'tr:Welt'], source: 'de' });
  assert.deepEqual(requests, ['Hallo\nWelt', 'neu']);
  assert.deepEqual(reported, [
    [
      [0, 3, 2],
      ['tr:Welt', 'tr:Welt', 'tr:Hallo'],
    ],
    [[1], ['tr:neu']],
  ]);
  await translateTexts(fetchLike, ['Hallo'], 'en', { cache });
  assert.equal(requests.at(-1), 'Hallo');
});

test('the translation cache forgets its oldest entries', () => {
  const cache = new TranslationCache(2);
  cache.set('tr', 'a', { text: 'A', source: 'en' });
  cache.set('tr', 'b', { text: 'B', source: 'en' });
  assert.equal(cache.get('tr', 'a')?.text, 'A');
  cache.set('tr', 'c', { text: 'C', source: 'en' });
  assert.equal(cache.size, 2);
  assert.equal(cache.get('tr', 'b'), undefined);
  assert.equal(cache.get('tr', 'a')?.text, 'A');
  assert.equal(cache.get('en', 'a'), undefined);
});

test('the apply scripts carry the page token and positions', () => {
  assert.match(applyPartScript('tok', [2, 0], ['b', 'a']), /\("tok", \[2,0\], \["b","a"\]\)/);
  assert.match(applyScript('tok', ['a']), /\("tok", \["a"\]\)/);
  assert.match(restoreScript('tok'), /\("tok"\)/);
  assert.match(restoreScript(), /\(null\)/);
});

test('a page with nothing to translate is an error', async () => {
  const target = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async () => ({ token: 'tok', texts: [] }),
  };
  await assert.rejects(translatePage(target, async () => reply([]), 'tr', { cancelled: () => false }));
});

test('a translated selection is applied under its own token', async () => {
  const scripts = [];
  const target = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_id, [{ code }]) => {
      scripts.push(code);
      return scripts.length === 1 ? { token: 'sel', texts: ['Hello', 'world'] } : true;
    },
  };
  assert.equal(await translateSelection(target, async () => reply(['Merhaba', 'dünya']), 'tr'), true);
  assert.equal(scripts[1], applySelectionScript('sel', ['Merhaba', 'dünya']));
  assert.notEqual(scripts[1], applyScript('sel', ['Merhaba', 'dünya']));
});

test('an empty selection is an error', async () => {
  const target = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async () => ({ token: 'sel', texts: [] }),
  };
  await assert.rejects(translateSelection(target, async () => reply([]), 'tr'));
});
