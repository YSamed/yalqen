import assert from 'node:assert/strict';
import { app } from 'electron';
import { finish, loadedView, openTabs } from '../../helpers/interface-harness.mjs';
import menus from '../../../dist/main/window/window-menus.js';
import persistence from '../../../dist/main/tabs/persistence.js';

const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

finish(
  (async () => {
    const { manager, run, eventually, show } = await openTabs('pinning', {
      records: ids.map((id) => ({ id })),
      prepare: async (manager, window) => {
        manager.find('b').view = await loadedView(window, 'Retained tab');
      },
      onAction: (action, manager) => {
        if (action.type !== 'open-tab-menu') return;
        const menu = menus.tabMenuTemplate(
          manager.snapshotFor(action.id),
          action.id === manager.activeTabId,
          {
            togglePin: () => manager.togglePin(action.id),
            toggleMute() {},
            discard() {},
            close() {},
            duplicate() {},
            closeOthers() {},
            closeRight() {},
          },
          { others: false, right: false },
        );
        menu[1].click();
      },
    });
    await eventually("document.querySelectorAll('aside button.select').length === 8");
    for (const [index, id] of ids.entries()) {
      await run(
        `document.querySelector('aside button.select[title="https://${id}.example/"]').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true}))`,
      );
      await eventually(`document.querySelectorAll('aside .favorite').length === ${index + 1}`);
      assert.equal(manager.tabs.filter((tab) => tab.pinnedUrl).length, index + 1);
    }
    await run('document.getAnimations().forEach((animation) => animation.finish())');
    const geometry = await run(`(() => {
      const panel = document.querySelector('aside').getBoundingClientRect();
      return [...document.querySelectorAll('.favorite button')].map(button => {
        const r = button.getBoundingClientRect();
        return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,panelLeft:panel.left,panelRight:panel.right};
      });
    })()`);
    for (const r of geometry) {
      assert.ok(r.left >= r.panelLeft && r.right <= r.panelRight, JSON.stringify(r));
      assert.ok(r.bottom > r.top);
    }
    const saved = manager.toSavedWindow();
    assert.equal(saved.tabs.filter((tab) => tab.pinnedUrl).length, 8);
    assert.deepEqual(
      saved.tabs.map((tab) => tab.pinnedUrl),
      ids.map((id) => `https://${id}.example/`),
    );
    assert.equal(manager.options.closed.length, 0);
    const directory = app.getPath('userData');
    const persisted = new persistence.SessionStore(directory);
    persisted.saveNow({ version: 2, windows: [saved] });
    const restored = new persistence.SessionStore(directory).load();
    assert.equal(restored.windows[0].tabs.filter((tab) => tab.pinnedUrl).length, 8);
    for (const tab of manager.tabs) manager.togglePin(tab.id);
    show();
    await eventually("document.querySelectorAll('aside .row').length === 8");
    assert.equal(await run("document.querySelectorAll('aside .favorite').length"), 0);
    assert.equal(manager.tabs.filter((tab) => tab.pinnedUrl).length, 0);
    assert.equal(manager.count, 8);
    console.log(
      'PASS: eight successive production sidebar pin actions remain visible in the expanded sidebar, including background tabs, persist without a two-pin limit and unpin back into rows',
    );
  })(),
);
