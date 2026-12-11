import assert from 'node:assert/strict';
import { ipcMain } from 'electron';
import types from '../../dist/shared/types.js';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const { IpcChannel } = types;
const address = '.panel .address';

finish(
  (async () => {
    let layout;
    ipcMain.on(IpcChannel.setLayout, (_event, next) => (layout = next));
    const tabs = [tab('a', { canGoBack: true }), tab('b')];
    const state = browserState(tabs, { addressInSidebar: true });
    const ui = await openInterface('address-in-sidebar', { state });
    const label = (text) => `.panel .buttons [aria-label="${text}"]`;

    await ui.center(address);
    assert.equal(await ui.run(`document.querySelector('.toolbar') === null`), true);
    assert.ok(layout.chromeHeight < 10);
    console.log('PASS: the address sits in the sidebar and no toolbar is above the page');

    const { panelWidth } = layout;
    ui.push({ ...state, addressInSidebar: false });
    await ui.center('.toolbar');
    await ui.eventually(() => layout.chromeHeight === 47, 'the page to move below the toolbar');
    assert.equal(layout.panelWidth, panelWidth);
    ui.push(state);
    const field = await ui.center(address);
    const toggle = await ui.center('.panel .buttons .panel-toggle');
    const reload = await ui.center(label('Reload'));
    assert.ok(reload.right <= field.right);
    if (process.platform === 'darwin') assert.ok(toggle.left >= 80);
    assert.equal(toggle.right - toggle.left, 24);
    console.log('PASS: the sidebar keeps its width and the buttons fit beside the traffic lights');

    await ui.click(address);
    await ui.click(label('Back'));
    await ui.click(label('Reload'));
    assert.deepEqual(
      ui.actions.map((action) => action.type).filter((type) => ['open-address', 'go-back', 'reload'].includes(type)),
      ['open-address', 'go-back', 'reload'],
    );
    console.log('PASS: the sidebar address and navigation buttons act on the active tab');

    await ui.click(address, 'right');
    assert.ok(ui.actions.some((action) => action.type === 'open-site-info'));
    assert.ok(!ui.actions.some((action) => action.type === 'open-sidebar-context-menu'));
    console.log('PASS: a right click on the address opens the site menu');

    for (const change of [{ panelCollapsed: true }, { addressInSidebar: false }, { sidebarVisible: false }]) {
      ui.push({ ...state, ...change });
      await ui.center('.toolbar');
      await ui.eventually(`!document.querySelector('${address}')`);
      await ui.eventually(() => layout.chromeHeight === 47, 'the page to move below the toolbar');
      ui.push(state);
      await ui.center(address);
    }
    console.log('PASS: a hidden sidebar, a web app and the setting turned off use the toolbar');

    ui.push({ ...state, activeTabId: 'b', splitTabIds: ['a', 'b'], splitGroups: [['a', 'b']] });
    await ui.eventually(`document.querySelectorAll('.pane-ring').length === 1`);
    assert.equal(await ui.run(`document.querySelector('.toolbar') === null`), true);
    assert.ok(layout.chromeHeight < 10);
    await ui.eventually(`document.querySelector('${address} .label')?.textContent.includes('b.example')`);
    const ring = await ui.center('.pane-ring');
    assert.ok(ring.top < 10);
    ui.push(state);
    await ui.eventually(`!document.querySelector('.pane-ring')`);
    console.log('PASS: a split keeps the sidebar address, which follows the focused pane');

    const drawn = { ...state, drawnCaption: true, windowMenu: true };
    ui.push(drawn);
    await ui.center('.panel .buttons [aria-label="Minimize"]');
    const menu = await ui.center('.menu-button');
    const drawnToggle = await ui.center('.panel .buttons .panel-toggle');
    assert.ok(menu.right <= drawnToggle.left);
    assert.ok(Math.abs(menu.y - drawnToggle.y) <= 1);
    const back = await ui.center('.panel .address-row [aria-label="Back"]');
    const drawnField = await ui.center(address);
    assert.ok(back.right <= drawnField.left);
    const close = await ui.center('.panel .buttons [aria-label="Close Window"]');
    assert.ok(close.right <= drawnField.right + 8);
    await ui.click('.panel .buttons [aria-label="Minimize"]');
    await ui.click('.panel .buttons [aria-label="Maximize"]');
    ui.push({ ...drawn, windowMaximized: true });
    await ui.click('.panel .buttons [aria-label="Restore"]');
    assert.deepEqual(
      ui.actions.filter((action) => action.type === 'window-control').map((action) => action.control),
      ['minimize', 'toggle-maximize', 'toggle-maximize'],
    );
    console.log('PASS: drawn window buttons sit on the top row and navigation moves into the address field');

    ui.push({ ...drawn, panelCollapsed: true });
    await ui.center('.toolbar');
    await ui.center('.caption-corner [aria-label="Minimize"]');
    ui.push(drawn);
    await ui.eventually(`!document.querySelector('.caption-corner')`);
    console.log('PASS: the window buttons move to the corner when the toolbar comes back');

    ui.push({ ...state, profile: 'developer', developer: true, modeSwitch: true, tabModes: true });
    await ui.eventually(`document.querySelectorAll('.panel .navigation button').length === 5`);
    console.log('PASS: a developer window shows only the navigation buttons and the address');
  })(),
);
