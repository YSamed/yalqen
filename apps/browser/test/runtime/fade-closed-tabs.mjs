import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const look = (selector) => `(() => {
  const { opacity, filter } = getComputedStyle(document.querySelector('${selector}'));
  return opacity + ' ' + filter;
})()`;
const closedRow = look('.row[data-tab-id="c"]');
const closedTile = look('.favorite[data-tab-id="p"] .tile');

finish(
  (async () => {
    const state = browserState([tab('p', { pinned: true, live: false }), tab('a'), tab('c', { live: false })], {
      activeTabId: 'a',
      dimUnloadedTabs: true,
    });
    const ui = await openInterface('fade-closed-tabs', { state });
    await ui.eventually(`!!document.querySelector('.row[data-tab-id="c"]')`);
    await ui.eventually(`${closedRow} === '0.5 grayscale(1)'`);
    await ui.eventually(`${closedTile} === '0.5 grayscale(1)'`);
    assert.equal(await ui.run(look('.row[data-tab-id="a"]')), '1 none');
    console.log('PASS: closed tabs and closed pinned tabs fade to gray, open tabs do not');

    ui.push({ ...state, dimUnloadedTabs: false });
    await ui.eventually(`${closedRow} === '1 none'`);
    await ui.eventually(`${closedTile} === '1 none'`);
    console.log('PASS: with the setting off every tab looks the same');
  })(),
);
