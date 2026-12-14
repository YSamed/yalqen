import assert from 'node:assert/strict';
import types from '../../dist/shared/types.js';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const { IpcChannel } = types;
const loose = ['a', 'b', 'c', 'd', 'e'].map((id) => tab(id));
const filed = loose.map((entry) => (['b', 'd'].includes(entry.id) ? { ...entry, group: 'Roma' } : entry));
const roma = { name: 'Roma', collapsed: false, count: 2, parent: null };

finish(
  (async () => {
    const ui = await openInterface('tab-organize-motion', { state: browserState(loose) });
    await ui.eventually(`!!document.querySelector('.row[data-tab-id="e"]')`, 'the tab rows');
    await ui.run(`{
      window.flown = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        if (this.matches('.row')) window.flown.push(this.dataset.tabId);
        return animate.apply(this, args);
      };
      undefined;
    }`);

    ui.window.webContents.send(IpcChannel.tabsOrganized, {
      undo: false,
      groups: [{ name: 'Roma', reason: 'opener', tabIds: ['b', 'd'] }],
    });
    ui.push(browserState(filed, { tabGroups: [roma] }));
    await ui.eventually(
      `document.querySelector('[data-folder-card="Roma"]')?.classList.contains('organized')`,
      'the new folder to light up',
    );
    assert.match(await ui.run(`document.querySelector('.folder-reason').textContent`), /from one page/);
    await ui.eventually(`['b', 'd'].every((id) => window.flown.includes(id))`, 'both tabs to fly into the folder');
    console.log('PASS: organized tabs fly from their old rows into a highlighted folder that says why');

    await ui.run('window.flown = []');
    ui.window.webContents.send(IpcChannel.tabsOrganized, {
      undo: true,
      groups: [{ name: '', reason: null, tabIds: ['b', 'd'] }],
    });
    ui.push(browserState(loose));
    await ui.eventually(`!document.querySelector('[data-folder-card="Roma"]')`, 'the folder to go away');
    await ui.eventually(`window.flown.includes('b')`, 'the moved tab to fly back');
    console.log('PASS: undo flies the tabs back out without highlighting anything');
  })(),
);
