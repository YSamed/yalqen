import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../helpers/cleanup-tasks.mjs';
import tabs from '../../dist/main/tabs/tabs.js';
import dock from '../../dist/main/tabs/devtools-dock.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-devtools-view-')));
app.setPath('userData', path.join(profile, 'profile'));
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>DevTools view test</title><p id="hello">DevTools</p>');
});

let tabManager;
async function eventually(predicate, label, describe) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 5000) {
      const details = describe ? await describe().catch((error) => String(error)) : '';
      throw new Error(`Timed out: ${label}${details ? ` (${details})` : ''}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const page = `http://127.0.0.1:${server.address().port}/`;
    const window = new BaseWindow({ show: false, width: 1200, height: 800 });
    tabManager = new tabs.TabManager({
      window,
      session: session.fromPartition('devtools-view'),
      privateSession: session.fromPartition('private-devtools-view'),
      closed: [],
      isBookmarked: () => false,
      hasCertificateException: () => false,
      agentScope: () => false,
      upgradeHttp: () => null,
      onChange() {},
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => false,
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
    });
    tabManager.setPageLayout({ x: 100, y: 50, width: 1000, height: 700 }, 0);
    tabManager.setPageRadius(12);
    const children = () => window.contentView.children;
    const loaded = (id) =>
      eventually(() => tabManager.snapshotFor(id)?.url === page && !tabManager.snapshotFor(id).loading, page);

    const other = tabManager.open(page);
    await loaded(other);
    const inspected = tabManager.open(page);
    await loaded(inspected);
    const tab = tabManager.find(inspected);
    assert.deepEqual(tab.view.getBounds(), { x: 100, y: 50, width: 1000, height: 700 });

    tabManager.toggleDevTools();
    assert.equal(tab.devToolsShown, true);
    assert.equal(tabManager.discardCandidates().find((item) => item.id === inspected).devToolsOpen, true);
    const tools = tab.devTools;
    assert.ok(children().includes(tools));
    assert.deepEqual(tools.getBounds(), { x: 700, y: 50, width: 400, height: 700 });
    assert.deepEqual(tab.view.getBounds(), { x: 100, y: 50, width: 594, height: 700 });
    assert.deepEqual(tabManager.state().devToolsDivider, {
      x: 694,
      y: 50,
      width: 6,
      height: 700,
      value: 40,
      side: 'right',
    });
    await eventually(() => tools.webContents.getURL().startsWith('devtools://'), 'the DevTools frontend in its view');

    tabManager.resizeDevTools(797);
    assert.deepEqual(tools.getBounds(), { x: 800, y: 50, width: 300, height: 700 });
    assert.equal(tab.view.getBounds().width, 694);

    tabManager.activate(other);
    assert.equal(children().includes(tools), false);
    assert.equal(tabManager.state().devToolsDivider, null);
    tabManager.activate(inspected);
    assert.ok(children().includes(tools));

    tabManager.toggleDevTools();
    assert.equal(tab.devToolsShown, false);
    assert.equal(tab.devTools, null);
    assert.equal(children().includes(tools), false);
    assert.deepEqual(tab.view.getBounds(), { x: 100, y: 50, width: 1000, height: 700 });
    await eventually(() => !tools.webContents || tools.webContents.isDestroyed(), 'the closed DevTools page released');
    tabManager.inspect(tab.view.webContents, 10, 10);
    assert.equal(tab.devToolsShown, true);
    const reopened = tab.devTools;
    assert.notEqual(reopened, tools);
    assert.ok(children().includes(reopened));
    await eventually(() => reopened.webContents.getURL().startsWith('devtools://'), 'the reopened DevTools frontend');

    reopened.webContents.close();
    await eventually(() => !tab.devToolsShown && tab.devTools === null, 'DevTools forgotten once its page closed');
    assert.equal(children().includes(reopened), false);
    assert.deepEqual(tab.view.getBounds(), { x: 100, y: 50, width: 1000, height: 700 });
    assert.equal(tabManager.state().devToolsDivider, null);
    tabManager.toggleDevTools();
    const fresh = tab.devTools;
    assert.notEqual(fresh, tools);
    await eventually(() => fresh.webContents.getURL().startsWith('devtools://'), 'a new DevTools page');
    // A kill, not forcefullyCrashRenderer: on Linux that path goes through the crash handler and the process outlives the wait.
    process.kill(fresh.webContents.getOSProcessId(), 'SIGKILL');
    await eventually(() => !tab.devToolsShown && tab.devTools === null, 'DevTools forgotten once its page crashed');
    assert.deepEqual(tab.view.getBounds(), { x: 100, y: 50, width: 1000, height: 700 });
    tabManager.toggleDevTools();
    const last = tab.devTools;
    const trace = [];
    const t0 = Date.now();
    const note = (what) => trace.push(`${Date.now() - t0}ms ${what}`);
    const run = last.webContents.executeJavaScript.bind(last.webContents);
    last.webContents.executeJavaScript = (code, ...rest) => {
      const hook = code === dock.DOCK_SIDE_HOOK;
      if (hook) note('hook called');
      const result = run(code, ...rest);
      if (hook)
        result.then(
          () => note('hook resolved'),
          (error) => note(`hook rejected: ${error}`),
        );
      return result;
    };
    for (const event of ['did-start-loading', 'dom-ready', 'did-finish-load', 'did-fail-load', 'render-process-gone'])
      last.webContents.on(event, () => note(event));
    last.webContents.on('console-message', (event) => note(`console ${event.level}: ${event.message.slice(0, 160)}`));
    const dockScripts = Object.fromEntries(
      ['right', 'left', 'bottom'].map((side) => [
        side,
        `import('devtools://devtools/bundled/ui/legacy/legacy.js').then((m) => m.DockController.DockController.instance().setDockSide('${side}'))`,
      ]),
    );
    const dockSide = (side) => last.webContents.executeJavaScript(dockScripts[side]);
    // DevTools may put an infobar (such as its language offer) above the panels, so the top edge is not checked.
    const frontendFillsView = () =>
      last.webContents.executeJavaScript(
        "(() => { const pane = document.querySelector('.main-tabbed-pane'); if (!pane) return false; const b = pane.getBoundingClientRect(); return Emulation.AdvancedApp.instance().rootSplitWidget.showMode() === 'OnlySidebar' && Math.round(b.x) === 0 && Math.round(b.width) === innerWidth && Math.round(b.bottom) === innerHeight; })()",
      );
    // On a timeout, say what the frontend showed instead, so a failure on a slow runner can be told apart.
    const frontendLayout = () =>
      last.webContents.executeJavaScript(
        "(() => { const pane = document.querySelector('.main-tabbed-pane'); const b = pane?.getBoundingClientRect(); let mode; try { mode = Emulation.AdvancedApp.instance().rootSplitWidget.showMode(); } catch (error) { mode = String(error); } return JSON.stringify({ mode, pane: b && [b.x, b.y, b.width, b.bottom].map(Math.round), inner: [innerWidth, innerHeight], url: location.href.slice(0, 40), ready: document.readyState }); })()",
      );
    const diagnose = async () => {
      const before = await frontendLayout().catch(String);
      await last.webContents.executeJavaScript(dock.DOCK_SIDE_HOOK).catch((error) => note(`manual hook: ${error}`));
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const after = await frontendLayout().catch(String);
      return `${before}; after running the hook again: ${after}; trace: ${trace.join(' | ')}`;
    };
    await eventually(frontendFillsView, 'the DevTools frontend fills its view on the right', diagnose);
    console.log('TRACE', trace.join(' | '));
    await dockSide('bottom');
    await eventually(() => tabManager.state().devToolsDivider?.side === 'bottom', 'DevTools docked to the bottom');
    assert.deepEqual(tab.view.getBounds(), { x: 100, y: 50, width: 1000, height: 414 });
    assert.deepEqual(last.getBounds(), { x: 100, y: 470, width: 1000, height: 280 });
    assert.deepEqual(tabManager.state().devToolsDivider, {
      x: 100,
      y: 464,
      width: 1000,
      height: 6,
      value: 40,
      side: 'bottom',
    });
    await eventually(frontendFillsView, 'the DevTools frontend fills its view at the bottom', frontendLayout);
    await dockSide('left');
    await eventually(() => tabManager.state().devToolsDivider?.side === 'left', 'DevTools docked to the left');
    assert.deepEqual(tab.view.getBounds(), { x: 506, y: 50, width: 594, height: 700 });
    await eventually(frontendFillsView, 'the DevTools frontend fills its view on the left', frontendLayout);
    await dockSide('right');
    await eventually(
      () => tabManager.state().devToolsDivider?.side === 'right' && tabManager.state().devToolsDivider.x === 794,
      'DevTools back on the right',
    );
    assert.deepEqual(tab.view.getBounds(), { x: 100, y: 50, width: 694, height: 700 });

    tabManager.close(inspected);
    await eventually(
      () => !last.webContents || last.webContents.isDestroyed(),
      'the DevTools view closed with its tab',
    );
    console.log(
      'PASS: DevTools opens in its own rounded view beside the page, resizes from the gap, follows its tab, resets when its page closes or crashes and closes with the tab',
    );
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  tabManager?.destroyAll();
  server.close();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
