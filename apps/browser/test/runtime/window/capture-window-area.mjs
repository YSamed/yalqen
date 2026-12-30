import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, clipboard, nativeImage, WebContentsView } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import pageTools from '../../../dist/main/window/window-page-tools.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-capture-window-'));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30_000);
let window;

async function eventually(check, label) {
  for (let tries = 0; tries < 200; tries++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${label}`);
}

app
  .whenReady()
  .then(async () => {
    const copied = [];
    clipboard.write = async (items) => copied.push(items);
    window = new BaseWindow({ show: false, width: 600, height: 400 });
    // Only a shown window paints, so it is shown fully transparent.
    window.setOpacity(0);
    window.setIgnoreMouseEvents(true);
    window.showInactive();
    const drawn = (contents) =>
      Promise.race([
        contents.capturePage().then(
          (image) => !image.isEmpty(),
          () => false,
        ),
        new Promise((resolve) => setTimeout(resolve, 1000, false)),
      ]);
    const paint = async (color, bounds) => {
      const view = new WebContentsView();
      window.contentView.addChildView(view);
      view.setBounds(bounds);
      await view.webContents.loadURL(`data:text/html,<body style="background:${color}">`);
      // The app leaves out a page that takes over two seconds to draw, as the first picture on a busy machine can.
      await eventually(() => drawn(view.webContents), `the ${color} page to draw`);
      return view;
    };
    await paint('rgb(255,0,0)', { x: 0, y: 0, width: 600, height: 400 });
    const page = await paint('rgb(0,0,255)', { x: 200, y: 50, width: 400, height: 350 });
    const hidden = await paint('rgb(0,255,0)', { x: 0, y: 0, width: 600, height: 400 });
    hidden.setVisible(false);
    const before = window.contentView.children.length;
    const notices = [];
    const tools = new pageTools.WindowPageTools(
      {
        window,
        tabs: { focusActive() {}, activeContents: () => page.webContents },
        showNotice: (lines) => notices.push(lines),
      },
      {},
      {},
    );

    const overlay = async () => {
      await eventually(() => window.contentView.children.length > before, 'the frozen picture');
      const { webContents } = window.contentView.children.at(-1);
      assert.equal(await webContents.executeJavaScript('document.images.length'), 2, 'both pages are in the picture');
      await eventually(() => webContents.executeJavaScript(`!!document.querySelector('div')`), 'the selection layer');
      return webContents;
    };
    const drag = (contents, from, to) => {
      contents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...from });
      contents.sendInputEvent({ type: 'mouseMove', button: 'left', modifiers: ['leftButtonDown'], ...to });
      contents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...to });
    };

    const capture = tools.captureWindowArea();
    const frozen = await overlay();
    window.contentView.addChildView(page);
    tools.keepOnTop();
    assert.equal(window.contentView.children.at(-1).webContents, frozen);
    drag(frozen, { x: 150, y: 100 }, { x: 250, y: 160 });
    assert.equal(await capture, true);
    assert.equal(copied.length, 1);
    const blob = await copied[0][0].getType('image/png');
    const image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
    const { width, height } = image.getSize();
    assert.ok(Math.abs(width / height - 100 / 60) < 0.02, `${width}x${height}`);
    const bitmap = image.toBitmap();
    const colorAt = (x) => {
      const at = (Math.floor(height / 2) * width + Math.floor(width * x)) * 4;
      const [b, , r] = bitmap.subarray(at, at + 3);
      return r > 150 && b < 100 ? 'red' : b > 150 && r < 100 ? 'blue' : `r${r} b${b}`;
    };
    assert.equal(colorAt(0.25), 'red');
    assert.equal(colorAt(0.75), 'blue');
    assert.equal(window.contentView.children.length, before);
    await eventually(() => frozen.isDestroyed(), 'the frozen picture to close');

    const cancelled = tools.captureWindowArea();
    (await overlay()).sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    assert.equal(await cancelled, false);

    const resized = tools.captureWindowArea();
    await overlay();
    window.emit('resize');
    assert.equal(await resized, false);
    assert.equal(copied.length, 1);
    assert.equal(window.contentView.children.length, before);

    const pageOnly = tools.captureArea();
    await eventually(() => page.webContents.executeJavaScript(`!!document.querySelector('div')`), 'the page selection');
    drag(page.webContents, { x: 10, y: 10 }, { x: 60, y: 60 });
    await pageOnly;
    assert.equal(copied.length, 2);

    const closed = tools.captureWindowArea();
    await overlay();
    window.destroy();
    assert.equal(await closed, false);
    console.log(
      'PASS: an area over the interface and the page is copied as one picture; Escape, a resize and a closed window copy none',
    );
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  window?.destroy();
});
registerWillQuit(() => removeDirectory(profile));
