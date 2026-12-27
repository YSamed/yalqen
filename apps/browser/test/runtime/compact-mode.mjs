import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';
import types from '../../dist/shared/types.js';

const toolbar = `!!document.querySelector('header.toolbar')`;
const sidebar = `!!document.querySelector('.panel.card')`;
const away = { leftEdge: false, topEdge: false, sidebar: false, toolbar: false };

finish(
  (async () => {
    const state = browserState([tab('a'), tab('b', { audible: true })], { compactMode: true, drawnCaption: true });
    const ui = await openInterface('compact-mode', { state, invoke: { sidebarPeekHeld: () => false } });
    const point = (next) => ui.window.webContents.send(types.IpcChannel.compactPointer, { ...away, ...next });

    await ui.eventually(`document.querySelectorAll('.panel.card .row').length === 2`);
    assert.equal(await ui.run(`Math.round(document.querySelector('.panel.card').getBoundingClientRect().width)`), 50);
    assert.equal(await ui.run(`document.querySelectorAll('.panel.card .row .title').length`), 0);
    console.log('PASS: the compact sidebar is one column of icons without titles');

    await ui.run(`document.querySelector('[data-tab-id="b"] button').click()`);
    assert.ok(ui.actions.some((action) => action.type === 'activate-tab' && action.id === 'b'));
    assert.ok(!ui.actions.some((action) => action.type === 'toggle-mute'));
    console.log('PASS: the icon of a tab that plays sound opens the tab instead of muting it');

    ui.push({ ...state, panelCollapsed: true });
    await ui.eventually(`!(${toolbar}) && !(${sidebar})`);
    console.log('PASS: hiding the compact sidebar also hides the toolbar');

    point({ topEdge: true, toolbar: true });
    await ui.eventually(`${toolbar} && !(${sidebar})`);
    point({});
    await ui.eventually(`!(${toolbar})`);
    console.log('PASS: the top edge brings back only the toolbar');

    point({ leftEdge: true, sidebar: true });
    await ui.eventually(`${sidebar} && !(${toolbar})`);
    point({});
    await ui.eventually(`!(${sidebar})`);
    console.log('PASS: the left edge brings back only the icons');

    ui.push({ ...state, panelCollapsed: true, drawnCaption: false });
    await ui.eventually(toolbar);
    console.log('PASS: a window with native caption buttons keeps its toolbar');

    ui.push({ ...state, panelCollapsed: true, compactKeepToolbar: true });
    await ui.eventually(`${toolbar} && !(${sidebar})`);
    console.log('PASS: the keep toolbar option leaves the toolbar on screen with the sidebar hidden');

    const railWidth = `Math.round(document.querySelector('.panel.card').getBoundingClientRect().width)`;
    const rowHeight = `Math.round(document.querySelector('.panel.card .row').getBoundingClientRect().height)`;
    for (const [size, width, height] of [
      ['small', 42, 30],
      ['large', 56, 40],
      ['xlarge', 60, 44],
      ['medium', 50, 36],
    ]) {
      ui.push({ ...state, compactIconSize: size });
      await ui.eventually(`${railWidth} === ${width} && ${rowHeight} === ${height}`);
    }
    console.log('PASS: the icon size option changes the width of the column and the height of its icons');

    for (const compactMode of [true, false]) {
      ui.push(browserState([tab('a'), tab('x', { isPrivate: true })], { compactMode, drawnCaption: true }));
      await ui.eventually(`!!document.querySelector('.row[data-tab-id="x"] .private-badge') === ${compactMode}`);
      assert.equal(await ui.run(`!!document.querySelector('.row[data-tab-id="a"] .private-badge')`), false);
    }
    console.log('PASS: a private tab wears a mask in the icon column');

    const line = `getComputedStyle(document.querySelector('.panel.card .favorites:not(.global)')).borderBottomWidth`;
    ui.push(browserState([tab('p', { pinned: true }), tab('a')], { compactMode: true, drawnCaption: true }));
    await ui.eventually(`${line} === '1px'`);
    ui.push(browserState([tab('p', { pinned: true }), tab('a')], { compactMode: false }));
    await ui.eventually(`${line} === '0px'`);
    console.log('PASS: in compact mode a line separates the pinned tiles from the open tabs');
  })(),
);
