import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import userScripts from '../../../dist/main/extensions/user-scripts.js';

const { UserScriptFiles, UserScriptStore, globGuard, parseUserScript, planScripts, registrationFor } = userScripts;
const empty = () => ({ version: '1', scripts: [], worlds: [], files: {} });

test('a user script needs an id, matches and one source per js entry', () => {
  assert.throws(() => parseUserScript({ matches: ['<all_urls>'], js: [{ code: '' }] }, false), /non-empty id/);
  assert.throws(() => parseUserScript({ id: '_x', matches: ['<all_urls>'], js: [{ code: '' }] }, false), /'_'/);
  assert.throws(() => parseUserScript({ id: 'a', js: [{ code: '' }] }, false), /'matches'/);
  assert.throws(
    () => parseUserScript({ id: 'a', matches: ['<all_urls>'], js: [{ code: '', file: 'a.js' }] }, false),
    /exactly one/,
  );
  assert.throws(
    () => parseUserScript({ id: 'a', matches: ['<all_urls>'], js: [{ file: '../a.js' }] }, false),
    /invalid file/,
  );
  assert.throws(
    () => parseUserScript({ id: 'a', matches: ['<all_urls>'], js: [{ code: '' }], runAt: 'soon' }, false),
    /runAt/,
  );
  assert.throws(
    () => parseUserScript({ id: 'a', matches: ['<all_urls>'], js: [{ code: '' }], world: 'MAIN', worldId: 'w' }, false),
    /worldId/,
  );
});

test('register refuses duplicates and update merges into an existing script', () => {
  const state = empty();
  const [script] = planScripts(state, [{ id: 'a', matches: ['https://a.example/*'], js: [{ code: '1' }] }], 'register');
  state.scripts.push(script);
  assert.throws(
    () => planScripts(state, [{ id: 'a', matches: ['<all_urls>'], js: [{ code: '' }] }], 'register'),
    /Duplicate/,
  );
  assert.throws(() => planScripts(state, [{ id: 'b', runAt: 'document_start' }], 'update'), /does not exist/);
  const [updated] = planScripts(state, [{ id: 'a', runAt: 'document_start' }], 'update');
  assert.deepEqual(updated, {
    id: 'a',
    matches: ['https://a.example/*'],
    js: [{ code: '1' }],
    runAt: 'document_start',
  });
});

test('a registration maps worlds and defaults like Chrome', () => {
  assert.deepEqual(registrationFor({ id: 'a', matches: ['<all_urls>'] }, ['f.js']), {
    id: 'yalqen-us-a',
    js: ['f.js'],
    matches: ['<all_urls>'],
    allFrames: false,
    runAt: 'document_idle',
    world: 'ISOLATED',
    persistAcrossSessions: true,
  });
  assert.equal(registrationFor({ id: 'a', matches: [], world: 'MAIN' }, []).world, 'MAIN');
});

test('the glob guard runs a script only where its globs allow', () => {
  const guard = globGuard({ id: 'a', includeGlobs: ['https://*.example/*'], excludeGlobs: ['*?skip'] });
  const check = (url) => new Function('location', `return ${guard};`)({ href: url });
  assert.equal(check('https://a.example/page'), true);
  assert.equal(check('https://a.example/page?skip'), false);
  assert.equal(check('https://other.test/'), false);
  assert.equal(globGuard({ id: 'a' }), null);
});

test('files are written by content hash and pruned when no script uses them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yalqen-user-scripts-'));
  await writeFile(join(root, 'own.js'), 'own();');
  const files = new UserScriptFiles(root);
  const [first] = await files.files({ id: 'a', js: [{ code: 'one();' }] });
  const [again] = await files.files({ id: 'b', js: [{ code: 'one();' }] });
  assert.equal(first, again);
  assert.deepEqual(await files.files({ id: 'c', js: [{ file: 'own.js' }] }), ['own.js']);
  const [guarded] = await files.files({ id: 'd', includeGlobs: ['*'], js: [{ file: 'own.js' }, { code: 'two();' }] });
  assert.match(await readFile(join(root, guarded), 'utf8'), /^if \([\s\S]*own\(\);[\s\S]*two\(\);/);
  await files.keepOnly([guarded]);
  assert.deepEqual(await readdir(join(root, 'yalqen-user-scripts')), [guarded.split('/')[1]]);
});

test('the store forgets scripts saved for another extension version', async () => {
  const store = new UserScriptStore(await mkdtemp(join(tmpdir(), 'yalqen-user-script-store-')));
  await store.save('ext', { ...empty(), scripts: [{ id: 'a' }] });
  assert.deepEqual((await store.load('ext', '1')).scripts, [{ id: 'a' }]);
  assert.deepEqual((await store.load('ext', '2')).scripts, []);
});
