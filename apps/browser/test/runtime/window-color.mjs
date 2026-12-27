import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, nativeTheme, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import profiles from '../../dist/main/app/profiles.js';
import controllers from '../../dist/main/app/profile-controller.js';
import settings from '../../dist/main/app/settings.js';
import ipc from '../../dist/main/app/settings-ipc.js';
import settingsPage from '../../dist/main/app/settings-page.js';
import internalPages from '../../dist/main/pages/internal-pages.js';
import workspaces from '../../dist/main/library/workspaces.js';

process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const CHARCOAL = '#26272a';
const GRAPHITE = '#6b6e76';
const OCEAN = '#0f7fc6';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-window-color-'));
app.setPath('userData', profile);
internalPages.registerInternalScheme();
const registry = new profiles.ProfileRegistry(profile, 'Personal');
let controller;
let window;
const deadline = setTimeout(() => app.exit(1), 60_000);
const run = (code) => window.webContents.executeJavaScript(code);
async function eventually(predicate, label = predicate) {
  const start = Date.now();
  while (!(await run(predicate))) {
    if (Date.now() - start > 5000) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}
async function until(check, label) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > 5000) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}
const clickButton = (text) =>
  run(`(() => {
    const button = Array.from(document.querySelectorAll('button')).find((node) => node.textContent.trim() === ${JSON.stringify(text)});
    if (!button) throw new Error('No button ' + ${JSON.stringify(text)});
    button.click();
  })()`);
const clickSwatch = (label) =>
  run(`document.querySelector('[role="radio"][aria-label=${JSON.stringify(label)}]').click()`);
