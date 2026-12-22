import assert from 'node:assert/strict';
import { finish, openTabs, settle } from '../../helpers/interface-harness.mjs';
import tabModes from '../../../dist/shared/tab-modes.js';

let modesOn = true;
const setMode = (manager, mode) => Object.assign(manager.find('a'), tabModes.modeFlags(mode));

finish(
  (async () => {
    const ui = await openTabs('tab-modes-ui', {
      records: [{ id: 'a' }],
      extra: () => ({ tabModes: modesOn, modeSwitch: modesOn }),
      onAction: (action, manager) => {
        if (action.type !== 'set-tab-mode') return;
        setMode(manager, action.mode);
        ui.show();
      },
    });
    const { manager, run, eventually, click, key, show } = ui;
    // Windows and Linux report the toolbar tone for the caption buttons; it is not a mode action.
    const actions = () =>
      ui.actions
        .filter(({ type }) => type !== 'set-titlebar-tone')
        .map(({ type, mode }) => (type === 'set-tab-mode' ? `mode:${mode}` : type));

    const checked = () =>
      run(`document.querySelector('.modes .mode[aria-checked="true"]')?.getAttribute('aria-label')`);
    await eventually("document.querySelectorAll('.modes .mode').length === 3");
    assert.equal(await checked(), 'Normal');
    assert.equal(await run('document.documentElement.dataset.mode'), 'normal');

    assert.equal(await run(`document.querySelector('.modes .mode.normal').title`), 'Site information');

    await run(`document.querySelector('.modes .mode.normal').focus()`);
    await key('Right');
    await eventually(`document.activeElement?.getAttribute('aria-label') === 'Developer'`);
    await key('End');
    await eventually(`document.activeElement?.getAttribute('aria-label') === 'Private'`);
    assert.deepEqual(actions(), []);
    await key('Return');
    await eventually(`document.documentElement.dataset.mode === 'private'`);
    ui.actions.length = 0;
    setMode(manager, 'normal');
    show();
    await eventually(`document.documentElement.dataset.mode === 'normal'`);

    await click('.modes .mode.normal');
    await settle(100);
    assert.deepEqual(actions(), ['open-site-info']);

    await click('.modes .mode.developer');
    await eventually(`document.documentElement.dataset.mode === 'developer'`);
    assert.equal(await checked(), 'Developer');
    assert.equal(
      await run(`getComputedStyle(document.querySelector('.modes')).getPropertyValue('--mode-index').trim()`),
      '1',
    );
    assert.equal(await run(`getComputedStyle(document.body, '::after').content`), '""');

    await click('.modes .mode.private');
    await eventually(`document.documentElement.dataset.mode === 'private'`);
    assert.equal(await checked(), 'Private');
    assert.equal(await run(`getComputedStyle(document.documentElement).colorScheme`), 'dark');
    assert.equal(
      await run(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`),
      '#d4d4d8',
    );

    await click('.modes .mode.normal');
    await eventually(`document.documentElement.dataset.mode === 'normal'`);
    assert.equal(
      await run(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`),
      '#0a84ff',
    );
    assert.deepEqual(actions(), ['open-site-info', 'mode:developer', 'mode:private', 'mode:normal']);

    modesOn = false;
    setMode(manager, 'private');
    show();
    await eventually(`!document.querySelector('.modes')`);
    assert.equal(await run('document.documentElement.dataset.mode'), 'normal');
    console.log(
      'PASS: the address bar mode slider switches the tab between normal, developer and private by click or keyboard, restyles the window, keeps the site information on the normal icon and follows its setting',
    );
  })(),
);
