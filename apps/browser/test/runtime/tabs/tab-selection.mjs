import assert from 'node:assert/strict';
import { finish, loadedView, openTabs } from '../../helpers/interface-harness.mjs';

finish(
  (async () => {
    const { manager, eventually, click, key } = await openTabs('tab-selection', {
      records: ['a', 'b', 'c', 'd'].map((id) => ({ id })),
      prepare: async (manager, window) => {
        manager.find('b').view = await loadedView(window, 'Retained tab');
      },
      onAction: (action, manager) => {
        if (action.type === 'select-tab') manager.selectTab(action.id, action.mode);
        else if (action.type === 'clear-tab-selection') manager.clearSelection();
      },
    });
    await eventually("document.querySelectorAll('aside button.select').length === 4");
    const toggleModifier = process.platform === 'darwin' ? 'meta' : 'control';
    await click('aside button.select[title="https://c.example/"]', 'left', [toggleModifier]);
    await eventually("document.querySelectorAll('aside button.select[aria-pressed=true]').length === 2");
    assert.deepEqual(manager.selectedTabIds, ['a', 'c']);
    await click('aside button.select[title="https://d.example/"]', 'left', ['shift']);
    await eventually(
      "document.querySelector('aside button.select[title=\"https://d.example/\"]').getAttribute('aria-pressed') === 'true'",
    );
    assert.deepEqual(manager.selectedTabIds, ['c', 'd']);
    await key('Escape');
    await eventually("document.querySelectorAll('aside button.select[aria-pressed=true]').length === 0");
    await click('aside button.select[title="https://c.example/"]', 'left', [toggleModifier]);
    await eventually("document.querySelectorAll('aside button.select[aria-pressed=true]').length === 2");
    await manager.closeSelected();
    await eventually("document.querySelectorAll('aside button.select').length === 2");
    assert.deepEqual(
      manager.tabs.map(({ id }) => id),
      ['b', 'd'],
    );
    assert.deepEqual(
      manager.options.closed.map(({ id }) => id),
      ['c', 'a'],
    );
    console.log(
      'PASS: production Svelte sidebar handles real Cmd/Ctrl/Shift selection, pressed states, Escape clearing and selected close',
    );
  })(),
);
