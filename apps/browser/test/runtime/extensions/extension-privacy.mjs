import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensionBridge from '../../../dist/main/extensions/extension-bridge.js';
import privacyServices from '../../../dist/shared/privacy-services.js';

const { levelOfControl, privacyServiceValue } = privacyServices;
const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-privacy-')));
app.setPath('userData', path.join(profile, 'profile'));
const windows = [];
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});
async function eventually(predicate) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 8000) throw Error('Extension privacy test timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

// Bitwarden asks for privacy as an optional permission and sets all three services from its worker.
const WORKER = `const changes = [];
const services = ['passwordSavingEnabled', 'autofillAddressEnabled', 'autofillCreditCardEnabled'];
for (const name of services)
  chrome.privacy.services[name].onChange.addListener((details) => changes.push(name + ':' + details.value + ':' + details.levelOfControl));
const get = (name) => new Promise((resolve) => chrome.privacy.services[name].get({}, resolve));
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  (async () => {
    if (message === 'disable') {
      const granted = await chrome.permissions.request({ permissions: ['privacy'] });
      for (const name of services) await chrome.privacy.services[name].set({ value: false });
      return { granted, contains: await chrome.permissions.contains({ permissions: ['privacy'] }), states: await Promise.all(services.map(get)) };
    }
    if (message === 'clear') {
      await chrome.privacy.services.passwordSavingEnabled.clear({});
      return get('passwordSavingEnabled');
    }
    if (message === 'fixed') return new Promise((resolve) => chrome.privacy.network.webRTCIPHandlingPolicy.get({}, resolve));
    if (message === 'set-webrtc') {
      await chrome.privacy.network.webRTCIPHandlingPolicy.set({ value: 'disable_non_proxied_udp' });
      return 'ok';
    }
    return changes;
  })().then(reply, (error) => reply('error:' + error.message));
  return true;
});`;

function writeExtension(name, manifest, worker = WORKER) {
  const source = path.join(profile, name);
  fs.mkdirSync(source);
  fs.writeFileSync(
    path.join(source, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name,
      version: '1.0',
      background: { service_worker: 'worker.js' },
      ...manifest,
    }),
  );
  fs.writeFileSync(path.join(source, 'worker.js'), worker);
  fs.writeFileSync(path.join(source, 'page.html'), '<title>Extension page</title>');
  return source;
}

app
  .whenReady()
  .then(async () => {
    const browsing = session.fromPartition('persist:extension-privacy');
    const values = {
      savePasswords: true,
      autofillAddresses: true,
      autofillCards: true,
      privacyOverrides: {},
    };
    const loaded = (id) => !!browsing.extensions.getExtension(id);
    const bridge = new extensionBridge.ExtensionBridge(
      browsing,
      {
        open: () => null,
        close: () => false,
        isTab: () => false,
        viewType: () => null,
        windowId: () => -1,
        isActive: () => false,
        windows: () => [{ id: 1, focused: true }],
      },
      path.resolve(import.meta.dirname, '../../../dist/preload/extension-apis.js'),
    );
    let webRtc = 'default';
    bridge.attachPrivacy({
      get: (id, service) => ({
        value: privacyServiceValue(values, service, loaded),
        levelOfControl: levelOfControl(values.privacyOverrides, service, id, loaded),
      }),
      set: (id, service, value) => {
        const { [service]: current, ...rest } = values.privacyOverrides;
        if (value === null && current?.extensionId !== id) return;
        values.privacyOverrides = value === null ? rest : { ...rest, [service]: { extensionId: id, value } };
        bridge.privacyChanged(service);
      },
      webRtcPolicy: () => webRtc,
    });

    const manager = await browsing.extensions.loadExtension(
      writeExtension('manager', { optional_permissions: ['privacy'] }),
    );
    const plain = await browsing.extensions.loadExtension(writeExtension('plain', {}, ''));

    const page = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(page);
    await page.loadURL(`chrome-extension://${manager.id}/page.html`);
    const run = (code) =>
      page.webContents.executeJavaScript(code).catch((error) => ({ error: String(error.message ?? error) }));
    const send = (message) => run(`chrome.runtime.sendMessage(${JSON.stringify(message)})`);

    const disabled = await send('disable');
    assert.equal(disabled.granted, true);
    assert.equal(disabled.contains, true);
    assert.deepEqual(disabled.states, Array(3).fill({ value: false, levelOfControl: 'controlled_by_this_extension' }));
    assert.deepEqual(values.privacyOverrides.passwordSavingEnabled, { extensionId: manager.id, value: false });
    assert.equal(privacyServiceValue(values, 'passwordSavingEnabled', loaded), false);
    await eventually(async () => (await send('changes')).length === 3);
    assert.deepEqual(await send('changes'), [
      'passwordSavingEnabled:false:controlled_by_this_extension',
      'autofillAddressEnabled:false:controlled_by_this_extension',
      'autofillCreditCardEnabled:false:controlled_by_this_extension',
    ]);

    assert.deepEqual(await run('chrome.privacy.services.passwordSavingEnabled.get({})'), {
      value: false,
      levelOfControl: 'controlled_by_this_extension',
    });
    assert.deepEqual(await send('fixed'), { value: 'default', levelOfControl: 'not_controllable' });
    assert.equal(
      await send('set-webrtc'),
      "error:Can't modify regular settings from an extension.",
      'refused while no proxy sets the policy, so no extension is told it took effect',
    );
    webRtc = 'disable_non_proxied_udp';
    assert.equal(await send('set-webrtc'), 'ok', 'accepted once pages already use the policy');
    assert.deepEqual(
      await send('fixed'),
      { value: 'disable_non_proxied_udp', levelOfControl: 'not_controllable' },
      'extensions see the policy the proxy setting put on pages',
    );
    assert.deepEqual(await send('clear'), { value: true, levelOfControl: 'controllable_by_this_extension' });
    assert.equal(values.privacyOverrides.passwordSavingEnabled, undefined);

    const plainPage = new BrowserWindow({ show: false, webPreferences: { session: browsing } });
    windows.push(plainPage);
    await plainPage.loadURL(`chrome-extension://${plain.id}/page.html`);
    assert.equal(await plainPage.webContents.executeJavaScript('typeof chrome.privacy'), 'undefined');

    console.log('PASS: extension privacy services');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  for (const w of windows) if (!w.isDestroyed()) w.destroy();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
