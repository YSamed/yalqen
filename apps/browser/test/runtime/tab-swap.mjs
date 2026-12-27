import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { finish, waitUntil } from '../helpers/interface-harness.mjs';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import tabs from '../../dist/main/tabs/tabs.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-tab-swap-')));
app.setPath('userData', profile);
const pagePreload = path.join(profile, 'page-preload.js');
fs.writeFileSync(pagePreload, '');
const deadline = setTimeout(() => app.exit(1), 40_000);
let manager;
registerBeforeQuit(() => {
  clearTimeout(deadline);
  manager?.destroyAll();
});
registerWillQuit(() => removeDirectory(profile));

finish(
  app.whenReady().then(async () => {
    const window = new BaseWindow({ show: true, width: 800, height: 600 });
    manager = new tabs.TabManager({
      window,
      session: session.fromPartition('tab-swap'),
      privateSession: session.fromPartition('private-tab-swap'),
      pagePreload,
      closed: [],
      isBookmarked: () => false,
      hasCertificateException: () => false,
      agentScope: () => false,
      upgradeHttp: () => null,
      onChange() {},
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => false,
      pinnedTabsStayHome: () => false,
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      onPeek() {},
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
      popupsAllowed: () => false,
    });
    manager.setPageLayout({ x: 0, y: 0, width: 800, height: 600 });
    const first = manager.open('data:text/html,<title>One</title>one');
    const one = manager.active().view;
    const second = manager.open('data:text/html,<title>Two</title>two', { activate: false });
    const two = manager.find(second).view;
    await waitUntil(() => !one.webContents.isLoading() && !two.webContents.isLoading(), 'both pages to load');
    const attached = () => window.contentView.children;
    const colors = [];
    const setBackgroundColor = two.setBackgroundColor.bind(two);
    two.setBackgroundColor = (color) => {
      colors.push(color);
      setBackgroundColor(color);
    };

    manager.activate(second);
    assert.deepEqual(attached(), [one, two], 'the page left stays below the arriving one');
    await waitUntil(() => attached().length === 1, 'the page left to go once the arriving one drew');
    assert.deepEqual(attached(), [two]);
    assert.equal(colors[0], '#00000000', 'the arriving page lets the old one show through until it draws');
    assert.ok(colors.length === 2 && colors[1] !== '#00000000', 'then it gets its own background back');
    console.log('PASS: switching tabs keeps the old page on screen until the new one has drawn');

    manager.activate(first);
    manager.activate(second);
    manager.activate(first);
    assert.deepEqual(attached(), [two, one]);
    await waitUntil(() => attached().length === 1, 'quick switches to settle');
    assert.deepEqual(attached(), [one]);
    console.log('PASS: quick switches settle on the last tab, with every older page gone');
  }),
);
