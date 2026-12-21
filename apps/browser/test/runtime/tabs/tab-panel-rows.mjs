import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../../helpers/interface-harness.mjs';

finish(
  (async () => {
    const ui = await openInterface('tab-panel-rows', {
      state: browserState([tab('a'), tab('b'), tab('c', { group: 'Work' })], {
        tabGroups: [{ name: 'Work', collapsed: false, count: 1, parent: null }],
        splitGroups: [['a', 'b']],
        splitTabIds: ['a', 'b'],
      }),
    });

    async function rename(next, key) {
      await ui.run("document.querySelector('aside .group-heading').focus()");
      await ui.key('F2');
      await ui.eventually("document.activeElement.matches('aside .group-rename')");
      assert.equal(await ui.run('document.activeElement.value'), 'Work');
      await ui.type(next);
      await ui.key(key);
      await ui.eventually("!!document.querySelector('aside .group-heading')");
    }
    const renames = () => ui.actions.filter((action) => action.type === 'rename-tab-group');
    await rename('Discard', 'Escape');
    assert.deepEqual(renames(), []);
    await rename('Docs', 'Return');
    assert.deepEqual(renames(), [{ type: 'rename-tab-group', name: 'Work', next: 'Docs' }]);

    const second = 'aside .split-row .split-half:nth-child(2)';
    assert.equal(await ui.run("document.querySelectorAll('aside .split-row .split-select').length"), 2);
    await ui.mouse('mouseMove', await ui.center(second + ' .split-select'));
    await ui.eventually(`getComputedStyle(document.querySelector('${second} .favicon')).visibility === 'hidden'`);
    await ui.click(second + ' .split-select');
    await ui.click(second + ' .split-close');
    assert.deepEqual(
      ui.actions.filter(({ type }) => type === 'activate-tab' || type === 'close-tab'),
      [
        { type: 'activate-tab', id: 'b', animate: true },
        { type: 'close-tab', id: 'b' },
      ],
    );
    console.log('PASS: folder rename, cancellation, and split row actions');
  })(),
);
