import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../helpers/interface-harness.mjs';

const button = `aside .tool-button[title="Downloads"]`;
const ring = `${button} .ring circle`;
const done = `${button} .done`;

finish(
  (async () => {
    const idle = browserState([tab('a')], { sidebarFooterItems: ['downloads'] });
    const ui = await openInterface('sidebar-downloads', { state: idle });
    await ui.eventually(`!!document.querySelector('${button}')`);
    assert.equal(await ui.run(`!!document.querySelector('${ring}')`), false);

    ui.push({ ...idle, downloads: { active: 1, progress: 0.5, started: 1, completed: 0 } });
    await ui.eventually(`document.querySelector('${ring}')?.getAttribute('stroke-dasharray') === '50 100'`);
    console.log('PASS: a download in progress draws a ring around the sidebar button');

    ui.push({ ...idle, downloads: { active: 0, progress: null, started: 1, completed: 1 } });
    await ui.eventually(`!document.querySelector('${ring}') && !!document.querySelector('${done}')`);
    // Svelte scopes keyframe names, so only the end of the name is fixed.
    assert.match(await ui.run(`getComputedStyle(document.querySelector('${done}')).animationName`), /done-pop$/);
    console.log('PASS: a finished download plays a check on the sidebar button');
  })(),
);
