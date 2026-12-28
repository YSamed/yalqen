import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const lists = `aside .lists`;
const last = `aside [data-tab-id="t59"] .select`;

finish(
  (async () => {
    const tabs = Array.from({ length: 60 }, (_, index) => tab(`t${index}`));
    const ui = await openInterface('sidebar-middle-close', { state: browserState(tabs), height: 600 });
    await ui.eventually(`!!document.querySelector('${last}')`);
    assert.ok(
      await ui.run(`document.querySelector('${lists}').scrollHeight > document.querySelector('${lists}').clientHeight`),
    );
    await ui.run(`document.querySelector('${last}').scrollIntoView(); undefined`);
    // A listener added last on the window sees whether the panel blocked the middle press's default action.
    await ui.run(`window.middleBlocked = null;
      window.addEventListener('mousedown', (e) => { if (e.button === 1) window.middleBlocked = e.defaultPrevented; });
      undefined`);

    await ui.click(last, 'middle');
    assert.equal(await ui.run('window.middleBlocked'), true);
    await ui.eventually(() => ui.actions.some((action) => action.type === 'close-tab' && action.id === 't59'));
    console.log('PASS: a middle press in a scrolled tab list starts no autoscroll and the click closes the tab');
  })(),
);
