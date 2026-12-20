import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import relay from '../../../dist/main/app/memory-pressure-relay.js';

// The same features main.ts turns on.
app.commandLine.appendSwitch('enable-features', 'SpareRendererForSitePerProcess,KillSpareRenderOnMemoryPressure');
const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-spare-renderer-')));
app.setPath('userData', path.join(profile, 'profile'));
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

let window;
const renderers = () => app.getAppMetrics().filter((metric) => metric.type === 'Tab').length;
async function eventually(predicate, label) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > 10000) throw new Error(`Timed out: ${label} (renderers: ${renderers()})`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

app
  .whenReady()
  .then(async () => {
    window = new BrowserWindow({ show: false });
    await window.loadURL('data:text/html,<p>Page</p>');
    await eventually(() => renderers() === 2, 'the page and a spare renderer');
    await relay.signalMemoryPressure(window.webContents, 'moderate');
    await eventually(() => renderers() === 1, 'the spare renderer ends under memory pressure');
    if (window.webContents.debugger.isAttached()) throw new Error('the debugger stayed attached');
    console.log('PASS: the spare renderer ends when memory runs low, and the page debugger is let go');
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

registerWillQuit(async () => {
  await removeDirectory(profile);
});
