import assert from 'node:assert/strict';
import { test } from 'node:test';
import module from '../../../dist/main/window/extension-actions.js';

function setup({ pins, isPrivate = false }) {
  let settings = { pinnedExtensions: pins };
  const loaded = ['a', 'b', 'c'].map((id) => ({ id, title: id, icon: null, popupUrl: null, optionsUrl: null }));
  const app = {
    settings: { get: () => settings },
    updateSettings: (patch) => (settings = { ...settings, ...patch }),
    extensions: { actions: () => loaded },
    extensionBridge: { actionState: () => null, sidePanelUrl: () => null, opensSidePanelOnAction: () => false },
  };
  const owner = { isPrivate, tabs: { activeContents: () => null } };
  const actions = new module.ExtensionActions(owner, app, () => null);
  return { pin: (id) => (actions.pinExtension(id), settings.pinnedExtensions) };
}

test('a dropped extension is pinned first and keeps pins whose extension is off', () => {
  assert.deepEqual(setup({ pins: ['off', 'a'] }).pin('c'), ['c', 'off', 'a']);
});

test('a private window does not change the pins', () => {
  assert.deepEqual(setup({ pins: ['a'], isPrivate: true }).pin('b'), ['a']);
});
