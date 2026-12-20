import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, WebContentsView } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import freezer from '../../../dist/main/tabs/tab-freezer.js';

const { TabFreezer } = freezer;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-freeze-garbage-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('enable-precise-memory-info');
const deadline = setTimeout(() => app.exit(1), 30_000);

// Keeps a little data and drops a large array just before the freeze, so the page holds garbage that no GC has seen yet.
const PAGE = `<!doctype html><body><script>
  window.kept = Array.from({ length: 20000 }, (_, index) => ({ index }));
  let scratch = Array.from({ length: 600000 }, (_, index) => ({ text: 'row ' + index }));
  window.drop = () => { scratch = null; };
</script>`;

const MB = 1024 * 1024;

app
  .whenReady()
  .then(async () => {
    const window = new BaseWindow({ show: false });
    const view = new WebContentsView();
    window.contentView.addChildView(view);
    const contents = view.webContents;
    await contents.loadURL(`data:text/html,${encodeURIComponent(PAGE)}`);
    const heap = () => contents.executeJavaScript('performance.memory.usedJSHeapSize');
    const before = await heap();
    assert.ok(
      before > 20 * MB,
      `the page should hold its garbage before the freeze, used ${Math.round(before / MB)} MB`,
    );

    const tab = { view, frozen: false, loading: false, pinnedUrl: null, autoReload: null };
    const tabFreezer = new TabFreezer({
      enabled: () => true,
      isActive: () => false,
      hasLiveChild: () => false,
      needsDebugger: () => false,
      changed: () => {},
    });
    await contents.executeJavaScript('drop()');
    tabFreezer.maybeFreeze(tab);
    assert.equal(tab.frozen, true);
    for (let wait = 0; wait < 50 && contents.debugger.isAttached(); wait++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(contents.debugger.isAttached(), false, 'the freeze should finish and release the debugger');
    await tabFreezer.unfreeze(tab);

    const after = await heap();
    assert.ok(
      after < before / 2,
      `freezing should free the garbage: ${Math.round(before / MB)} MB before, ${Math.round(after / MB)} MB after`,
    );
    assert.equal(await contents.executeJavaScript('kept.length'), 20000);
    console.log(
      `PASS: a frozen tab drops its garbage (${Math.round(before / MB)} MB to ${Math.round(after / MB)} MB of JS heap)`,
    );
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
