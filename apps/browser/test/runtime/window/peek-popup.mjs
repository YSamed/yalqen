import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { finish, sendMouse, waitUntil } from '../../helpers/interface-harness.mjs';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import peekWindow from '../../../dist/main/window/link-peek.js';
import overlayView from '../../../dist/main/window/overlay-view.js';
import pageView from '../../../dist/main/tabs/page-view.js';
import tabs from '../../../dist/main/tabs/tabs.js';
import interfacePages from '../../../dist/main/pages/interface-pages.js';
import internalPages from '../../../dist/main/pages/internal-pages.js';

app.commandLine.appendSwitch('force-prefers-reduced-motion');
const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-peek-popup-')));
app.setPath('userData', profile);
internalPages.registerInternalScheme();
const pagePreload = path.join(profile, 'page-preload.js');
fs.writeFileSync(pagePreload, '');

const server = http.createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html');
  const popup = `window.open('/sign-in', 'sign-in', 'width=500,height=600')`;
  response.end(
    {
      '/site': `<title>Site</title><body style="margin:0"><button style="width:100%;height:200px" onclick="${popup}">Sign in</button>
        <a href="/plain" target="_blank" style="display:block;height:200px">Plain link</a>
        <script>onmessage = (event) => { document.title = 'Signed in ' + event.data; }</script>`,
      '/uninvited': `<title>Uninvited</title><script>${popup}</script>`,
    }[request.url] ?? '<title>Other</title>',
  );
});
const deadline = setTimeout(() => app.exit(1), 40_000);
let manager;
registerBeforeQuit(() => {
  clearTimeout(deadline);
  manager?.destroyAll();
  server.close();
});
registerWillQuit(() => removeDirectory(profile));

finish(
  app.whenReady().then(async () => {
    interfacePages.serveInterface(session.defaultSession, path.resolve('dist/renderer'));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const browsing = session.fromPartition('peek-popup');
    const main = new BaseWindow({ show: false });
    manager = new tabs.TabManager({
      window: main,
      session: browsing,
      privateSession: session.fromPartition('private-peek-popup'),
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
    const openPeek = async (route) => {
      let page;
      const window = new BaseWindow({ show: false, width: 480, height: 680 });
      const peek = new peekWindow.LinkPeek({
        window,
        page: path.resolve('dist/renderer/peek.html'),
        docked: true,
        area: () => ({ x: 0, y: 0, width: 480, height: 640 }),
        colors: () => ({ accent: '#0f7fc6', tint: null }),
        createPageView: () => (page = pageView.createPageView(pagePreload, browsing)),
        createOverlay: () => overlayView.createOverlayView(path.resolve('dist/preload/peek-preload.js')),
        upgradeHttp: () => null,
        onPromote: (peeked) => {
          const id = manager.adoptView(peeked.view, peeked, 'active');
          window.close();
          return (details) => manager.answerWindowOpen(id, details);
        },
        onClosed: () => window.close(),
      });
      peek.open(origin + route, false, { tabId: null, url: origin });
      const { webContents } = page;
      webContents.setBackgroundThrottling(false);
      await waitUntil(() => window.contentView.children.includes(page), `the peek to show ${route}`);
      await waitUntil(() => !webContents.isLoading(), `${route} to load in the peek`);
      return { window, peek, webContents };
    };
    const click = async (contents, y) => {
      await sendMouse(contents, 'mouseDown', { x: 100, y });
      // The release may leave the page at once, so nothing waits for the old page to report it.
      contents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: 100, y });
    };

    const uninvited = await openPeek('/uninvited');
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(uninvited.webContents.getURL(), `${origin}/uninvited`);
    assert.equal(manager.tabs.length, 0);
    uninvited.peek.close();

    const plain = await openPeek('/site');
    await click(plain.webContents, 300);
    await waitUntil(() => plain.webContents.getURL() === `${origin}/plain`, 'a plain link to stay in the peek');
    assert.equal(manager.tabs.length, 0);
    plain.peek.close();

    const site = await openPeek('/site');
    await click(site.webContents, 100);
    await waitUntil(() => manager.tabs.length === 2, 'the site and its sign-in popup as tabs');
    await waitUntil(() => site.window.isDestroyed(), 'the peek window to close');
    assert.equal(site.webContents.getURL(), `${origin}/site`);
    const popup = manager.active().view.webContents;
    await waitUntil(() => popup.getURL() === `${origin}/sign-in` && !popup.isLoading(), 'the popup page');
    await popup.executeJavaScript(`opener.postMessage('token', '*'); setTimeout(() => window.close(), 50); true`);
    await waitUntil(() => manager.tabs.length === 1, 'the popup to close');
    assert.equal(site.webContents.getTitle(), 'Signed in token');
    assert.equal(manager.active().view.webContents, site.webContents);

    console.log(
      'PASS: a sign-in popup moves a peeked page into a tab, keeps its opener and leaves the page open when it closes; plain links stay in the peek and uninvited popups are refused',
    );
  }),
);
