import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import bridge from '../../../dist/main/window/interface-bridge.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-interface-bridge-')));
app.setPath('userData', path.join(profile, 'profile'));
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const preload = path.join(profile, 'preload.js');
fs.writeFileSync(preload, "require('electron').contextBridge.exposeInMainWorld('yalqen', { ready: true });");
const page = path.join(profile, 'index.html');
fs.writeFileSync(page, '<title>Interface</title>');
const windows = [];

function interfaceWindow(name, withPreload, options) {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: name,
      sandbox: true,
      contextIsolation: true,
      ...(withPreload ? { preload } : {}),
    },
  });
  windows.push(window);
  const loads = { count: 0 };
  window.webContents.on('did-finish-load', () => loads.count++);
  bridge.watchInterfaceBridge(window.webContents, options);
  return { window, loads };
}

app
  .whenReady()
  .then(async () => {
    const healthy = interfaceWindow('bridge-healthy', true);
    const broken = interfaceWindow('bridge-broken', false);
    const recovering = interfaceWindow('bridge-recovering', false);
    recovering.window.webContents.once('did-finish-load', () => {
      session.fromPartition('bridge-recovering').registerPreloadScript({ type: 'frame', filePath: preload });
    });
    await Promise.all([healthy, broken, recovering].map(({ window }) => window.loadFile(page)));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(healthy.loads.count, 1);
    assert.equal(await healthy.window.webContents.executeJavaScript('window.yalqen.ready'), true);
    assert.equal(broken.loads.count, 3);
    assert.equal(recovering.loads.count, 2);
    assert.equal(await recovering.window.webContents.executeJavaScript('window.yalqen.ready'), true);

    let stuck = 0;
    const crashing = interfaceWindow('bridge-crashing', true, { onStuck: () => stuck++ });
    const contents = crashing.window.webContents;
    await crashing.window.loadFile(page);
    // A kill, not forcefullyCrashRenderer: on Linux that path goes through the crash handler and the process outlives the wait.
    const crashRenderer = async () => {
      const gone = new Promise((resolve) => contents.once('render-process-gone', resolve));
      process.kill(contents.getOSProcessId(), 'SIGKILL');
      await gone;
    };
    for (const crash of [1, 2]) {
      const loaded = new Promise((resolve) => contents.once('did-finish-load', resolve));
      await crashRenderer();
      await loaded;
      assert.equal(await contents.executeJavaScript('window.yalqen.ready'), true, `back after crash ${crash}`);
      assert.equal(stuck, 0);
    }
    await crashRenderer();
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(stuck, 1);
    assert.equal(crashing.loads.count, 3);

    console.log(
      'PASS: the window reloads its interface when it comes up without its preload bridge, at most twice, leaves a healthy interface alone, and brings back a crashed one without looping',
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
