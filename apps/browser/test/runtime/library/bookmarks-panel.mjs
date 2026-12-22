import assert from 'node:assert/strict';
import { finish, openTabs, settle, waitUntil } from '../../helpers/interface-harness.mjs';
import types from '../../../dist/shared/types.js';

let panelOpen = true;
const panelView = {
  folders: [
    { id: 'work', title: 'Work', parentId: null },
    { id: 'docs', title: 'Docs', parentId: 'work' },
  ],
  bookmarks: [
    { id: 'inbox', title: 'Inbox', url: 'https://a.example/inbox', folderId: null, icon: null },
    { id: 'board', title: 'Board', url: 'https://b.example/', folderId: 'work', icon: null },
    { id: 'spec', title: 'Spec', url: 'https://c.example/spec', folderId: 'docs', icon: null },
  ],
};
const row = (title) =>
  `[...document.querySelectorAll('#bookmarks-panel .row')].find((item) => item.textContent.includes('${title}'))`;

finish(
  (async () => {
    const { window, actions, run, eventually, click, key, mouse, type, show } = await openTabs('bookmarks-panel', {
      records: [
        { id: 'a', url: 'https://a.example/inbox#thread', title: 'Inbox' },
        { id: 'b', title: 'Board' },
      ],
      extra: () => ({ bookmarksPanel: panelOpen ? panelView : null }),
    });
    const rightClick = async (title) => {
      const point = await run(
        `(() => { const r = (${row(title)}).getBoundingClientRect(); return { x: Math.round(r.x + 20), y: Math.round(r.y + r.height / 2) }; })()`,
      );
      await mouse('mouseDown', point, 'right');
      await mouse('mouseUp', point, 'right');
    };
    const typeInto = async (index, text) => {
      await run(
        `(() => { const input = document.querySelectorAll('.bookmark-editor input')[${index}]; input.focus(); input.select(); })()`,
      );
      await type(text);
    };

    await eventually(`!!document.querySelector('#bookmarks-panel .row')`);
    assert.equal(await run(`!!${row('Board')}`), false);
    assert.equal(await run(`(${row('Inbox')}).classList.contains('active')`), true);
    assert.equal(await run(`(${row('Work')}).getAttribute('aria-expanded')`), 'false');

    await click(`#bookmarks-panel .row.folder`);
    await eventually(`!!${row('Board')}`);
    assert.equal(await run(`(${row('Board')}).classList.contains('open')`), true);
    assert.equal(await run(`(${row('Board')}).classList.contains('active')`), false);
    await eventually(`!!${row('Docs')}`);
    assert.equal(await run(`!!${row('Spec')}`), false);
    await run(`(${row('Docs')}).click()`);
    await eventually(`!!${row('Spec')}`);
    assert.equal(await run(`(${row('Spec')}).classList.contains('open')`), false);

    await run(`(${row('Board')}).click()`);
    await waitUntil(() => actions.at(-1)?.type === 'open-bookmark', 'the bookmark to open');
    assert.deepEqual(actions.at(-1), { type: 'open-bookmark', url: 'https://b.example/' });

    await rightClick('Spec');
    await eventually(`document.querySelectorAll('.bookmark-editor input').length === 2`);
    await typeInto(0, 'Product spec');
    await typeInto(1, 'not an address');
    await run(`document.querySelector('.bookmark-editor button[type="submit"]').click()`);
    await eventually(`!!document.querySelector('.bookmark-editor .error')`);
    assert.equal(
      actions.some((action) => action.type === 'edit-bookmark'),
      false,
    );
    await typeInto(1, 'https://c.example/spec/v2');
    await run(`document.querySelector('.bookmark-editor button[type="submit"]').click()`);
    await eventually(`!document.querySelector('.bookmark-editor')`);
    assert.deepEqual(actions.at(-1), {
      type: 'edit-bookmark',
      id: 'spec',
      title: 'Product spec',
      url: 'https://c.example/spec/v2',
    });

    const before = actions.length;
    await rightClick('Board');
    await eventually(`!!document.querySelector('.bookmark-editor')`);
    await key('Escape');
    await eventually(`!document.querySelector('.bookmark-editor')`);
    await rightClick('Board');
    await eventually(`!!document.querySelector('.bookmark-editor')`);
    await run(
      `(() => { const input = document.querySelector('.bookmark-editor input'); input.value = 'Changed'; input.dispatchEvent(new Event('input')); })()`,
    );
    await click('#bookmarks-panel header strong');
    await eventually(`!document.querySelector('.bookmark-editor')`);
    await rightClick('Board');
    await eventually(`!!document.querySelector('.bookmark-editor')`);
    window.webContents.send(types.IpcChannel.pagePress);
    await eventually(`!document.querySelector('.bookmark-editor')`);
    assert.equal(actions.length, before);
    await rightClick('Work');
    await eventually(`document.querySelectorAll('.bookmark-editor input').length === 1`);
    await typeInto(0, 'Projects');
    await run(`document.querySelector('.bookmark-editor button[type="submit"]').click()`);
    await eventually(`!document.querySelector('.bookmark-editor')`);
    assert.deepEqual(actions.slice(before), [{ type: 'rename-bookmark-folder', id: 'work', title: 'Projects' }]);

    await run(`document.querySelector('#bookmarks-panel footer button').click()`);
    await run(`document.querySelector('#bookmarks-panel header button').click()`);
    await settle(100);
    assert.deepEqual(
      actions.slice(-2).map((action) => action.type),
      ['open-bookmarks-page', 'toggle-bookmarks-panel'],
    );
    panelOpen = false;
    show();
    await eventually(`!document.querySelector('#bookmarks-panel')`);
    console.log(
      'PASS: the bookmarks panel shows folders, lifts the bookmark of the active tab, marks open ones, opens pages and edits names and addresses',
    );
  })(),
);
