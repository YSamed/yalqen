import assert from 'node:assert/strict';
import { browserState, deliver, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const panel = '.panel.card';
const shown = `!!document.querySelector('${panel}')`;
const hidden = `!document.querySelector('${panel}')`;
let held = false;

finish(
  (async () => {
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
    ui.push({ ...state, panelCollapsed: false });
    await hover(700, 400);
    ui.push(state);
    await ui.eventually(hidden);
    console.log('PASS: changing the saved state ends the peek');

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

    ui.push({ ...state, sidebarHoverOpen: false });
    await ui.eventually(`!document.querySelector('.peek-edge')`);
    await hover(3, 400);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.ok(await ui.run(hidden));
    console.log('PASS: with the setting off, the left edge does not open the sidebar');
  })(),
);
