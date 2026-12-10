import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import sitePrompts from '../../../dist/main/window/site-prompts.js';

const { messageRequest } = sitePrompts;

const ids = (request) => request.actions.map((action) => [action.id, action.icon]);

test('a message box becomes a bubble with the default first and cancel last', () => {
  const { request, cancel } = messageRequest(
    {
      message: 'Save password for example.com?',
      detail: 'Username: ada',
      buttons: ['Save', 'Never', 'Not now'],
      defaultId: 0,
      cancelId: 2,
    },
    { badge: ['key'], icons: ['check', 'block', 'clock'], keepOnNavigation: true },
  );
  assert.equal(cancel, 2);
  assert.deepEqual(ids(request), [
    ['0', 'check'],
    ['1', 'block'],
    ['2', 'clock'],
  ]);
  assert.equal(request.title, 'Save password for example.com?');
  assert.equal(request.detail, 'Username: ada');
  assert.equal(request.dismissAs, '2');
  assert.equal(request.keepOnNavigation, true);
});

test('a cancel-first box keeps the original indexes but lists the action first', () => {
  const { request, cancel } = messageRequest(
    { message: 'Install Notes?', detail: 'long text', buttons: ['Cancel', 'Install'], defaultId: 1, cancelId: 0 },
    { badge: ['plus'], icons: ['close', 'plus'], detail: 'https://notes.example/' },
  );
  assert.equal(cancel, 0);
  assert.deepEqual(ids(request), [
    ['1', 'plus'],
    ['0', 'close'],
  ]);
  assert.equal(request.detail, 'https://notes.example/');
});

test('a warning whose safe choice is the default lists the safe choice first, once', () => {
  const { request } = messageRequest(
    { message: 'Insecure redirect', buttons: ['Go back', 'Continue with HTTP'], defaultId: 0, cancelId: 0 },
    { badge: ['warning'], icons: ['back', 'external'] },
  );
  assert.deepEqual(ids(request), [
    ['0', 'back'],
    ['1', 'external'],
  ]);
  assert.equal(request.dismissAs, '0');
});

function promptsWithFakeElectron() {
  const require = createRequire(import.meta.url);
  const electronPath = require.resolve('electron');
  const real = require.cache[electronPath];
  require.cache[electronPath] = {
    id: electronPath,
    filename: electronPath,
    loaded: true,
    exports: { ipcMain: { on() {}, off() {} } },
  };
  const modulePath = require.resolve('../../../dist/main/window/site-prompts.js');
  delete require.cache[modulePath];
  const { SitePrompts } = require(modulePath);
  delete require.cache[modulePath];
  if (real) require.cache[electronPath] = real;
  else delete require.cache[electronPath];
  return new SitePrompts({
    preload: '',
    page: '',
    windowFor: () => ({
      window: {},
      active: false,
      pageArea: { x: 0, y: 0, width: 0, height: 0 },
      favicon: null,
      tint: null,
    }),
    changed: () => {},
    openSettings: () => {},
  });
}

function fakeContents() {
  const contents = new EventEmitter();
  contents.isDestroyed = () => false;
  return contents;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a prompt the user started goes ahead of one waiting behind the chip, which comes back after it', async () => {
  const prompts = promptsWithFakeElectron();
  const contents = fakeContents();
  const drm = prompts.ask(contents, { title: 'DRM', badge: ['shield'], actions: [] });
  await tick();
  const waiting = prompts.badgeFor(contents);
  const install = prompts.ask(contents, { title: 'Install', badge: ['plus'], actions: [], userStarted: true });
  assert.deepEqual(prompts.badgeFor(contents).icons, ['plus']);
  prompts.finish(prompts.pending.get(contents), '1');
  assert.equal(await install, '1');
  assert.equal(prompts.badgeFor(contents).id, waiting.id);
  prompts.finish(prompts.pending.get(contents), 'allow');
  assert.equal(await drm, 'allow');
  assert.equal(prompts.badgeFor(contents), null);
});

test('leaving the page settles both the shown and the waiting prompt', async () => {
  const prompts = promptsWithFakeElectron();
  const contents = fakeContents();
  const drm = prompts.ask(contents, { title: 'DRM', badge: ['shield'], actions: [] });
  await tick();
  const install = prompts.ask(contents, { title: 'Install', badge: ['plus'], actions: [], userStarted: true });
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.deepEqual(await Promise.all([drm, install]), [null, null]);
  assert.equal(prompts.badgeFor(contents), null);
});

test('only site permission prompts carry the site settings row', () => {
  const { request } = messageRequest(
    { message: 'Install?', buttons: ['Cancel', 'Install'], defaultId: 1, cancelId: 0 },
    { badge: ['plus'], icons: ['close', 'plus'], title: 'Short title', userStarted: true },
  );
  assert.equal(request.siteSettings, undefined);
  assert.equal(request.title, 'Short title');
  assert.equal(request.userStarted, true);
});
