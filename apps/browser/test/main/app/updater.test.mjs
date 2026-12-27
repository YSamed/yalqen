import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import updaterModule from '../../../dist/main/app/updater.js';

const { Updater, installWithAppImageEnvironment, updatedByPackageManager } = updaterModule;

test('an AppImage installer launches its child without the old desktop selector and restores the environment', () => {
  const env = { ...process.env, APPIMAGE: '/tmp/Yalqen.AppImage', CHROME_DESKTOP: 'yalqen.desktop' };
  const original = { ...env };
  installWithAppImageEnvironment(
    () => {
      const inherited = execFileSync(
        process.execPath,
        ['-e', 'console.log(JSON.stringify(process.env.CHROME_DESKTOP ?? null))'],
        { env, encoding: 'utf8' },
      );
      assert.equal(JSON.parse(inherited), null);
    },
    env,
    'linux',
  );
  assert.deepEqual(env, original);
});

test('a failed AppImage install restores its selector, and an absent selector stays absent', () => {
  const env = { APPIMAGE: '/tmp/Yalqen.AppImage', CHROME_DESKTOP: 'yalqen.desktop' };
  assert.throws(
    () =>
      installWithAppImageEnvironment(
        () => {
          throw new Error('installer failed');
        },
        env,
        'linux',
      ),
    /installer failed/,
  );
  assert.equal(env.CHROME_DESKTOP, 'yalqen.desktop');
  delete env.CHROME_DESKTOP;
  installWithAppImageEnvironment(() => assert.equal(env.CHROME_DESKTOP, undefined), env, 'linux');
  assert.equal(Object.hasOwn(env, 'CHROME_DESKTOP'), false);
});

test('other platforms and non-AppImage installations retain their desktop environment', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    const env = {
      CHROME_DESKTOP: 'custom.desktop',
      ...(platform === 'linux' ? {} : { APPIMAGE: '/tmp/Yalqen.AppImage' }),
    };
    const original = { ...env };
    installWithAppImageEnvironment(() => assert.deepEqual(env, original), env, platform);
    assert.deepEqual(env, original);
  }
});

class FakeBackend extends EventEmitter {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  logger = console;
  checks = 0;
  installs = 0;

  async checkForUpdates() {
    this.checks++;
    return null;
  }

  quitAndInstall(...args) {
    this.installs++;
    this.installArgs = args;
  }
}

function setup({ automatic = false } = {}) {
  const backend = new FakeBackend();
  const events = [];
  let loads = 0;
  const updater = new Updater({
    load: () => {
      loads++;
      return backend;
    },
    automatic: () => automatic,
    onChange: () => events.push(updater.status()),
    beforeInstall: () => events.push('before-install'),
  });
  return { backend, events, updater, loads: () => loads };
}

test('without a backend nothing is checked or installed', () => {
  const changes = [];
  const updater = new Updater({
    load: null,
    automatic: () => true,
    onChange: () => changes.push(updater.status()),
    beforeInstall: () => changes.push('before-install'),
  });
  updater.check();
  updater.install();
  assert.deepEqual(updater.status(), { state: 'unavailable' });
  assert.deepEqual(changes, []);
});

test('a package-manager install reports that its package manager updates it and never loads the backend', () => {
  const changes = [];
  const updater = new Updater({
    load: null,
    managed: true,
    automatic: () => true,
    onChange: () => changes.push(updater.status()),
    beforeInstall: () => changes.push('before-install'),
  });
  updater.check();
  updater.install();
  assert.deepEqual(updater.status(), { state: 'managed' });
  assert.deepEqual(changes, []);
});

test('only Linux builds outside an AppImage are updated by a package manager', () => {
  assert.equal(updatedByPackageManager({}, 'linux'), true);
  assert.equal(updatedByPackageManager({ APPIMAGE: '/opt/Yalqen.AppImage' }, 'linux'), false);
  assert.equal(updatedByPackageManager({}, 'darwin'), false);
  assert.equal(updatedByPackageManager({}, 'win32'), false);
});

