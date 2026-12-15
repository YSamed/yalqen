import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const state = (count) =>
  browserState(
    Array.from({ length: count }, (_, index) => tab(`t${index}`, { url: `https://site${index}.test/` })),
    { organizableTabs: count },
  );
const hint = `document.querySelector('.organize-hint')`;
const organized = (ui) => ui.actions.filter(({ type }) => type === 'organize-tabs').length;

finish(
  (async () => {
    // A short window, so a long list scrolls and the hint has to stay in view on its own.
    const ui = await openInterface('organize-hint', { state: state(7), height: 420 });
    await ui.eventually(`!!document.querySelector('.row[data-tab-id="t6"]')`, 'the tab rows');
    assert.equal(await ui.run(`!!${hint}`), false);

    ui.push(state(8));
    await ui.eventually(`!!${hint}`, 'the hint at eight loose tabs');
    const layout = await ui.run(`(() => {
      const list = document.querySelector('.lists');
      const hint = ${hint}.getBoundingClientRect();
      const row = document.querySelector('.row').getBoundingClientRect();
      const box = ({ left, right, height }) => ({ left, right, height });
      return {
        scrolls: list.scrollHeight > list.clientHeight,
        listBottom: list.getBoundingClientRect().bottom,
        hintTop: hint.top,
        hint: box(hint),
        row: box(row),
      };
    })()`);
    assert.equal(layout.scrolls, true, 'the list must overflow for this check to mean anything');
    assert.ok(layout.listBottom <= layout.hintTop, 'the hint must not cover a tab row or the new tab button');
    assert.deepEqual(layout.hint, layout.row, 'the hint lines up with the tab rows');
    await ui.click('.organize-hint .organize');
    await ui.eventually(() => organized(ui) === 1, 'the organize action');
    await ui.eventually(`!${hint}`, 'the hint to step aside after use');
    console.log('PASS: a long loose tab list offers to organize and steps aside once used');

    ui.push(state(12));
    await ui.eventually(`!!document.querySelector('.row[data-tab-id="t11"]')`, 'twelve rows');
    assert.equal(await ui.run(`!!${hint}`), false);
    ui.push(state(13));
    await ui.eventually(`!!${hint}`, 'the hint to return after five more tabs');
    await ui.click('.organize-hint .dismiss');
    await ui.eventually(`!${hint}`, 'the hint to hide');
    assert.equal(organized(ui), 1);
    console.log('PASS: hiding the hint sends nothing and it returns only after five more tabs');

    ui.window.webContents.reload();
    await ui.eventually(`!!document.querySelector('.row[data-tab-id="t12"]')`, 'the rows after a reload');
    assert.equal(await ui.run(`!!${hint}`), false);
    console.log('PASS: a hidden hint stays hidden after the window reloads');

    const spaces = [
      { id: '', name: 'Default', icon: null },
      { id: 'work', name: 'Work', icon: null },
    ];
    ui.push({ ...state(13), spaces, activeSpaceId: 'work' });
    await ui.eventually(`!!${hint}`, 'the hint in a space where it was never hidden');
    ui.push({ ...state(13), spaces, activeSpaceId: '' });
    await ui.eventually(`!${hint}`, 'the hint to stay hidden back in the first space');
    console.log('PASS: hiding the hint in one space leaves it in the others');

    ui.push(state(3));
    await ui.eventually(`!document.querySelector('.row[data-tab-id="t3"]')`, 'the list to shrink');
    ui.push(state(8));
    await ui.eventually(`!!${hint}`, 'the hint once five tabs open after the list shrank');
    console.log('PASS: the wait starts over when organizing or closing tabs shrinks the list');
  })(),
);
