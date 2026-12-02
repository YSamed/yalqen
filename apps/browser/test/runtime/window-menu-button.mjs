import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const menu = '.menu-button button';

finish(
  (async () => {
    const state = browserState([tab('a')], { windowMenu: true });
    const ui = await openInterface('window-menu-button', { state });

    await ui.click(menu);
    assert.ok(ui.actions.some((action) => action.type === 'open-app-menu'));
    console.log('PASS: with the sidebar open, the menu button opens the menu');

    ui.push({ ...state, panelCollapsed: true });
    await ui.eventually(`!document.querySelector('${menu}')`);
    await ui.center('.toolbar .panel-toggle');
    console.log('PASS: with the sidebar collapsed, the menu button is gone and the sidebar toggle stays');

    ui.push(state);
    await ui.center(menu);
    console.log('PASS: opening the sidebar brings the menu button back');
  })(),
);
