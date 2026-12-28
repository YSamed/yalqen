import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import settings from '../../dist/main/app/settings.js';
import ipc from '../../dist/main/app/settings-ipc.js';
import internal from '../../dist/main/pages/internal-pages.js';
import settingsPage from '../../dist/main/app/settings-page.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-update-progress-'));
app.setPath('userData', profile);
internal.registerInternalScheme();
let window;
const deadline = setTimeout(() => app.exit(1), 30000);
const run = (script) => window.webContents.executeJavaScript(script);
async function eventually(predicate) {
  const start = Date.now();
  while (!(await run(predicate))) {
    if (Date.now() - start > 5000) throw Error(`Timed out: ${predicate}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

app
  .whenReady()
  .then(async () => {
    const preferences = new settings.SettingsStore(profile);
    let update = { state: 'downloading', version: '9.9.9', percent: 0 };
    const view = () => ({
      values: preferences.get(),
      version: 'test',
      downloadDirectory: profile,
      defaultBrowser: true,
      engines: [{ id: 'google', label: 'Google' }],
      customTemplateValid: true,
      privacyControllers: {},
      spaces: [],
      update,
    });
    ipc.registerSettingsIpc({
      phoneLink: { view: () => ({ name: null, syncedAt: null, code: null }), cancel: () => {} },
      view,
      profiles: { view: () => ({ currentId: 'default', profiles: [] }) },
      update: (patch) => preferences.update(patch),
      clearData: async () => {},
      updater: {},
      relaunch() {},
      permissionsFor: () => ({ origins: () => [] }),
      requestRules: { list: () => [] },
      onRequestRulesSaved() {},
    });
    const browsing = session.fromPartition('update-progress');
    internal.serveInternalPages(
      browsing,
      {
        settings: {
          template: fs.readFileSync(path.resolve('dist/renderer/settings.html'), 'utf8'),
          asset: (name) => fs.readFileSync(path.resolve('dist/renderer/assets', name)),
        },
      },
      {},
    );
    window = new BrowserWindow({
      show: false,
      width: 1000,
      height: 800,
      webPreferences: {
        session: browsing,
        preload: path.resolve('dist/preload/page-preload.js'),
        sandbox: true,
        contextIsolation: true,
      },
    });
    await window.loadURL('yalqen://settings/about');
    const bar = `document.querySelector('#pane .progress > span')`;
    await eventually(`!!${bar}`);
    assert.equal(await run(`getComputedStyle(${bar}).transitionDuration`), '1s');

    update = { state: 'downloading', version: '9.9.9', percent: 36 };
    settingsPage.broadcastSettings(view);
    await eventually(`${bar}?.style.width === '36%'`);
    console.log('PASS: each progress report moves the update bar, which glides for a second');

    await run(`${bar}.dataset.same = 'yes'`);
    update = { state: 'ready', version: '9.9.9' };
    settingsPage.broadcastSettings(view);
    await eventually(`${bar}?.style.width === '100%'`);
    assert.equal(await run(`${bar}.dataset.same`), 'yes', 'a new bar would jump to its end instead of gliding');
    await eventually(`!${bar}`);
    console.log('PASS: a finished download fills the bar before it gives way to the restart button');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => clearTimeout(deadline));
registerWillQuit(() => removeDirectory(profile));