test('the backend loads on the first check and quietly downloads in the background', () => {
  const { backend, updater, loads } = setup();
  assert.equal(loads(), 0);
  updater.check();
  assert.equal(loads(), 1);
  assert.equal(backend.checks, 1);
  assert.equal(backend.autoDownload, true);
  assert.equal(backend.autoInstallOnAppQuit, true);
  assert.equal(backend.logger, null);
  backend.emit('update-not-available');
  updater.check();
  assert.equal(loads(), 1);
  assert.equal(backend.checks, 2);
});

test('backend events become statuses and a ready update can be installed', async () => {
  const { backend, events, updater } = setup();
  updater.check();
  backend.emit('checking-for-update');
  backend.emit('update-available', { version: '0.3.0' });
  backend.emit('download-progress', { percent: 41.7 });
  backend.emit('download-progress', { percent: 41.9 });
  updater.check();
  assert.equal(backend.checks, 1);
  assert.deepEqual(updater.status(), { state: 'downloading', version: '0.3.0', percent: 41 });
  backend.emit('update-downloaded', { version: '0.3.0' });
  updater.check();
  assert.equal(backend.checks, 1);
  assert.deepEqual(updater.status(), { state: 'ready', version: '0.3.0' });
  await updater.install();
  assert.equal(backend.installs, 1);
  assert.deepEqual(backend.installArgs, [true, true], 'a silent install that opens Yalqen again');
  assert.deepEqual(events, [
    { state: 'checking' },
    { state: 'downloading', version: '0.3.0', percent: 0 },
    { state: 'downloading', version: '0.3.0', percent: 41 },
    { state: 'ready', version: '0.3.0' },
    'before-install',
  ]);
});

test(
  'installing from an AppImage hides the desktop selector from the installer only',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const { APPIMAGE, CHROME_DESKTOP } = process.env;
    t.after(() => {
      for (const [name, value] of Object.entries({ APPIMAGE, CHROME_DESKTOP })) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    process.env.APPIMAGE = '/tmp/Yalqen.AppImage';
    process.env.CHROME_DESKTOP = 'yalqen.desktop';
    const { backend, updater } = setup();
    const seen = [];
    backend.quitAndInstall = () => seen.push(process.env.CHROME_DESKTOP);
    updater.check();
    backend.emit('update-downloaded', { version: '0.3.0' });
    await updater.install();
    assert.deepEqual(seen, [undefined]);
    assert.equal(process.env.CHROME_DESKTOP, 'yalqen.desktop');
  },
);

test('cancelling a restart keeps the ready update available and duplicate requests wait', async () => {
  const { backend, updater } = setup();
  updater.check();
  backend.emit('update-downloaded', { version: '0.3.0' });
  let answer;
  let prompts = 0;
  updater.options.beforeInstall = () => {
    prompts++;
    return new Promise((resolve) => {
      answer = resolve;
    });
  };
  const first = updater.install();
  await updater.install();
  assert.equal(prompts, 1);
  assert.equal(backend.installs, 0);
  answer(false);
  await first;
  assert.equal(backend.installs, 0);
  assert.equal(updater.status().state, 'ready');
  const retry = updater.install();
  answer(true);
  await retry;
  assert.equal(backend.installs, 1);
});

test('an update is not installed before it is ready and a failure allows another check', () => {
  const { backend, updater } = setup();
  updater.check();
  updater.install();
  assert.equal(backend.installs, 0);
  const warn = console.warn;
  console.warn = () => {};
  try {
    backend.emit('error', new Error('offline'));
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(updater.status(), { state: 'failed' });
  updater.check();
  assert.equal(backend.checks, 2);
});

test('automatic checks start only when enabled and stop on request', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const off = setup();
  t.mock.timers.tick(updaterModule.FIRST_CHECK_DELAY_MS);
  assert.equal(off.loads(), 0);

  const on = setup({ automatic: true });
  t.mock.timers.tick(updaterModule.FIRST_CHECK_DELAY_MS);
  assert.equal(on.backend.checks, 1);
  on.backend.emit('update-not-available');
  t.mock.timers.tick(updaterModule.CHECK_INTERVAL_MS);
  assert.equal(on.backend.checks, 2);
  on.updater.stop();
  on.backend.emit('update-not-available');
  t.mock.timers.tick(updaterModule.CHECK_INTERVAL_MS);
  assert.equal(on.backend.checks, 2);
});
