import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, BrowserWindow, screen, systemPreferences } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import { finish, waitUntil } from '../../helpers/interface-harness.mjs';
import tearGhost from '../../../dist/main/window/tab-tear-ghost.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-tab-tear-ghost-'));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30_000);
const windows = [];
registerBeforeQuit(() => {
  clearTimeout(deadline);
  for (const window of windows) window.destroy();
});
registerWillQuit(() => removeDirectory(profile));

const source = { width: 640, height: 480 };
const icon = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>')}`;
const theme = { surface: '#ffffff', text: '#111111', border: '#dddddd', accent: '#0a84ff', dark: false };
const grab = { x: 20, y: 10 };
// One layer covers each display, from its very corner. The pointer of this test is on the main one.
const layer = () =>
  BrowserWindow.getAllWindows().find((window) => window.getBounds().x === 0 && window.getBounds().y === 0);
const run = (script) => layer().webContents.executeJavaScript(script);
const box = (id) =>
  run(`(() => { const { x, y, width, height } = document.getElementById('${id}').getBoundingClientRect();
    return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }; })()`);

finish(
  app.whenReady().then(async () => {
    // The pointer of whoever runs the test would move the picture.
    let pointer = { x: 300, y: 260 };
    screen.getCursorScreenPoint = () => pointer;
    // The macOS and Windows machines on GitHub ask for reduced motion, which leaves out the cover and the glides.
    const animations = systemPreferences.getAnimationSettings();
    systemPreferences.getAnimationSettings = () => ({ ...animations, prefersReducedMotion: false });
    // The window the tab is dragged from; without one, closing the layer would close the last window and quit.
    windows.push(new BaseWindow({ ...source, show: false }));
    const ghost = new tearGhost.TabTearGhost();
    const photograph = async () => null;
    const carry = () =>
      ghost.carry({
        id: 'a',
        title: 'Tab a',
        icon,
        photograph,
        theme,
        row: { x: 10, y: 60, width: 200, height: 32 },
        grab,
      });
    const chipAt = (x, y) =>
      waitUntil(async () => {
        const chip = await box('chip');
        return Math.abs(chip.x - x) < 2 && Math.abs(chip.y - y) < 2;
      }, `the tab to reach ${x}, ${y}`);

    carry();
    await waitUntil(() => layer()?.isVisible(), 'the dragged tab to show');
    assert.equal(ghost.carrying, true);
    assert.equal(layer().isFocusable(), false);
    await chipAt(pointer.x - grab.x, pointer.y - grab.y);
    assert.equal(await run("document.getElementById('title').textContent"), 'Tab a');
    await waitUntil(() => run("!!document.querySelector('#icon img')"), 'the icon of the tab');
    const still = layer().getBounds();
    pointer = { x: 360, y: 300 };
    await chipAt(pointer.x - grab.x, pointer.y - grab.y);
    assert.deepEqual(layer().getBounds(), still);
    console.log(
      'PASS: the tab follows the pointer with its icon and title, in a window that neither moves nor focuses',
    );

    assert.equal(ghost.origin(), null);
    ghost.picture(source);
    await waitUntil(async () => (await box('picture')).width === 300, 'the picture to open');
    assert.deepEqual(ghost.origin(), { x: 330, y: 280 });
    const folded = () => run("getComputedStyle(document.getElementById('picture')).opacity === '0'");
    ghost.picture(null);
    await waitUntil(folded, 'it to fold');
    assert.equal(ghost.origin(), null);
    console.log('PASS: a picture of the new window opens behind the tab outside the window and folds back inside it');

    let taken = true;
    ghost.picture(source, () => taken);
    assert.equal(ghost.origin(), null);
    taken = false;
    await waitUntil(async () => ghost.origin() !== null && !(await folded()), 'the picture past the other window');
    taken = true;
    await waitUntil(async () => ghost.origin() === null && (await folded()), 'it to fold over the other window');
    console.log('PASS: over a window that takes the tab there is no picture of a new one');

    ghost.settle({ x: 200, y: 100, ...source }, true);
    assert.equal(ghost.carrying, false);
    await waitUntil(async () => (await box('cover')).width === 640, 'the cover over the page that opens');
    await waitUntil(() => !layer().isVisible(), 'the dropped tab to leave');
    console.log('PASS: a tab dropped into a split covers the pane while its page arrives, then leaves');

    carry();
    ghost.picture(source);
    await waitUntil(async () => (await box('picture')).width === 300, 'the picture to open again');
    const opened = new BaseWindow({ x: 100, y: 80, ...source, show: false });
    windows.push(opened);
    ghost.land({ x: 100, y: 80, ...source });
    ghost.uncover(opened);
    // The end of the drag settles the tab, which must not cut the landing short.
    ghost.settle(null);
    await waitUntil(async () => (await box('picture')).width === 640, 'the picture to grow');
    assert.deepEqual(await box('picture'), { x: 100, y: 80, ...source });
    assert.ok(layer().isVisible(), 'the picture covers until the window shows');
    opened.show();
    await waitUntil(() => !layer().isVisible(), 'the picture to give way to the new window');
    ghost.destroy();
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    console.log('PASS: on release the picture grows into the new window and leaves once it is on screen');
  }),
);
