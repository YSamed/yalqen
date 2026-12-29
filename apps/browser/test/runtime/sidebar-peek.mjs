import assert from 'node:assert/strict';
import { ipcMain } from 'electron';
import { browserState, deliver, finish, openInterface, tab } from '../helpers/interface-harness.mjs';
import types from '../../dist/shared/types.js';

const panel = '.panel.card';
const shown = `!!document.querySelector('${panel}')`;
const hidden = `!document.querySelector('${panel}')`;
let held = false;
let layout;

finish(
  (async () => {
    ipcMain.on(types.IpcChannel.setLayout, (_event, next) => (layout = next));
    const state = browserState([tab('a')], { panelCollapsed: true });
    const ui = await openInterface('sidebar-peek', { state, invoke: { sidebarPeekHeld: () => held } });
    const hover = (x, y) =>
      deliver(ui.window.webContents, 'keyup', () => {
        ui.window.webContents.sendInputEvent({ type: 'mouseMove', x, y });
        ui.window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F24' });
      });

    await ui.eventually(hidden);
    await hover(3, 400);
    await ui.eventually(shown);
    console.log('PASS: resting the pointer on the left edge opens the hidden sidebar');

    await hover(100, 400);
    await hover(700, 400);
    await ui.eventually(hidden);
    assert.ok(!ui.actions.some((action) => action.type === 'toggle-panel'));
    console.log('PASS: leaving the sidebar hides it again without changing the saved state');

    held = true;
    await hover(3, 400);
    await ui.eventually(shown);
    await hover(700, 400);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.ok(await ui.run(shown));
    held = false;
    await ui.eventually(hidden);
    console.log('PASS: the sidebar stays out while one of its menus is open');

    await hover(3, 400);
    await ui.eventually(shown);
    // The hidden test window slides the sidebar in slowly, so aim inside whatever part of it is out.
    const x = await ui.run(
      `Math.max(2, Math.floor(document.querySelector('${panel}').getBoundingClientRect().right / 2))`,
    );
    await deliver(ui.window.webContents, 'keyup', () => {
      for (const clickCount of [1, 2]) {
        ui.window.webContents.sendInputEvent({ type: 'mouseDown', x, y: 700, button: 'left', clickCount });
        ui.window.webContents.sendInputEvent({ type: 'mouseUp', x, y: 700, button: 'left', clickCount });
      }
      ui.window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F24' });
    });
    assert.equal(ui.actions.filter((action) => action.type === 'toggle-panel').length, 1);
    console.log('PASS: a double-click on the peeked sidebar keeps it open');

    ui.push({ ...state, panelCollapsed: false });
    await hover(700, 400);
    ui.push(state);
    await ui.eventually(hidden);
    console.log('PASS: changing the saved state ends the peek');

    const doubleClick = (x, y) =>
      deliver(ui.window.webContents, 'keyup', () => {
        for (const clickCount of [1, 2]) {
          ui.window.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount });
          ui.window.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount });
        }
        ui.window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F24' });
      });
    const toggles = () => ui.actions.filter((action) => action.type === 'toggle-panel').length;
    const kept = { ...state, panelCollapsed: false };
    ui.push(kept);
    await ui.eventually(`document.querySelector('${panel}').getBoundingClientRect().right > 150`);
    const row = await ui.run(`(() => {
      const r = document.querySelector('.row').getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()`);
    let before = toggles();
    await doubleClick(row.x, row.y);
    assert.equal(toggles(), before, 'a double-click on a tab row leaves the sidebar alone');
    await doubleClick(100, 700);
    assert.equal(toggles(), before + 1);
    assert.equal(ui.actions.findLast((action) => action.type === 'toggle-panel').opensOnHover, true);
    ui.push(state);
    // On the macOS CI runner the pointer counts as gone after the layout change, so place it on the sidebar again.
    await hover(100, 400);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.ok(await ui.run(shown), 'the released sidebar stays out while the pointer is on it');
    await hover(700, 400);
    await ui.eventually(hidden);
    console.log('PASS: a double-click on a kept sidebar hands it back to the hover peek');

    ui.push(kept);
    await ui.eventually(`document.querySelector('${panel}')?.getBoundingClientRect().right > 150`);
    await ui.run(`document.querySelector('.panel-toggle').click()`);
    assert.deepEqual(
      ui.actions.findLast((action) => action.type === 'toggle-panel'),
      { type: 'toggle-panel' },
    );
    ui.push({ ...state, sidebarHoverOpen: false });
    await ui.eventually(hidden);
    console.log('PASS: the sidebar button hides the sidebar without the hover peek');
    ui.push(state);

    const split = {
      ...state,
      tabs: [tab('a'), tab('b')],
      activeTabId: 'b',
      splitTabIds: ['a', 'b'],
      splitGroups: [['a', 'b']],
    };
    ui.push(split);
    await ui.eventually(`!!document.querySelector('.pane-ring')`);
    await ui.run(`window.ringEdges = new Set();
      window.sampling = true;
      (function sample() {
        const ring = document.querySelector('.pane-ring');
        if (ring) window.ringEdges.add(Math.round(ring.getBoundingClientRect().right));
        if (window.sampling) requestAnimationFrame(sample);
      })();
      undefined`);
    await hover(3, 400);
    await ui.eventually(shown);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await hover(700, 400);
    await ui.eventually(hidden);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const edges = await ui.run('window.sampling = false; [...window.ringEdges]');
    assert.equal(edges.length, 1, `right pane edge moved during the peek: ${edges}`);
    console.log('PASS: in split view the right pane keeps its edge while the sidebar slides');
    ui.push(state);

    ui.push({ ...state, windowMaximized: true });
    const inset = (process.env.YALQEN_TARGET_PLATFORM ?? process.platform) === 'darwin' ? 7 : 0;
    await ui.eventually(() => layout.pageInset === inset, 'the maximized layout');
    assert.ok(layout.panelWidth >= 1, 'the page view leaves the screen edge to the interface');
    await hover(0, 400);
    await ui.eventually(shown);
    await hover(700, 400);
    await ui.eventually(hidden);
    console.log('PASS: in a maximized window the screen edge opens the hidden sidebar');

    ui.push({ ...state, sidebarHoverOpen: false });
    await ui.eventually(`!document.querySelector('.peek-edge')`);
    await hover(3, 400);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.ok(await ui.run(hidden));
    console.log('PASS: with the setting off, the left edge does not open the sidebar');
  })(),
);
