import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const pin = (id) => ({ id, title: `Extension ${id}`, icon: null, badge: null });
const buttons = `[...document.querySelectorAll('.extension-pins button')].map((b) => b.getAttribute('aria-label'))`;
// Every button stands in the bottom row, side by side and inside the sidebar.
const inRow = `(() => {
  const row = document.querySelector('.spaces').getBoundingClientRect();
  const boxes = [...document.querySelectorAll('.spaces button')].map((button) => button.getBoundingClientRect());
  return boxes.every(
    (box, index) =>
      box.top === row.top &&
      box.bottom === row.bottom &&
      box.right <= row.right + 0.5 &&
      box.width >= 28 &&
      (index === 0 || box.left >= boxes[index - 1].right - 0.5),
  );
})()`;

finish(
  (async () => {
    const state = browserState([tab('a')]);
    const ui = await openInterface('extension-pins', { state });
    const sent = (type) => ui.actions.find((action) => action.type === type);
    const rightClick = (selector) =>
      ui.run(
        `document.querySelector('${selector}').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`,
      );
    await ui.eventually(`document.querySelectorAll('.panel.card .row').length === 1`);
    assert.equal(await ui.run(`document.querySelectorAll('.extension-pins').length`), 0);

    ui.push({ ...state, pinnedExtensions: [pin('one'), pin('two')] });
    await ui.eventually(`${buttons}.length === 2`);
    assert.deepEqual(await ui.run(buttons), ['Extension one', 'Extension two']);
    assert.equal(await ui.run(inRow), true);
    await ui.run(`document.querySelector('.extension-pins button').click()`);
    assert.equal(sent('run-pinned-extension')?.id, 'one');
    assert.ok(sent('run-pinned-extension').anchor.width > 0);

    const many = ['one', 'two', 'three', 'four', 'five', 'six'].map(pin);
    ui.push({ ...state, sidebarFooterItems: ['history', 'downloads', 'settings'], pinnedExtensions: many });
    await ui.eventually(`!!document.querySelector('.extension-more')`);
    const shown = (await ui.run(buttons)).length - 1;
    assert.ok(shown >= 1 && shown < many.length, `${shown} pins shown`);
    assert.equal(await ui.run(inRow), true);
    await ui.run(`document.querySelector('.extension-more').click()`);
    assert.deepEqual(
      sent('open-pinned-extensions-menu').ids,
      many.slice(shown).map(({ id }) => id),
    );
    console.log('PASS: pinned extensions share the bottom row, and the ones that do not fit go behind one button');

    await rightClick('.extension-pins button');
    assert.equal(sent('open-pinned-extension-menu')?.id, 'one');
    await rightClick('.extension-more');
    assert.ok(sent('open-extension-pins-menu'));
    console.log('PASS: a right click unpins a pinned extension, and on the extensions button it opens the pin list');
  })(),
);