const setField = (selector, value) =>
  run(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
const pageText = () => run('document.body.innerText');

app
  .whenReady()
  .then(async () => {
    let store = new settings.SettingsStore(profile);
    let spaces = new workspaces.WorkspaceStore(profile);
    const work = spaces.create('Work');
    assert.ok(work);
    const view = () => ({
      values: store.get(),
      version: 'test',
      downloadDirectory: profile,
      defaultBrowser: true,
      engines: [{ id: 'google', label: 'Google' }],
      customTemplateValid: true,
      spaces: [{ id: '', name: 'Default', icon: null }, ...spaces.spaces()],
      spaceShares: spaces.profiles(),
      privacyControllers: {},
      update: { state: 'unavailable' },
    });
    controller = new controllers.ProfileController(
      registry,
      'default',
      'Personal',
      () => settingsPage.broadcastSettings(view),
      async () => {},
      { showMessageBox: async () => ({ response: 0 }) },
    );
    controller.start();
    ipc.registerSettingsIpc({
      view,
      profiles: controller,
      update: (patch) => {
        const next = store.update(patch);
        settingsPage.broadcastSettings(view);
        return next;
      },
      setSpaceTheme: (id, theme) => {
        if (spaces.setTheme(id, theme)) settingsPage.broadcastSettings(view);
      },
      spaceAction: async () => null,
      clearData: async () => {},
      updater: { check() {}, install() {} },
      relaunch() {},
      permissionsFor: () => ({}),
      requestRules: {},
      onRequestRulesSaved() {},
    });
    const browsing = session.fromPartition('window-color');
    internalPages.serveInternalPages(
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
      height: 900,
      webPreferences: {
        session: browsing,
        preload: path.resolve('dist/preload/page-preload.js'),
        sandbox: true,
        contextIsolation: true,
      },
    });
    window.webContents.on('console-message', ({ level, message }) => {
      if (level === 'error') console.error(message);
    });
    // A change of hash alone stays in the same document, so leave the page first to reopen it fresh.
    const openProfile = async (id) => {
      await window.loadURL('about:blank');
      await window.loadURL(`yalqen://settings/profiles#profile=${encodeURIComponent(id)}`);
      await eventually(`document.body.innerText.includes('Window color')`, 'window color section');
    };

    // Default profile: a window color leaves the accent alone, and the accent leaves the window color alone.
    assert.equal(store.get().accentColor, 'mint');
    await openProfile('');
    assert.match(await pageText(), /Follows the theme color/);
    await clickButton('Charcoal');
    await until(() => store.get().frameTheme.colors[0] === CHARCOAL, 'charcoal saved');
    assert.deepEqual(store.get().frameTheme.colors, [CHARCOAL]);
    assert.equal(store.get().frameTheme.intensity, 100);
    assert.equal(store.get().accentColor, 'mint');
    await eventually(`document.body.innerText.includes('Your own color')`, 'own color hint');
    await clickSwatch('Graphite');
    await until(() => store.get().accentColor === 'graphite', 'accent saved');
    assert.deepEqual(store.get().frameTheme.colors, [CHARCOAL]);
    console.log('PASS: the default profile keeps its window color and accent apart');

    await clickButton('Add color');
    await until(() => store.get().frameTheme.colors.length === 2, 'second color');
    await eventually(`!!document.getElementById('window-color-1')`, 'second color row');
    await setField('[aria-label="Hex code of color 2"]', '#000000');
    await until(() => store.get().frameTheme.colors[1] === '#000000', 'hex color saved');
    await setField('[aria-label="Hex code of color 2"]', 'blue');
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(store.get().frameTheme.colors, [CHARCOAL, '#000000'], 'an invalid hex code is not saved');
    assert.equal(await run(`document.querySelector('[aria-label="Hex code of color 2"]').value`), '#000000');
    await setField('#window-color-0', '#30313a');
    await until(() => store.get().frameTheme.colors[0] === '#30313a', 'color input saved');
    await setField('#window-color-0', CHARCOAL);
    await until(() => store.get().frameTheme.colors[0] === CHARCOAL, 'charcoal again');
    console.log('PASS: the color input and the hex field set a gradient and reject invalid codes');

    // Charcoal is readable on dark chrome and softened on light chrome; the page says where.
    for (const scheme of ['light', 'dark']) {
      nativeTheme.themeSource = scheme;
      await eventually(`matchMedia('(prefers-color-scheme: dark)').matches === ${scheme === 'dark'}`, scheme);
      const text = await pageText();
      assert.match(text, /Softened so the text stays readable in: Light\./, `softening note in ${scheme} mode`);
    }
    console.log('PASS: the readability note names the light theme only, in light and dark mode');

    // Another profile stores its accent beside the frame.
    await openProfile(work);
    await clickButton('Charcoal');
    await until(() => spaces.spaces()[0].theme?.colors[0] === CHARCOAL, 'space charcoal');
    assert.equal(spaces.spaces()[0].theme.accent, GRAPHITE);
    await clickSwatch('Ocean');
    await until(() => spaces.spaces()[0].theme?.accent === OCEAN, 'space accent');
    assert.deepEqual(spaces.spaces()[0].theme.colors, [CHARCOAL]);
    await eventually(`document.body.innerText.includes('Follow theme color')`, 'follow button');
    await clickButton('Follow theme color');
    await until(() => spaces.spaces()[0].theme?.colors[0] === OCEAN, 'space follows accent');
    assert.equal(spaces.spaces()[0].theme.intensity, 50);
    await clickSwatch('Rose');
    await until(() => spaces.spaces()[0].theme?.colors[0] === '#d94f72', 'a following frame moves with the accent');
    await clickSwatch('Ocean');
    await until(() => spaces.spaces()[0].theme?.colors[0] === OCEAN, 'and back');
    await clickButton('Charcoal');
    await until(() => spaces.spaces()[0].theme?.colors[0] === CHARCOAL, 'space charcoal again');
    console.log('PASS: another profile keeps its own accent, follows it again on request and picks charcoal');

    // Everything survives saving and reopening.
    const savedSettings = store.get().frameTheme;
    const savedSpace = spaces.spaces()[0].theme;
    store = new settings.SettingsStore(profile);
    spaces = new workspaces.WorkspaceStore(profile);
    assert.deepEqual(store.get().frameTheme, savedSettings);
    assert.equal(store.get().accentColor, 'graphite');
    assert.deepEqual(spaces.spaces()[0].theme, savedSpace);
    assert.equal(spaces.spaces()[0].theme.accent, OCEAN);
    await openProfile('');
    await eventually(`document.getElementById('window-color-1')?.value === '#000000'`, 'reopened gradient');
    assert.match(await pageText(), /Your own color/);
    assert.equal(
      await run(`document.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute('aria-label')`),
      'Graphite',
    );
    await openProfile(work);
    assert.equal(
      await run(`document.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute('aria-label')`),
      'Ocean',
    );
    assert.equal(await run(`document.getElementById('window-color-0').value`), CHARCOAL);
    console.log('PASS: window colors and accents survive saving and reopening');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  window?.destroy();
  controller?.stop();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
