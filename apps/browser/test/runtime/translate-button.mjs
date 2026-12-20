import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

finish(
  (async () => {
    const page = (translation) => tab('a', { translation });
    const base = { addressInSidebar: false };
    const ui = await openInterface('translate-button', { state: browserState([tab('a')], base) });
    const show = (status, extra = {}) =>
      ui.push(browserState([page({ status, available: true }), tab('b')], { ...base, ...extra }));
    const label = (text) =>
      ui.eventually(`document.querySelector('.translate')?.getAttribute('aria-label') === '${text}'`);

    await ui.center('.toolbar .address');
    assert.equal(await ui.run(`!!document.querySelector('.translate')`), false);

    show('idle');
    await label('Translate Page');
    assert.equal(await ui.run(`!!document.querySelector('.translate').closest('.page-actions')`), true);
    assert.equal(await ui.run(`getComputedStyle(document.querySelector('.toolbar .page-actions')).opacity`), '0');
    await ui.click('.toolbar .translate');
    assert.deepEqual(ui.actions.at(-1), { type: 'toggle-translation' });

    show('translating');
    await label('Translating page…');
    assert.equal(await ui.run(`document.querySelector('.translate').disabled`), true);
    show('translated');
    await label('Show Original Page');
    show('failed');
    await label("Couldn\\'t translate the page. Try again");
    console.log('PASS: the toolbar button follows the translation and shows with the other page actions');

    show('idle', { splitTabIds: ['a', 'b'], splitGroups: [['a', 'b']] });
    await ui.center('.pane-pill .translate');
    assert.equal(await ui.run(`document.querySelectorAll('.pane-pill .translate').length`), 1);
    console.log('PASS: a split shows the button in the focused pane');

    show('idle', { addressInSidebar: true });
    assert.equal(await ui.run(`getComputedStyle(document.querySelector('.panel .translate')).opacity`), '0');
    const button = await ui.center('.panel .translate');
    const field = await ui.center('.panel .address');
    assert.ok(button.right <= field.right && Math.abs(button.y - field.y) <= 1);
    const sent = ui.actions.filter((action) => action.type === 'toggle-translation').length;
    await ui.click('.panel .translate');
    assert.equal(ui.actions.filter((action) => action.type === 'toggle-translation').length, sent + 1);
    console.log('PASS: the sidebar address shows the button inside its field');
  })(),
);
