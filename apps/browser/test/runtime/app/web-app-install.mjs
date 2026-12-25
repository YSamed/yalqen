import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, dialog, nativeImage, session, shell, WebContentsView } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import controller from '../../../dist/main/app/web-app-controller.js';
import launcherModule from '../../../dist/main/app/web-app-launchers.js';
import webApps from '../../../dist/main/library/web-apps.js';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-web-app-')));
app.setPath('userData', path.join(root, 'profile'));
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const RED = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#f00"/></svg>';
const icon = (color) =>
  nativeImage
    .createFromBitmap(
      Buffer.from(
        Array(64 * 64)
          .fill(color)
          .flat(),
      ),
      { width: 64, height: 64 },
    )
    .toPNG();
const pages = {
  '/plain?view=1': ['text/html', '<title>(2) Plain site</title><link rel="icon" sizes="any" href="/red.svg">'],
  '/manifest': [
    'text/html',
    '<title>Ignored</title><link rel="manifest" href="/app.json"><link rel="icon" sizes="16x16" href="/red.svg">',
  ],
  '/app.json': [
    'application/manifest+json',
    JSON.stringify({
      name: 'Real app',
      display: 'standalone',
      start_url: '/manifest',
      icons: [{ src: '/blue.png', sizes: '64x64', type: 'image/png' }],
    }),
  ],
  '/inline': [
    'text/html',
    `<title>Inline</title><link rel="icon" href="data:image/svg+xml,${encodeURIComponent(RED)}">`,
  ],
  '/red.svg': ['image/svg+xml', RED],
};

app
  .whenReady()
  .then(async () => {
    pages['/blue.png'] = ['image/png', icon([255, 0, 0, 255])];
    const server = http.createServer((request, response) => {
      const [type, body] = pages[request.url] ?? ['text/plain', null];
      response.writeHead(body ? 200 : 404, { 'content-type': type }).end(body ?? 'missing');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;

    assert.equal(launcherModule.systemLaunchers('default'), null, 'a development run makes no launchers');
    const folder = path.join(root, 'launchers');
    const launchers = new launcherModule.WebAppLaunchers({
      platform: process.platform,
      folder,
      iconFolder: path.join(root, 'icons'),
      executable: process.execPath,
      profileId: 'default',
      shortcuts: shell,
    });
    const icons = new Map();
    const create = launchers.create.bind(launchers);
    launchers.create = (webApp, png) => {
      const [blue, green, red] = nativeImage.createFromBuffer(png(32)).toBitmap().subarray(2112);
      icons.set(webApp.name, { red, green, blue });
      return create(webApp, png);
    };
    const messages = [];
    dialog.showMessageBox = async (_window, options) => {
      messages.push(options.message);
      return { response: 0 };
    };
    const store = new webApps.WebAppStore(path.join(root, 'profile'));
    const opened = [];
    let answer = false;
    const host = new controller.WebAppController({
      store,
      launchers,
      icon: path.resolve('resources/icon-512.png'),
      open: (webApp) => opened.push(webApp.startUrl),
      confirm: async () => answer,
    });

    const window = new BaseWindow({ show: false });
    const view = new WebContentsView({ webPreferences: { session: session.fromPartition('web-app') } });
    window.contentView.addChildView(view);
    const contents = view.webContents;
    const install = async (url) => {
      await contents.loadURL(origin + url);
      return host.install(window, contents, () => true);
    };

    assert.equal(await install('/plain?view=1'), false);
    assert.equal(store.list().length, 0);
    assert.equal(fs.existsSync(folder), false, 'nothing is written before the person agrees');

    answer = true;
    assert.equal(await install('/plain?view=1'), true);
    assert.equal(await install('/plain?view=1'), true);
    assert.equal(await install('/manifest'), true);
    assert.equal(await install('/inline'), true);
    const [plain, manifest] = store.list();
    assert.deepEqual([plain.name, plain.startUrl, plain.scope], ['Plain site', `${origin}/plain?view=1`, `${origin}/`]);
    assert.deepEqual([manifest.name, manifest.startUrl], ['Real app', `${origin}/manifest`]);
    assert.equal(store.list().length, 3);
    assert.equal(opened.length, 4);
    assert.deepEqual(messages, []);
    assert.ok(icons.get('Plain site').red > 200 && icons.get('Plain site').blue < 60, 'an SVG page icon is used');
    assert.ok(icons.get('Inline').red > 200 && icons.get('Inline').blue < 60, 'an icon inside the page is used');
    assert.ok(icons.get('Real app').blue > 200 && icons.get('Real app').red < 60, 'the manifest icon is larger');
    assert.equal(fs.readdirSync(folder).length, 3);

    if (process.platform === 'darwin') {
      const iconset = path.join(root, 'out.iconset');
      const bundled = path.join(folder, 'Plain site.app/Contents/Resources/icon.icns');
      execFileSync('/usr/bin/iconutil', ['-c', 'iconset', '-o', iconset, bundled]);
      assert.equal(fs.readdirSync(iconset).length, 7);
    }
    if (process.platform === 'win32') {
      const link = shell.readShortcutLink(path.join(folder, 'Plain site.lnk'));
      assert.equal(link.args, `--yalqen-profile=default --yalqen-web-app=${plain.id}`);
    }

    const remove = async (index) => {
      await host.menu(window)[index].submenu.at(-1).click();
      await new Promise((resolve) => setTimeout(resolve, 200));
    };
    await remove(0);
    assert.equal(store.list().length, 2);
    assert.equal(fs.readdirSync(folder).length, 2);

    fs.rmSync(folder, { recursive: true });
    fs.writeFileSync(folder, 'not a folder');
    assert.equal(await install('/plain?view=1'), true, 'the app stays installed without a launcher');
    assert.equal(store.list().length, 3);
    assert.equal(messages.length, 1);
    assert.match(messages[0], /Plain site/);
    server.close();
    console.log('PASS: any local or secure site installs, with its icon and a launcher that goes away with it');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => clearTimeout(deadline));
registerWillQuit(() => removeDirectory(root));
