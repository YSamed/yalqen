import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const pin = (id) => ({ id, title: `Extension ${id}`, icon: null, badge: null });
const buttons = `[...document.querySelectorAll('.extension-pins button')].map((b) => b.getAttribute('aria-label'))`;
const above = `(() => {
  const pins = document.querySelector('.extension-pins').getBoundingClientRect();
  const spaces = document.querySelector('.spaces').getBoundingClientRect();
  return pins.bottom <= spaces.top + 1;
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
    assert.equal(await ui.run(above), true);
    await ui.run(`document.querySelector('.extension-pins button').click()`);
    assert.equal(sent('run-pinned-extension')?.id, 'one');
    assert.ok(sent('run-pinned-extension').anchor.width > 0);

    ui.push({ ...state, pinnedExtensions: [pin('one'), pin('two'), pin('three'), pin('four')] });
    await ui.eventually(`${buttons}.length === 3`);
    assert.deepEqual((await ui.run(buttons)).slice(0, 2), ['Extension one', 'Extension two']);
    await ui.run(`document.querySelector('.extension-more').click()`);
    assert.ok(sent('open-pinned-extensions-menu'));
    console.log('PASS: two pinned extensions sit above the spaces, and more go behind a third extensions button');

    await rightClick('.extension-pins button');
    assert.equal(sent('open-pinned-extension-menu')?.id, 'one');
    await rightClick('.extension-more');
    assert.ok(sent('open-extension-pins-menu'));
    console.log('PASS: a right click unpins a pinned extension, and on the extensions button it opens the pin list');
  })(),
);
