import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session, WebContentsView } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import badge from '../../../dist/main/app/app-badge.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-app-badge-')));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>Badge</title>');
});

// Only macOS can read the badge back.
const checked = process.platform === 'darwin';

app
  .whenReady()
  .then(async () => {
    if (!checked) return console.log('PASS: skipped, the app badge can only be read on macOS');
    let siteBadges = true;
    badge.installAppBadge(() => siteBadges);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const browsing = session.fromPartition('app-badge');
    badge.routeAppBadges(browsing);
    const window = new BaseWindow({ show: false });
    const open = async () => {
      const view = new WebContentsView({ webPreferences: { session: browsing } });
      window.contentView.addChildView(view);
      await view.webContents.loadURL(`http://127.0.0.1:${port}/`);
      return view.webContents;
    };
    const shows = async (expected, label) => {
      const start = Date.now();
      while (app.dock.getBadge() !== expected) {
        if (Date.now() - start > 5000) assert.equal(app.dock.getBadge(), expected, label);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    const run = (contents, code) => contents.executeJavaScript(`navigator.${code}`);

    const mail = await open();
    const chat = await open();
    await run(mail, 'setAppBadge(3)');
    await shows('3', 'a page sets the badge');
    await run(chat, 'setAppBadge(5)');
    await shows('8', 'two pages add up');
    await run(chat, 'clearAppBadge()');
    await shows('3', 'clearing one page keeps the other');
    await run(mail, 'setAppBadge()');
    await shows('•', 'a badge without a number');
    await assert.rejects(run(mail, 'setAppBadge(-1)'));
    await run(mail, 'setAppBadge(4)');
    await mail.loadURL(`http://127.0.0.1:${port}/inbox`);
    await shows('4', 'the same site keeps its badge');
    await mail.loadURL(`http://localhost:${port}/`);
    await shows('', 'another site does not inherit the badge');
    await run(mail, 'setAppBadge(2)');
    await shows('2', 'the new site sets its own badge');
    siteBadges = false;
    badge.refreshAppBadge();
    await shows('', 'turning site badges off clears the icon at once');
    await run(mail, 'setAppBadge(7)');
    await run(mail, 'clearAppBadge()');
    // The preload sends without waiting, so give the main process time to handle the calls before checking.
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(app.dock.getBadge(), '', 'with site badges off the calls resolve and the icon stays clear');
    siteBadges = true;
    badge.refreshAppBadge();
    await shows('7', 'turning site badges back on shows the open pages');
    mail.close();
    await shows('', 'closing the page removes its badge');
    console.log('PASS: the app badge belongs to open pages and goes away with them');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  server.close();
});

registerWillQuit(() => removeDirectory(profile));
