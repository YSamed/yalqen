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
    await ui.settle();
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

    const point = await ui.center(address);
    for (const type of ['mouseDown', 'mouseUp'])
      ui.window.webContents.sendInputEvent({ type, button: 'right', clickCount: 1, x: point.x, y: point.y });
    await ui.settle();
    assert.ok(ui.actions.some((action) => action.type === 'open-site-info'));
    assert.ok(!ui.actions.some((action) => action.type === 'open-sidebar-context-menu'));
    console.log('PASS: a right click on the address opens the site menu');

    for (const change of [
      { panelCollapsed: true },
      { splitTabIds: ['a', 'b'], splitGroups: [['a', 'b']] },
      { addressInSidebar: false },
      { sidebarVisible: false },
    ]) {
      ui.push({ ...state, ...change });
      await ui.center('.toolbar');
      await ui.eventually(`!document.querySelector('${address}')`);
      await ui.settle();
      assert.equal(layout.chromeHeight, 47);
      ui.push(state);
      await ui.center(address);
    }
    console.log('PASS: a hidden sidebar, a split, a web app and the setting turned off use the toolbar');

    ui.push({ ...state, profile: 'developer', developer: true, modeSwitch: true, tabModes: true });
    await ui.settle();
    assert.equal(await ui.run(`document.querySelectorAll('.panel .navigation button').length`), 5);
    console.log('PASS: a developer window shows only the navigation buttons and the address');
  })(),
);
