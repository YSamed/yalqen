import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, nativeImage, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import extensions from '../../../dist/main/extensions/extensions.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-extension-icons-')));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30_000);

const directory = path.join(profile, 'unpacked');
function paintIcon(gray) {
  const bitmap = Buffer.alloc(32 * 32 * 4, Buffer.from([gray, gray, gray, 255]));
  fs.writeFileSync(
    path.join(directory, 'icon.png'),
    nativeImage.createFromBitmap(bitmap, { width: 32, height: 32 }).toPNG(),
  );
}

app
  .whenReady()
  .then(async () => {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(
      path.join(directory, 'manifest.json'),
      JSON.stringify({ manifest_version: 3, name: 'Icons', version: '1.0', icons: { 32: 'icon.png' }, action: {} }),
    );
    paintIcon(40);
    fs.writeFileSync(
      path.join(profile, 'extensions.json'),
      JSON.stringify({ extensions: [{ path: directory, enabled: true }] }),
    );
    const manager = new extensions.ExtensionManager(
      profile,
      session.fromPartition('persist:extension-icons'),
      () => {},
    );
    await manager.loadAll();
    const icon = () => manager.actions()[0].icon;
    const first = icon();
    assert.equal(icon(), first, 'an icon is read from disk once while its extension is loaded');

    paintIcon(200);
    await manager.setEnabled(directory, false);
    await manager.setEnabled(directory, true);
    assert.notEqual(icon().toDataURL(), first.toDataURL());
    console.log('PASS: extension icons are read once and again after the extension is loaded anew');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => clearTimeout(deadline));
registerWillQuit(() => removeDirectory(profile));
