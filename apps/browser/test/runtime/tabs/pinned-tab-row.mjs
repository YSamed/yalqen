import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../../helpers/interface-harness.mjs';

const count = (selector) => `document.querySelectorAll('.panel.card ${selector}').length`;

finish(
  (async () => {
    const state = browserState([tab('p', { pinned: true }), tab('a')], { activeTabId: 'p', listOrder: ['a'] });
    const ui = await openInterface('pinned-tab-row', { state });
    await ui.eventually(`${count('.row[data-tab-id="a"]')} === 1`);
    assert.equal(await ui.run(count('.favorite[data-tab-id="p"]')), 1);
    assert.equal(await ui.run(count('.row[data-tab-id="p"]')), 0);
    console.log('PASS: an open pinned tab without a row stays in its tile');

    ui.push({ ...state, splitGroups: [['p', 'a']], splitTabIds: ['p', 'a'] });
    await ui.eventually(`${count('.row[data-tab-id="a"] .split-half')} === 2`);
    assert.equal(await ui.run(count('.row[data-tab-id="p"]')), 0);
    console.log('PASS: a split with such a tab shows on the row of the other tab');
  })(),
);
