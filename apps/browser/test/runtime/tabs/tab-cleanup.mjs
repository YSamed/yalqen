import assert from 'node:assert/strict';
import { finish, loadedView, openTabs, settle } from '../../helpers/interface-harness.mjs';

finish(
  (async () => {
    const cleaned = [];
    const { manager, run, eventually, click, show } = await openTabs('tab-cleanup', {
      records: [
        ...['a', 's', 'm', 'b', 'c', 'd'].map((id) => ({ id })),
        { id: 'p', pinnedUrl: 'https://p.example/', title: 'Pinned' },
      ],
      extra: () => ({ sidebarFooterItems: ['clean-tabs'] }),
      prepare: async (manager, window) => {
        manager.find('b').view = await loadedView(window, 'Loaded tab');
        const playing = await loadedView(window, 'Playing tab');
        playing.webContents.isCurrentlyAudible = () => true;
        manager.find('m').view = playing;
        const hidden = manager.createRecord({ id: 'r', url: 'https://r.example/', title: 'Private' }, true);
        manager.tabs.splice(-1, 0, hidden);
        manager.splits.push(['a', 's']);
        manager.options.onCleaning = (ids) => cleaned.push(ids.filter((id) => manager.find(id)));
      },
      onAction: (action, manager) => {
        if (action.type === 'clean-tabs') void manager.cleanTabs();
      },
    });

    const cleanButton = 'aside .footer-tools .tool-button';
    await eventually(`document.querySelector('${cleanButton}')?.getAttribute('aria-label') === 'Clean 3 tabs'`);
    await click(cleanButton);
    await eventually("!/Tab [bcd]/.test(document.querySelector('aside').textContent)");
    assert.deepEqual(
      manager.tabs.map(({ id }) => id),
      ['a', 's', 'm', 'r', 'p'],
    );
    assert.deepEqual(manager.options.closed.map(({ id }) => id).sort(), ['b', 'c', 'd']);
    assert.equal(manager.activeId, 'a');
    assert.deepEqual(cleaned, [['b', 'c', 'd']], 'the window hears about a cleanup before its tabs close');

    await eventually(`document.querySelector('${cleanButton}').getAttribute('aria-label') === 'No tab to clean'`);
    assert.equal(await run(`document.querySelector('${cleanButton}').disabled`), false);
    await click(cleanButton);
    await settle(200);
    assert.equal(manager.tabs.length, 5);
    assert.equal(cleaned.length, 1);

    manager.tabs.push(manager.createRecord({ id: 'e', url: 'https://e.example/', title: 'Tab e' }));
    show();
    await eventually(`document.querySelector('${cleanButton}')?.getAttribute('aria-label') === 'Clean 1 tab'`);
    console.log(
      'PASS: the sidebar footer clean button stays active and closes loaded and sleeping tabs but keeps the visible, playing, private and pinned ones',
    );
  })(),
);
