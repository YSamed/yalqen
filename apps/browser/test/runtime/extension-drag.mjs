import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { finish, sendMouse, waitUntil } from '../helpers/interface-harness.mjs';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import commandBar from '../../dist/main/address-bar/command-bar.js';
import interfacePages from '../../dist/main/pages/interface-pages.js';
import internalPages from '../../dist/main/pages/internal-pages.js';

app.commandLine.appendSwitch('force-prefers-reduced-motion');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-drag-'));
app.setPath('userData', profile);
internalPages.registerInternalScheme();
registerWillQuit(() => removeDirectory(profile));
const deadline = setTimeout(() => app.exit(1), 40_000);
registerBeforeQuit(() => clearTimeout(deadline));

const footer = { x: 8, y: 650, width: 200, height: 35 };
const menu = {
  kind: 'extensions',
  anchor: { x: 43, y: 650, width: 35, height: 35 },
  tint: null,
  tabs: [],
  spaces: [],
  chats: [],
  commands: ['extensions-store', 'extensions-manage'],
  downloadsActive: 0,
  zoom: 1,
  history: [],
  bookmarks: [],
  downloads: [],
  extensions: [
    { id: 'reader', title: 'Reader', icon: null, enabled: true },
    { id: 'quiet', title: 'Quiet', icon: null, enabled: false },
  ],
  footer: { rect: footer, items: [] },
};

finish(
  app.whenReady().then(async () => {
    interfacePages.serveInterface(session.defaultSession, path.resolve('dist/renderer'));
    const window = new BaseWindow({ show: false, width: 1000, height: 700, useContentSize: true });
    const actions = [];
    const bar = new commandBar.CommandBar({
      preload: path.resolve('dist/preload/command-preload.js'),
      page: path.resolve('dist/renderer/command.html'),
    });
    const host = { window, onDismiss: () => actions.push('dismiss'), onSidebarMenu: (action) => actions.push(action) };
    const open = async (extra = {}) => {
      actions.length = 0;
      bar.open(host, {
        placeholder: '',
        mode: 'sidebar-menu',
        engines: [],
        material: 'opaque',
        accent: '#0a84ff',
        menu: { ...menu, ...extra },
      });
      await waitUntil(() => run(`document.querySelectorAll('.extension').length === 2`), 'the extension rows');
      // The menu answers two frames after a choice, and a hidden window draws none.
      await run(`window.requestAnimationFrame = (draw) => setTimeout(draw), 0`);
    };
    const contents = () => window.contentView.children.at(-1).webContents;
    const run = (code) => contents().executeJavaScript(code);
    const center = (selector) =>
      run(`(() => {
        const box = document.querySelector('${selector}').getBoundingClientRect();
        return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
      })()`);

    await open();
    await sendMouse(contents(), 'mouseDown', await center('.extension:nth-child(2) .item'));
    await sendMouse(contents(), 'mouseUp', await center('.extension:nth-child(2) .item'));
    assert.equal(
      await run(`document.querySelectorAll('.extension').length`),
      2,
      'an extension without an action keeps the menu open',
    );
    await sendMouse(contents(), 'mouseDown', await center('.extension .item'));
    await sendMouse(contents(), 'mouseUp', await center('.extension .item'));
    await waitUntil(() => actions.length > 0, 'the click to run the extension');
    assert.deepEqual(actions, [{ type: 'run-extension', id: 'reader' }]);
    await open();
    await run(`document.querySelector('.extension .icon-btn').click()`);
    await waitUntil(() => actions.length > 0, 'the more button to answer');
    assert.deepEqual(actions, [{ type: 'open-extension-menu', id: 'reader' }]);
    console.log('PASS: a row runs its extension and its more button opens the menu');

    // Chromium starts the drag from real mouse input and hands it over here instead of to the system.
    await open();
    const cdp = contents().debugger;
    cdp.attach('1.3');
    await cdp.sendCommand('Input.setInterceptDrags', { enabled: true });
    let data = null;
    cdp.on('message', (_event, method, params) => {
      if (method === 'Input.dragIntercepted') data = params.data;
    });
    const mouse = (type, point) =>
      cdp.sendCommand('Input.dispatchMouseEvent', { type, ...point, button: 'left', buttons: 1, clickCount: 1 });
    const drag = (type, point) => cdp.sendCommand('Input.dispatchDragEvent', { type, ...point, data });
    const startDrag = async (selector) => {
      data = null;
      const from = await center(selector);
      await mouse('mousePressed', from);
      await mouse('mouseMoved', { x: from.x + 6, y: from.y + 6 });
      await mouse('mouseMoved', { x: from.x + 20, y: from.y + 20 });
      await waitUntil(() => data !== null, `a drag to start from ${selector}`);
      await waitUntil(() => run(`!!document.querySelector('.pins-drop')`), 'the drop area');
    };

    await startDrag('.extension:nth-child(2) .item');
    const area = await run(`(() => {
      const { left, right, top, bottom } = document.querySelector('.pins-drop').getBoundingClientRect();
      return { left, right, top, bottom };
    })()`);
    assert.deepEqual([area.left, area.right, area.bottom], [8, 208, 685]);
    assert.equal(area.top, footer.y, 'the area is the bottom row');
    const right = { x: 190, y: 660 };
    await drag('dragEnter', right);
    await drag('dragOver', right);
    await waitUntil(() => run(`!!document.querySelector('.pins-drop.active')`), 'the drop area to light up');
    if (process.env.YALQEN_SHOT_DIR) {
      const shot = await cdp.sendCommand('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.YALQEN_SHOT_DIR, 'drag.png'), Buffer.from(shot.data, 'base64'));
    }
    await drag('drop', right);
    await waitUntil(() => actions.length > 0, 'the drop to pin the extension');
    assert.deepEqual(actions, [{ type: 'pin-extension', id: 'quiet' }]);
    console.log('PASS: dropping an extension on the bottom row of the sidebar pins it');

    await open({ footer: null });
    assert.equal(await run(`document.querySelector('.extension .item').draggable`), false);
    if (process.env.YALQEN_SHOT_DIR) {
      const shot = await cdp.sendCommand('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.YALQEN_SHOT_DIR, 'menu.png'), Buffer.from(shot.data, 'base64'));
    }
    console.log('PASS: without a sidebar to drop on, the rows do not drag');
    bar.destroy();
    window.destroy();
  }),
);
