import assert from 'node:assert/strict';
import { test } from 'node:test';
import startup from '../../../dist/main/app/startup-windows.js';

const site = 'https://work.example/';
const pin = { id: 'pin', url: site + 'child', pinnedUrl: site };
const other = { id: 'other', url: 'https://example.com/' };

function launch(saved, external, webAppFollows, startupBehavior = 'pages') {
  const windows = [];
  const opened = [];
  let receive;
  let current;
  const settings = {
    startupBehavior,
    startupUrls: [site + 'start'],
    spaceRules: [{ host: 'work.example', path: '', space: 'work' }],
    miniWindow: false,
  };
  startup.openStartupWindows(
    {
      settings: { get: () => settings },
      workspaces: { spaces: () => [{ id: 'work' }] },
      openWindow(options) {
        windows.push(options);
        current = {
          window: { isDestroyed: () => false },
          tabs: { open: (url, { space }) => opened.push({ url, space }) },
          focus() {},
        };
        return current;
      },
    },
    {
      saved,
      mainWindow: () => current,
      externalUrls: {
        deliverTo(callback) {
          receive = callback;
          return external;
        },
      },
      webAppStore: { list: () => [] },
      webAppFollows,
    },
  );
  return { windows, opened, receive, settings };
}

test('startup keeps pins at home and applies space rules only to incoming links', () => {
  const state = launch({ windows: [{ tabs: [pin, other] }, { tabs: [other] }] }, [site + 'external']);
  assert.equal(state.windows.length, 1);
  const window = state.windows[0];
  assert.deepEqual(
    window.saved.tabs.map((tab) => tab.url),
    [site],
  );
  assert.equal(window.url, site + 'start');
  assert.equal(window.space, undefined);
  assert.deepEqual(state.opened, [{ url: site + 'external', space: 'work' }]);
  state.settings.spaceRules = [];
  state.receive([site + 'later']);
  assert.deepEqual(state.opened[1], { url: site + 'later', space: undefined });
});

test('resuming restores all saved windows before delivering external links without the startup page', () => {
  const saved = { resume: true, windows: [{ tabs: [pin] }, { tabs: [other], main: true }] };
  const state = launch(saved, [site]);
  assert.deepEqual(
    state.windows.map((options) => options.saved),
    saved.windows,
  );
  assert.ok(state.windows.every((options) => options.url === undefined));
  assert.deepEqual(state.opened, [{ url: site, space: 'work' }]);
});

test('a web app launcher adds no empty window and still brings the saved windows back', () => {
  assert.equal(launch(null, [], true, 'restore').windows.length, 0);
  assert.equal(launch(null, [], false, 'restore').windows.length, 1);
  assert.equal(launch({ windows: [{ tabs: [other] }] }, [], true, 'restore').windows.length, 1);
  assert.equal(launch(null, [site], true, 'restore').windows.length, 1);
});
