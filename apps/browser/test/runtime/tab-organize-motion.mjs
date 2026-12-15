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
    ui.window.webContents.debugger.attach('1.3');
    const reducedMotion = (value) =>
      ui.window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value }],
      });
    // CI machines ask for reduced motion, which skips the flight on purpose.
    await reducedMotion('no-preference');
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
    // A busy machine delivers the new state late; CI once skipped the flight because of it.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    ui.push(browserState(filed, { tabGroups: [roma] }));
    await ui.eventually(
      `document.querySelector('[data-folder-card="Roma"]')?.classList.contains('organized')`,
      'the new folder to light up',
    );
    assert.match(await ui.run(`document.querySelector('.folder-reason').textContent`), /from one page/);
    await ui.eventually(`['b', 'd'].every((id) => window.flown.includes(id))`, 'both tabs to fly into the folder');
    console.log('PASS: organized tabs fly from their old rows into a highlighted folder that says why');

    // Mid-flight rows still show their old place, so an undo started now would find nothing to move.
    await ui.eventually(
      `[...document.querySelectorAll('.row')].every((row) => {
        row.getAnimations().forEach((animation) => animation.finish());
        return row.getAnimations().length === 0;
      })`,
      'the flight to land',
    );
    await ui.run('window.flown = []');
    ui.window.webContents.send(IpcChannel.tabsOrganized, {
      undo: true,
      groups: [{ name: '', reason: null, tabIds: ['b', 'd'] }],
    });
    ui.push(browserState(loose));
    await ui.eventually(`!document.querySelector('[data-folder-card="Roma"]')`, 'the folder to go away');
    await ui.eventually(`['b', 'd'].every((id) => window.flown.includes(id))`, 'both tabs to fly back');
    console.log('PASS: undo flies the tabs back out without highlighting anything');

    const spaces = [
      { id: '', name: 'Default', icon: null },
      { id: 'work', name: 'Work', icon: null },
    ];
    // A hidden window can draw too few frames for the hint's entrance to end in time, so it appears without one.
    await reducedMotion('reduce');
    ui.push(browserState(loose, { organizableTabs: 8, spaces, activeSpaceId: '' }));
    await ui.eventually(
      `document.querySelector('.organize-hint')?.getAnimations().length === 0`,
      'the organize hint to appear in place',
    );
    await reducedMotion('no-preference');
    const resumeTimers = await ui.holdTimers();
    await ui.run(
      `document.querySelector('.row').dispatchEvent(new WheelEvent('wheel', { deltaX: -30, bubbles: true }))`,
    );
    const shift = (selector) => ui.run(`getComputedStyle(document.querySelector('${selector}')).transform`);
    await ui.eventually(async () => (await shift('.new-tab-row')) !== 'none', 'the tab list to follow the swipe');
    assert.equal(await shift('.organize-hint'), await shift('.new-tab-row'));
    await resumeTimers();
    console.log('PASS: the organize hint slides with the tabs in a space swipe');
  })(),
);
