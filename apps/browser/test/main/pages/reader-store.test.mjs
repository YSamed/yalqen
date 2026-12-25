import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import readerStore from '../../../dist/main/pages/reader-store.js';
import reader from '../../../dist/shared/reader.js';

const { MAX_READER_SITES, ReaderStore } = readerStore;
const { DEFAULT_READER_STYLE } = reader;
const style = { size: 26, easy: true, color: 'sepia', always: true };

function withDir(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-reader-store-'));
  try {
    run(directory, () => JSON.parse(fs.readFileSync(path.join(directory, 'reader.json'), 'utf8')));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('each site keeps its own look, and defaults leave no trace', () =>
  withDir((directory, saved) => {
    const store = new ReaderStore(directory);
    store.set('https://a.example/one?x#y', style);
    store.set('https://b.example/', { ...style, always: false });
    store.set('yalqen://newtab/', style);
    store.set('https://c.example/', { ...style, size: 500 });
    store.set('https://d.example/', 'x');
    store.saveNow();
    assert.deepEqual(Object.keys(saved().sites), ['https://a.example', 'https://b.example']);

    const again = new ReaderStore(directory);
    assert.deepEqual(again.get('https://a.example/two'), style);
    assert.deepEqual(again.get('http://a.example/two'), DEFAULT_READER_STYLE);
    assert.deepEqual(again.get('about:blank'), DEFAULT_READER_STYLE);
    again.get('https://a.example/').size = 16;
    assert.equal(again.get('https://a.example/').size, 26);
    again.set('https://a.example/', DEFAULT_READER_STYLE);
    again.saveNow();
    assert.deepEqual(Object.keys(saved().sites), ['https://b.example']);
  }));

test('articles open by themselves only where asked, and never the front page', () => {
  const store = new ReaderStore(null);
  store.set('https://a.example/', style);
  store.set('https://b.example/', { ...style, always: false });
  assert.equal(store.opens('https://a.example/news/1'), true);
  assert.equal(store.opens('https://a.example/?p=12'), true);
  assert.equal(store.opens('https://a.example/'), false);
  assert.equal(store.opens('https://b.example/news/1'), false);
  assert.equal(store.opens('about:blank'), false);
});

test('the list stays short and drops the site changed longest ago', () => {
  const store = new ReaderStore(null);
  for (let i = 0; i < MAX_READER_SITES; i++) store.set(`https://s${i}.example/`, style);
  store.set('https://s0.example/', { ...style, size: 30 });
  store.set('https://new.example/', style);
  assert.equal(store.get('https://s0.example/').size, 30);
  assert.deepEqual(store.get('https://s1.example/'), DEFAULT_READER_STYLE);
  assert.deepEqual(store.get('https://new.example/'), style);
});

test('a damaged or edited file is read only where it makes sense', () =>
  withDir((directory) => {
    const file = path.join(directory, 'reader.json');
    const sites = { 'https://a.example': style, 'https://b.example/path': style, 'https://c.example': { size: 1 } };
    fs.writeFileSync(file, JSON.stringify({ version: 1, sites }));
    const store = new ReaderStore(directory);
    assert.deepEqual(store.get('https://a.example/'), style);
    assert.deepEqual(store.get('https://b.example/'), DEFAULT_READER_STYLE);
    assert.deepEqual(store.get('https://c.example/'), DEFAULT_READER_STYLE);
    for (const text of ['{', 'null', '{"version":1}', '{"version":2,"sites":{"https://a.example":{}}}']) {
      fs.writeFileSync(file, text);
      assert.deepEqual(new ReaderStore(directory).get('https://a.example/'), DEFAULT_READER_STYLE);
    }
  }));
