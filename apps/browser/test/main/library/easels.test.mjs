import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import easels from '../../../dist/main/library/easels.js';
import { IS_POSIX } from '../../../dist/main/platform.js';

const { EaselStore, easelItem } = easels;
const jpeg = 'data:image/jpeg;base64,/9j/4AAQ';
const clip = { w: 200, h: 100, src: jpeg, url: 'https://a.example/page#x', title: 'A page' };
const note = { kind: 'note', x: 10, y: 20, w: 200, h: 120, text: 'hi' };
const stroke = { kind: 'stroke', color: '#E11D48', width: 3, points: [0, 0, 10.26, 10] };

function withDir(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-easels-'));
  try {
    run(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('items from the page are validated and clips only come from the main process', () => {
  assert.equal(easelItem(note, false).kind, 'note');
  assert.deepEqual(easelItem(stroke, false).points, [0, 0, 10.3, 10]);
  assert.equal(easelItem(stroke, false).color, '#e11d48');
  assert.equal(easelItem({ ...clip, kind: 'clip', x: 0, y: 0 }, false), null);
  assert.equal(easelItem({ ...clip, kind: 'clip', x: 0, y: 0 }, true).url, 'https://a.example/page#x');
  for (const bad of [
    { ...note, text: 'x'.repeat(2001) },
    { ...note, x: Infinity },
    { ...note, w: 5 },
    { ...stroke, color: 'red' },
    { ...stroke, points: [1, 2, 3] },
    { ...stroke, points: [1, 2] },
    { ...stroke, points: Array(4002).fill(1) },
    { ...stroke, width: 99 },
    { kind: 'other' },
    null,
  ])
    assert.equal(easelItem(bad, false), null, JSON.stringify(bad)?.slice(0, 60));
  for (const bad of [
    { ...clip, src: 'data:image/svg+xml;base64,AAAA' },
    { ...clip, src: 'https://evil.example/x.jpg' },
    { ...clip, src: `${jpeg}${'A'.repeat(400_000)}` },
    { ...clip, url: 'javascript:alert(1)' },
  ])
    assert.equal(easelItem({ ...bad, kind: 'clip', x: 0, y: 0 }, true), null, bad.url + bad.src.slice(0, 30));
});

test('images come from the page as JPEG, without a source address', () =>
  withDir((directory) => {
    const image = { kind: 'image', x: 0, y: 0, w: 200, h: 100, src: jpeg, title: 'photo.png' };
    const store = new EaselStore(directory);
    const easel = store.create('Board');
    const added = store.add(easel.id, { ...image, url: 'https://a.example/' });
    assert.deepEqual(added, { ...image, id: added.id });
    assert.equal(store.patch(easel.id, added.id, { w: 400, h: 200 }), true);
    assert.deepEqual(new EaselStore(directory).get(easel.id).items, [{ ...added, w: 400, h: 200 }]);
    for (const src of ['data:image/png;base64,AAAA', 'https://evil.example/x.jpg', `${jpeg}${'A'.repeat(400_000)}`])
      assert.equal(easelItem({ ...image, src }, false), null, src.slice(0, 30));
  }));

test('shapes and plain text are validated, kept and movable', () =>
  withDir((directory) => {
    const arrow = { kind: 'shape', shape: 'arrow', x: 90, y: 80, w: -50, h: -40, color: '#E11D48', width: 3 };
    const text = { ...note, kind: 'text', color: '#22AA55' };
    for (const bad of [
      { ...arrow, shape: 'star' },
      { ...arrow, color: 'red' },
      { ...arrow, width: 0 },
      { ...arrow, w: Infinity },
      { ...text, color: undefined },
      { ...text, text: 'x'.repeat(2001) },
    ])
      assert.equal(easelItem(bad, false), null, JSON.stringify(bad).slice(0, 80));
    const store = new EaselStore(directory);
    const easel = store.create('Board');
    const first = store.add(easel.id, arrow);
    const second = store.add(easel.id, text);
    assert.equal(store.patch(easel.id, first.id, { x: 100, y: 100 }), true);
    assert.deepEqual(new EaselStore(directory).get(easel.id).items, [
      { ...arrow, id: first.id, x: 100, y: 100, color: '#e11d48' },
      { ...text, id: second.id, color: '#22aa55' },
    ]);
  }));

test('easels persist items, patch only allowed fields and keep per-easel caps', () =>
  withDir((directory) => {
    const store = new EaselStore(directory);
    const easel = store.create('  Research \n board ');
    assert.equal(easel.name, 'Research board');
    assert.equal(store.create('   '), null);
    const added = store.add(easel.id, note);
    assert.equal(store.add(easel.id, { ...clip, kind: 'clip', x: 0, y: 0 }), null);
    assert.equal(store.add(easel.id, stroke).kind, 'stroke');
    assert.equal(store.add('missing', note), null);
    assert.equal(store.patch(easel.id, added.id, { x: 50, text: 'changed', id: 'other', kind: 'stroke' }), true);
    const patched = store.get(easel.id).items[0];
    assert.deepEqual([patched.id, patched.kind, patched.x, patched.text], [added.id, 'note', 50, 'changed']);
    assert.equal(store.patch(easel.id, added.id, { x: 'far' }), false);
    assert.equal(store.patch(easel.id, store.get(easel.id).items[1].id, { x: 1 }), false);
    if (IS_POSIX) assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);

    const reopened = new EaselStore(directory);
    assert.deepEqual(reopened.list(), [{ id: easel.id, name: 'Research board', count: 2 }]);
    assert.equal(reopened.removeItems(easel.id, [added.id]), true);
    assert.equal(reopened.removeItems(easel.id, [added.id]), false);
    assert.equal(reopened.rename(easel.id, 'Renamed'), true);
    assert.equal(new EaselStore(directory).get(easel.id).items.length, 1);
    assert.equal(reopened.remove(easel.id), true);
    assert.equal(new EaselStore(directory).list().length, 0);
  }));

test('clips go to the most recently changed easel, which is created when none exists', () =>
  withDir((directory) => {
    const store = new EaselStore(directory);
    const first = store.clip(clip, 'My easel');
    assert.equal(first.easel.name, 'My easel');
    const other = store.create('Other');
    store.add(other.id, note);
    assert.equal(store.clip(clip, 'unused').easel.id, other.id);
    assert.equal(store.get(other.id).items.length, 2);
    assert.notEqual(store.get(other.id).items[1].x, undefined);
  }));

test('caps: easels, items per easel and total file size', () =>
  withDir((directory) => {
    const store = new EaselStore(directory);
    const easel = store.create('Full');
    for (let i = 0; i < 100; i++) assert.ok(store.add(easel.id, note));
    assert.equal(store.add(easel.id, note), null);
    for (let i = 1; i < 20; i++) assert.ok(store.create(`E${i}`));
    assert.equal(store.create('One too many'), null);
    const big = { ...clip, src: `${jpeg}${'A'.repeat(390_000)}`, kind: 'clip', x: 0, y: 0 };
    const roomy = new EaselStore(fs.mkdtempSync(path.join(directory, 'big-')));
    const target = roomy.create('Big');
    let accepted = 0;
    while (roomy.add(target.id, big, true)) accepted++;
    assert.ok(accepted > 5 && accepted < 100, String(accepted));
    assert.ok(fs.statSync(roomy.file).size <= 8 * 1024 * 1024);
  }));

test('undo and redo restore items, including clips, with their ids and order', () =>
  withDir((directory) => {
    const store = new EaselStore(directory);
    const { easel, item } = store.clip(clip, 'Board');
    const added = store.add(easel.id, note);
    store.patch(easel.id, added.id, { x: 99 });
    store.removeItems(easel.id, [item.id]);
    const items = () => store.get(easel.id).items.map(({ id, x }) => [id, x]);
    assert.equal(store.undo(easel.id), true);
    assert.deepEqual(items(), [
      [item.id, item.x],
      [added.id, 99],
    ]);
    store.undo(easel.id);
    assert.equal(items()[1][1], note.x);
    store.redo(easel.id);
    assert.equal(items()[1][1], 99);
    assert.equal(new EaselStore(directory).get(easel.id).items.length, 2);

    store.rename(easel.id, 'Renamed');
    store.undo(easel.id);
    assert.equal(store.get(easel.id).name, 'Renamed');
    assert.equal(items()[1][1], note.x);

    store.add(easel.id, stroke);
    store.redo(easel.id);
    assert.equal(items().length, 3, 'a new change clears redo');
    for (let i = 0; i < 5; i++) assert.equal(store.undo(easel.id), true);
    assert.equal(items().length, 0);
    assert.equal(store.undo('missing'), false);
  }));

test('several items move and go as one undo step, strokes included', () =>
  withDir((directory) => {
    const store = new EaselStore(directory);
    const { easel, item: picture } = store.clip(clip, 'Board');
    const line = store.add(easel.id, stroke);
    const fixed = store.add(easel.id, note);
    const items = () => store.get(easel.id).items;
    const before = items();
    const ids = [picture.id, line.id];
    assert.equal(store.moveItems(easel.id, ids, 5, -3), true);
    assert.deepEqual([items()[0].x, items()[0].y], [picture.x + 5, picture.y - 3]);
    assert.deepEqual(items()[1].points, [5, -3, 15.3, 7]);
    assert.deepEqual(items()[2], fixed);
    assert.equal(store.undo(easel.id), true);
    assert.deepEqual(items(), before);

    for (const [dx, dy] of [
      [NaN, 0],
      ['5', 0],
      [20_000, 0],
    ])
      assert.equal(store.moveItems(easel.id, ids, dx, dy), false, String(dx));
    assert.equal(store.moveItems(easel.id, ['missing'], 1, 1), false);
    assert.deepEqual(items(), before, 'a move that does not fit changes nothing');

    assert.equal(store.removeItems(easel.id, ids), true);
    assert.deepEqual(items(), [fixed]);
    store.undo(easel.id);
    assert.deepEqual(items(), before);
  }));

test('a step that cannot be saved stays available', () =>
  withDir((directory) => {
    const store = new EaselStore(directory);
    const easel = store.create('Board');
    store.add(easel.id, note);
    fs.rmSync(store.file);
    fs.mkdirSync(path.join(store.file, 'blocked'), { recursive: true });
    assert.equal(store.undo(easel.id), false);
    assert.equal(store.get(easel.id).items.length, 1);
    fs.rmSync(store.file, { recursive: true });
    assert.equal(store.undo(easel.id), true);
    assert.equal(store.get(easel.id).items.length, 0);
  }));

test('invalid stored easels and items are dropped on load', () =>
  withDir((directory) => {
    const good = {
      id: 'e1',
      name: 'Good',
      updatedAt: 5,
      items: [
        { ...note, id: 'n1' },
        { ...note, id: 'n2', w: 1 },
      ],
    };
    fs.writeFileSync(
      path.join(directory, 'easels.json'),
      JSON.stringify([good, { ...good, id: 'e2', name: '' }, { ...good, id: 'e1' }, { ...good, id: 'e3', items: 5 }]),
    );
    const store = new EaselStore(directory);
    assert.deepEqual(store.list(), [{ id: 'e1', name: 'Good', count: 1 }]);
    fs.writeFileSync(path.join(directory, 'easels.json'), '{"not":"a list"}');
    assert.equal(new EaselStore(directory).list().length, 0);
  }));
