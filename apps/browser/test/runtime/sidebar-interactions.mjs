import assert from 'node:assert/strict';
import types from '../../dist/shared/types.js';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const { placeSidebarFooterItem } = types;
const footerItems = ['history', 'downloads', 'settings'];
const row = (id) => `aside button.select[title="https://${id}.example/"]`;
const folder = (name) => `aside .group-heading[data-folder="${name}"]`;

finish(
  (async () => {
    const ui = await openInterface('sidebar-interactions', {
      state: browserState([tab('a'), tab('b'), tab('c'), tab('d'), tab('e', { group: 'Work' })], {
        tabGroups: [
          { name: 'Work', collapsed: false, count: 1, parent: null },
          { name: 'Later', collapsed: false, count: 0, parent: null },
        ],
        spaces: [
          { id: '', name: 'Default', icon: null },
          { id: 'side', name: 'Side', icon: null },
        ],
        sidebarFooterItems: footerItems,
        zoom: 1.25,
      }),
    });
    const taken = (...kinds) => {
      const found = ui.actions.filter((action) => kinds.includes(action.type));
      ui.actions.length = 0;
      return found;
    };
    const lowerHalf = async (selector) => {
      const box = await ui.center(selector);
      return { x: box.x, y: Math.round(box.y + (box.bottom - box.y) / 2) };
    };
    const nudge = ({ x, y }) => [
      { x, y: y + 2 },
      { x, y: y + 8 },
    ];

    await ui.click(row('c'));
    assert.deepEqual(taken('activate-tab'), [{ type: 'activate-tab', id: 'c', animate: true }]);
    console.log('PASS: a click on a tab row activates it');

    const b = await ui.center(row('b'));
    await ui.drag(b, [...nudge(b), await lowerHalf(row('d'))]);
    assert.deepEqual(taken('move-row', 'activate-tab'), [{ type: 'move-row', id: 'b', target: 'd', after: true }]);
    // Without a new tab order from the main process, the dropped row goes back after a moment.
    await ui.eventually(`!document.querySelector('aside .lifted')`, 'the dropped row to settle');
    console.log('PASS: dragging a tab below another moves it there without activating it');

    // The row still under the pointer has lent its title to the tooltip.
    const onto = await ui.center('aside [data-tab-id="d"]');
    await ui.drag(b, [...nudge(b), { x: onto.x, y: onto.y + 1 }]);
    assert.deepEqual(
      ui.actions.filter(({ type }) => type.includes('split')),
      [],
    );
    assert.equal(taken('move-row').length, 1);
    await ui.eventually(`!document.querySelector('aside .lifted')`, 'the dropped row to settle');
    console.log('PASS: dropping a tab onto the middle of another reorders it instead of splitting');

    const outside = { x: b.x, y: 760 + 60 };
    await ui.drag(b, [...nudge(b), { x: b.x, y: 760 + 10 }, outside], { release: false });
    const [carry, ...tear] = taken('carry-tab', 'preview-tear-off');
    assert.equal(carry.id, 'b');
    // The copy under the cursor starts as the row itself, held where the pointer pressed it.
    assert.ok(carry.row.width > 100 && Math.abs(carry.row.height - 36) <= 1, JSON.stringify(carry.row));
    assert.ok(carry.grab.x > 0 && Math.abs(carry.grab.y - 18) <= 1, JSON.stringify(carry.grab));
    assert.equal(typeof carry.theme.surface, 'string');
    assert.deepEqual(tear, [{ type: 'preview-tear-off', id: 'b' }]);
    await ui.eventually(`!!document.querySelector('aside .row.carried')`, 'the row to wait dimmed');
    await ui.mouse('mouseUp', outside);
    assert.deepEqual(
      taken('preview-tear-off', 'move-tab-to-new-window', 'move-row', 'settle-tab').map(({ type, id }) => ({
        type,
        id,
      })),
      [
        { type: 'move-tab-to-new-window', id: 'b' },
        { type: 'preview-tear-off', id: null },
        { type: 'settle-tab', id: undefined },
      ],
    );
    console.log('PASS: dragging a tab out of the window previews the new window and opens it on release');

    const c = await ui.center(row('c'));
    await ui.drag(c, [...nudge(c), await ui.center(folder('Work'))]);
    assert.deepEqual(taken('move-tab-to-group', 'move-row'), [{ type: 'move-tab-to-group', id: 'c', name: 'Work' }]);
    console.log('PASS: dropping a tab on a folder moves it into that folder');

    const target = await lowerHalf(row('d'));
    await ui.drag(c, [...nudge(c), target], { release: false });
    await ui.key('Escape');
    const after = await lowerHalf(row('a'));
    await ui.mouse('mouseMove', after);
    await ui.mouse('mouseUp', after);
    assert.deepEqual(taken('move-row', 'move-tab-to-group', 'activate-tab'), []);
    console.log('PASS: Escape cancels a tab drag, even if the pointer keeps moving');

    const later = await ui.center(folder('Later'));
    await ui.drag(later, [...nudge(later), await ui.center(folder('Work'))]);
    assert.deepEqual(taken('move-tab-group', 'toggle-tab-group'), [
      { type: 'move-tab-group', name: 'Later', parent: 'Work' },
    ]);
    console.log('PASS: dropping a folder on another nests it without toggling either');

    const work = await ui.center('aside [data-folder-card="Work"]');
    await ui.drag(later, [...nudge(later), { x: work.x, y: 2 * work.y - work.bottom + 5 }]);
    assert.deepEqual(taken('reorder-tab-group', 'move-tab-group', 'toggle-tab-group'), [
      { type: 'reorder-tab-group', name: 'Later', target: 'Work', after: false },
    ]);
    console.log('PASS: dropping a folder on the top edge of another places it before that folder');

    await ui.click('.footer-tools .tool-button:first-child');
    assert.deepEqual(taken('open-history'), [{ type: 'open-history' }]);
    await ui.click('.more-button');
    const [menu] = taken('open-sidebar-menu');
    assert.equal(menu.kind, 'tabs');
    assert.ok(menu.anchor.width > 0 && menu.footer.width > 0, 'the menu is anchored to the button and the footer');
    console.log('PASS: footer buttons run their action and anchor the menu');

    const drop = (from, slot, dropped = true) =>
      ui.run(`(async () => {
        const frame = () => new Promise(requestAnimationFrame);
        const tools = document.querySelector('.footer-tools');
        const button = tools.querySelectorAll('.tool-button')[${from}];
        const dataTransfer = new DataTransfer();
        // A constructed DataTransfer ignores dropEffect writes outside a real drag, so make it behave like one.
        Object.defineProperty(dataTransfer, 'dropEffect', { value: 'none', writable: true });
        const rect = tools.getBoundingClientRect();
        const clientX = rect.left + ${slot} * 35 + 5;
        const fire = (node, type, clientY = rect.top + rect.height / 2) =>
          node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX, clientY }));
        fire(button, 'dragstart');
        await frame();
        const at = ${dropped} ? undefined : rect.top - 100;
        const target = ${dropped} ? tools : document.body;
        fire(target, 'dragover', at);
        await frame();
        fire(target, 'drop', at);
        await frame();
        fire(button, 'dragend');
      })()`);
    const reordered = placeSidebarFooterItem(footerItems, 'history', 2);
    await drop(0, 2);
    assert.deepEqual(taken('set-sidebar-footer-items'), [{ type: 'set-sidebar-footer-items', items: reordered }]);
    await drop(1, 0, false);
    assert.deepEqual(taken('set-sidebar-footer-items'), [
      { type: 'set-sidebar-footer-items', items: reordered.filter((_item, index) => index !== 1) },
    ]);
    console.log('PASS: footer buttons reorder on drop and leave the footer when dropped outside');

    await ui.click('.page-actions .bookmark');
    await ui.click('.page-actions .split');
    assert.deepEqual(taken('toggle-bookmark', 'split-new-tab'), [
      { type: 'toggle-bookmark' },
      { type: 'split-new-tab' },
    ]);
    console.log('PASS: page actions bookmark the page and split it with a new tab');

    const sidebar = await ui.center(row('a'));
    const resumeTimers = await ui.holdTimers();
    for (let step = 0; step < 4; step++) {
      // shortcut: Chromium drops synthetic mouseWheel input on Windows and Linux, so those runs dispatch the DOM event; use real input if Electron fixes it.
      await ui.input('wheel', () =>
        process.platform === 'darwin'
          ? ui.window.webContents.sendInputEvent({
              type: 'mouseWheel',
              ...sidebar,
              deltaX: -30,
              deltaY: 0,
              hasPreciseScrollingDeltas: true,
            })
          : ui.run(
              `document.elementFromPoint(${sidebar.x}, ${sidebar.y}).dispatchEvent(new WheelEvent('wheel', { deltaX: -30, bubbles: true, cancelable: true }))`,
            ),
      );
    }
    await resumeTimers();
    assert.deepEqual(taken('switch-space'), [{ type: 'switch-space', id: 'side' }]);
    console.log('PASS: a horizontal swipe over the sidebar switches space once');
  })(),
);
