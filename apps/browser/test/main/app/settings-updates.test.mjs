import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const nativeTheme = { themeSource: 'system' };
const resolvers = [];
require('electron');
require.cache[require.resolve('electron')].exports = {
  nativeTheme,
  app: { configureHostResolver: (options) => resolvers.push(options.secureDnsMode) },
};
const { createSettingsUpdater } = require('../../../dist/main/app/settings-updates.js');

const START = {
  theme: 'system',
  shortcuts: {},
  threatProtection: false,
  defaultZoom: 1,
  secureDns: 'automatic',
  proxy: { mode: 'off' },
  darkSites: false,
  darkSitesAlways: [],
  darkSitesNever: [],
  accentColor: 'mint',
  discardAfterMinutes: 30,
  keepAwakeSites: [],
  historyMonths: 12,
  sameTabsEveryWindow: false,
  autoUpdate: true,
  autoUpdateExtensions: true,
  screenshotsInDownloads: false,
  agentBridge: false,
  agentOrigins: [],
  agentTracing: false,
  adBlocking: true,
  blockThirdPartyCookies: false,
  syncFolder: null,
};
// These run after every saved change, whatever it was.
const ALWAYS = ['proxy', 'adblock', 'cookies', 'push', 'broadcast', 'sync changed'];

function setup({ update = (values, patch) => ({ ...values, ...patch }), extensions = true } = {}) {
  const calls = [];
  const note =
    (name) =>
    (...args) => {
      calls.push(name);
      return args[0];
    };
  let values = START;
  const window = {
    tabs: {
      applyDefaultZoom: note('zoom'),
      refreshPageColors: note('page colors'),
      syncNewTabMarkColors: note('mark colors'),
      applyFreezeSetting: note('freeze'),
      syncAgent: note('agent tabs'),
      refreshRequestRules: note('request rules'),
    },
  };
  const updateSettings = createSettingsUpdater({
    settings: {
      get: () => values,
      update: (patch) => {
        const next = update(values, patch);
        if (next) values = next;
        return next;
      },
    },
    registry: { each: (run) => run(window), pushState: note('push'), reloadPages: note('reload history') },
    threatLists: { update: note('threat lists') },
    proxy: { apply: note('proxy') },
    boosts: { refreshAll: note('boosts') },
    profileStores: { loaded: () => [{ history: { expire: note('expire') } }] },
    sharedTabs: { join: note('join'), leave: note('leave') },
    updater: { schedule: note('updater') },
    extensions: extensions ? { scheduleUpdates: note('extension updates') } : null,
    screenshots: { setEnabled: () => {} },
    agentBridge: { sync: note('agent bridge') },
    adBlocker: { setEnabled: note('adblock') },
    extensionBridge: { privacyChanged: (service) => calls.push(`privacy ${service}`) },
    privacyServices: {
      changed: (previous, next) => (previous.savePasswords === next.savePasswords ? [] : ['passwordSavingEnabled']),
    },
    folderSync: () => ({ start: note('sync start'), changed: note('sync changed') }),
    blockCookies: note('cookies'),
    refreshAppMenu: note('menu'),
    broadcast: note('broadcast'),
  });
  return { calls, updateSettings };
}

const effectsOf = (patch, options) => {
  const { calls, updateSettings } = setup(options);
  updateSettings(patch);
  return calls.filter((call) => !ALWAYS.includes(call));
};

test('a change that saves nothing or fails to save has no effect', () => {
  for (const update of [(values) => values, () => null]) {
    const { calls, updateSettings } = setup({ update });
    updateSettings({ theme: 'dark' });
    assert.deepEqual(calls, []);
  }
});

test('every saved change reaches the windows, the settings pages and the sync folder', () => {
  const { calls, updateSettings } = setup();
  assert.equal(updateSettings({ theme: 'dark' }).theme, 'dark');
  assert.deepEqual(calls, ALWAYS);
  assert.equal(nativeTheme.themeSource, 'dark');
});

test('each setting only wakes the parts that follow it', () => {
  const expected = [
    [{ shortcuts: { newTab: 'Cmd+Y' } }, ['menu']],
    [{ threatProtection: true }, ['threat lists']],
    [{ defaultZoom: 1.25 }, ['zoom']],
    [{ darkSites: true }, ['menu', 'boosts', 'page colors']],
    [{ darkSitesNever: ['https://a.example'] }, ['boosts', 'page colors']],
    [{ accentColor: 'ocean' }, ['mark colors']],
    [{ discardAfterMinutes: 0 }, ['freeze']],
    [{ discardAfterMinutes: 15 }, []],
    [{ keepAwakeSites: ['https://a.example'] }, ['freeze']],
    [{ historyMonths: 0 }, ['expire', 'reload history']],
    [{ sameTabsEveryWindow: true }, ['join']],
    [{ autoUpdate: false }, ['updater']],
    [{ autoUpdateExtensions: false }, ['extension updates']],
    [{ agentBridge: true, agentOrigins: ['https://a.example'] }, ['agent bridge']],
    [{ agentOrigins: ['https://a.example'] }, ['agent tabs']],
    [{ agentTracing: true }, ['request rules']],
    [{ savePasswords: false }, ['privacy passwordSavingEnabled']],
  ];
  for (const [patch, effects] of expected) assert.deepEqual(effectsOf(patch), effects, JSON.stringify(patch));
});

test('secure DNS is only configured when it changes', () => {
  resolvers.length = 0;
  effectsOf({ theme: 'light' });
  assert.deepEqual(resolvers, []);
  effectsOf({ secureDns: 'off' });
  assert.deepEqual(resolvers, ['off']);
});

test('a new sync folder restarts sync, and leaving shared tabs splits the windows', () => {
  const { calls, updateSettings } = setup({ extensions: false });
  updateSettings({ sameTabsEveryWindow: true, syncFolder: '/sync', autoUpdateExtensions: false });
  assert.ok(calls.includes('sync start') && !calls.includes('sync changed') && !calls.includes('extension updates'));
  calls.length = 0;
  updateSettings({ sameTabsEveryWindow: false });
  assert.ok(calls.includes('leave') && calls.includes('sync changed'));
});
