import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session, WebContentsView } from 'electron';
import { finish, sendMouse, waitUntil } from '../../helpers/interface-harness.mjs';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import peekWindow from '../../../dist/main/window/link-peek.js';
import overlayView from '../../../dist/main/window/overlay-view.js';
import interfacePages from '../../../dist/main/pages/interface-pages.js';
import internalPages from '../../../dist/main/pages/internal-pages.js';

// A hidden window does not run the opening animation to its end.
app.commandLine.appendSwitch('force-prefers-reduced-motion');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-link-peek-'));
app.setPath('userData', profile);
internalPages.registerInternalScheme();
registerWillQuit(() => removeDirectory(profile));
const deadline = setTimeout(() => app.exit(1), 40_000);
registerBeforeQuit(() => clearTimeout(deadline));
const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

finish(
  app.whenReady().then(async () => {
    interfacePages.serveInterface(session.defaultSession, path.resolve('dist/renderer'));
    const window = new BaseWindow({ show: false, width: 1000, height: 700 });
    let overlay;
    let page;
    const peek = new peekWindow.LinkPeek({
      window,
      page: path.resolve('dist/renderer/peek.html'),
      area: () => ({ x: 0, y: 0, width: 1000, height: 600 }),
      createOverlay: () => (overlay = overlayView.createOverlayView(path.resolve('dist/preload/peek-preload.js'))),
      createPageView: () => (page = new WebContentsView()),
      colors: (isPrivate) => (isPrivate ? { accent: '#d4d4d8', tint: null } : { accent: '#0f7fc6', tint: '#1d9a6c' }),
      upgradeHttp: () => 'data:text/html,<p>Peeked page</p>',
      onPromote() {},
      onClosed() {},
    });
    const open = async () => {
      peek.open('https://peek.invalid/', false, { tabId: 'a', url: 'https://a.example/' });
      for (let tries = 0; !window.contentView.children.includes(page); tries++) {
        assert.ok(tries < 200, 'the peek never opened');
        await settle(30);
      }
      await settle();
    };
    await open();

    const drag = async (from, to) => {
      await sendMouse(overlay.webContents, 'mouseDown', from);
      await sendMouse(overlay.webContents, 'mouseMove', to);
      await sendMouse(overlay.webContents, 'mouseUp', to);
    };
    const pageMoves = async (expected) => {
      const bounds = () => {
        const { x, y, width, height } = page.getBounds();
        return { x, y, width, height };
      };
      await waitUntil(() => isDeepStrictEqual(bounds(), expected), 'the page to follow the card').catch(() => {});
      assert.deepEqual(bounds(), expected);
    };
    const card = () =>
      overlay.webContents.executeJavaScript(
        `(() => { const r = document.querySelector('.card').getBoundingClientRect(); return { x: r.x, y: r.y }; })()`,
      );
    const start = page.getBounds();
    const header = { x: 500, y: 28 };

    await drag(header, { x: 560, y: 128 });
    const moved = { ...start, x: start.x + 60, y: start.y + 100, height: start.height - 100 };
    await pageMoves(moved);
    assert.deepEqual(await card(), { x: moved.x, y: moved.y - 40 });
    console.log('PASS: dragging the header moves the card and its page together');

    await drag({ x: 560, y: 128 }, { x: 530, y: 78 });
    const before = { ...start, x: start.x + 30, y: start.y + 50, height: start.height - 50 };
    await pageMoves(before);
    const button = { x: before.x + 20, y: 78 };
    await drag(button, { x: button.x + 60, y: 150 });
    await settle();
    await pageMoves(before);
    assert.equal(peek.isOpen, true);
    console.log('PASS: a second drag continues from the last position and a button does not drag');

    const right = before.x + before.width;
    await drag({ x: right + 4, y: 300 }, { x: right - 196, y: 300 });
    await pageMoves({ ...before, width: before.width - 200 });
    const bottom = before.y + before.height;
    await drag({ x: 400, y: bottom + 4 }, { x: 400, y: bottom - 96 });
    const resized = { ...before, width: before.width - 200, height: before.height - 100 };
    await pageMoves(resized);
    assert.equal(peek.isOpen, true);
    console.log('PASS: dragging an edge resizes the card and its page');

    peek.close();
    await open();
    const reopened = page.getBounds();
    assert.deepEqual([reopened.width, reopened.height], [resized.width, resized.height]);
    assert.equal(reopened.x + reopened.width / 2, 500);
    console.log('PASS: the next peek opens centered at the last size');
    peek.close();
    window.destroy();
  }),
);
