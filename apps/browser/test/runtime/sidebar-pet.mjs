import assert from 'node:assert/strict';
import types from '../../dist/shared/types.js';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const { IpcChannel } = types;
const state = (count, extra = {}) =>
  browserState(
    Array.from({ length: count }, (_, index) => tab(`t${index}`)),
    { pet: true, ...extra },
  );
const pet = `document.querySelector('.stage .pet')`;
const label = `${pet}?.getAttribute('aria-label')`;
const media = {
  tabId: 't0',
  title: 'Song',
  site: 'song.example',
  faviconUrl: null,
  duration: 200,
  position: 10,
  playing: true,
  rate: 1,
  canPrevious: false,
  canNext: false,
  updatedAt: Date.now(),
};

finish(
  (async () => {
    const ui = await openInterface('sidebar-pet', { state: state(2, { pet: false }), height: 520 });
    ui.window.webContents.debugger.attach('1.3');
    // Standing still keeps the click target in place.
    await ui.window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await ui.eventually(`!!document.querySelector('.row[data-tab-id="t1"]')`, 'the tab rows');
    assert.equal(await ui.run(`!!document.querySelector('.stage')`), false);

    ui.push(state(2));
    await ui.eventually(`${label} === 'Bay Morfi is hungry'`, 'a pet that was never fed');
    assert.equal(await ui.run(`${pet}.closest('[title]')`), null, 'no tooltip on hover');
    await ui.click('.stage .pet');
    await ui.eventually(`${label} === 'Bay Morfi'`, 'the pet to be fed');
    ui.window.webContents.reload();
    await ui.eventually(`${label} === 'Bay Morfi'`, 'the pet to stay fed after a reload');
    await ui.run(`localStorage.setItem('yalqen:pet-fed-at', String(Date.now() - 4 * 60 * 60 * 1000 - 1))`);
    ui.window.webContents.reload();
    await ui.eventually(`${label} === 'Bay Morfi is hungry'`, 'hunger four hours after the last meal');
    await ui.run(`${pet}.focus()`);
    await ui.key('Return');
    await ui.eventually(`${label} === 'Bay Morfi'`, 'the pet to be fed with the keyboard');
    const doubleClick = async (selector) => {
      await ui.run(
        `document.querySelector('${selector}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 20 }))`,
      );
      await ui.key('F24');
      return ui.actions.filter(({ type }) => type === 'toggle-panel').length;
    };
    assert.equal(await doubleClick('.stage .pet'), 0, 'a double click on the pet must not hide the sidebar');
    assert.equal(await doubleClick('.stage'), 1, 'a double click beside it still does');
    console.log('PASS: the pet gets hungry four hours after a meal and a press feeds it');

    ui.push(state(2, { media }));
    await ui.eventually(`!!document.querySelector('.player')`, 'the media player');
    const touching = await ui.run(`(() => {
      const floor = document.querySelector('.stage').getBoundingClientRect().bottom;
      return document.querySelector('.player').getBoundingClientRect().top - floor;
    })()`);
    assert.ok(touching >= 0 && touching < 16, `the pet stands on the player (${touching}px)`);

    ui.push(state(40));
    await ui.eventually(`!!document.querySelector('.row[data-tab-id="t39"]') && !${pet}`, 'the pet to make room');
    const overflow = await ui.run(`(() => {
      const list = document.querySelector('.lists');
      return { scrolls: list.scrollHeight > list.clientHeight, stage: document.querySelector('.stage').clientHeight };
    })()`);
    assert.deepEqual(overflow, { scrolls: true, stage: 0 }, 'the pet takes no height from the tab list');
    ui.push(state(2));
    await ui.eventually(`!!${pet}`, 'the pet to come back');
    console.log('PASS: the pet stands on the player, leaves when the tabs need its space and returns after');

    await ui.window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
    });
    ui.push(state(5));
    await ui.eventually(`!!document.querySelector('.row[data-tab-id="t4"]')`, 'five rows');
    ui.window.webContents.send(IpcChannel.tabsCleaned, ['t1', 't2', 't3', 't4']);
    ui.push(state(1));
    await ui.eventually(`document.querySelectorAll('.stage .leaf:not([hidden])').length === 3`, 'three leaves');
    // CI draws a hidden window about once a second and the pet moves 0.1 s per frame at most, so it eats on a fast clock.
    await ui.run(`{
      let time = performance.now();
      window.requestAnimationFrame = (draw) => setTimeout(() => draw((time += 100)));
      undefined;
    }`);
    await ui.eventually(
      `document.querySelectorAll('.stage .leaf:not([hidden])').length === 0`,
      'the leaves to be eaten',
    );
    console.log('PASS: cleaned tabs turn into at most three leaves that the pet eats');
  })(),
);
