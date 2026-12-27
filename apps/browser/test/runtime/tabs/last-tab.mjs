import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BaseWindow, protocol, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-last-tab-'));
app.setPath('userData', path.join(profile, 'data'));
protocol.registerSchemesAsPrivileged([{ scheme: 'yalqen', privileges: { standard: true, secure: true } }]);
const deadline = setTimeout(() => app.exit(1), 30_000);
const windows = [];
registerBeforeQuit(() => {
  clearTimeout(deadline);
  for (const window of windows) window.destroy();
});
registerWillQuit(() => removeDirectory(profile));
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const noop = new Proxy(() => undefined, { get: (_target, key) => (key === 'then' ? undefined : noop) });

function page(name) {
  const file = path.join(profile, `${name}.html`);
  fs.writeFileSync(file, `<title>${name}</title><p>${name}</p>`);
  return pathToFileURL(file).href;
}

async function eventually(predicate, label) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > 5000) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function open({ closes }) {
  const window = new BaseWindow({ show: false, width: 800, height: 600 });
  windows.push(window);
  const closed = [];
  const options = {
    window,
    session: session.defaultSession,
    privateSession: session.fromPartition('last-tab-private'),
    pagePreload: path.resolve('dist/preload/page-preload.js'),
    pageTheme: '',
    privateWindow: false,
    developerWindow: false,
    webAppScope: undefined,
    readerStore: undefined,
    zoomFor: () => 1,
    defaultZoom: () => 1,
    requestRules: () => [],
    translation: () => ({ enabled: false, language: 'en' }),
    closed: [],
    spaceIds: () => [],
    freezeBackground: () => false,
    closeWhenEmpty: () => {
      if (closes) closed.push(window);
      return closes;
    },
  };
  // Callbacks the page wiring calls but this test does not check answer nothing.
  const manager = new tabs.TabManager(
    new Proxy(options, { get: (target, key) => (key in target ? target[key] : noop) }),
  );
  manager.setPageLayout({ x: 0, y: 0, width: 800, height: 600 });
  return { closed, manager, pages: () => window.contentView.children, window };
}

const rows = (manager) => manager.state().listOrder;

app
  .whenReady()
  .then(async () => {
    protocol.handle(
      'yalqen',
      () => new Response('<title>Search</title>', { headers: { 'content-type': 'text/html' } }),
    );
    const main = open({ closes: false });
    const other = open({ closes: true });

    const only = main.manager.open(page('only'));
    main.manager.close(only);
    await eventually(() => main.manager.showsSearchPage, 'the search page');
    const search = main.manager.activeTabId;
    assert.deepEqual(rows(main.manager), []);
    assert.equal(main.pages().length, 1);
    await eventually(() => main.manager.activeContents()?.getTitle() === 'Search', 'the search page to load');
    assert.equal(main.manager.showsSearchPage, true);
    console.log('PASS: closing the last tab shows the search page without a row');

    main.manager.navigate(page('found'));
    await eventually(() => rows(main.manager).length === 1, 'the row of the page that was searched for');
    assert.deepEqual(rows(main.manager), [search]);
    assert.equal(main.manager.showsSearchPage, false);
    main.manager.goBack();
    await eventually(() => main.manager.activeUrl === 'yalqen://newtab/', 'the way back');
    assert.deepEqual(rows(main.manager), [search]);
    console.log('PASS: the search page becomes a tab once it goes somewhere, and stays one');

    main.manager.close(search);
    await eventually(() => main.manager.showsSearchPage, 'the search page again');
    const moving = other.manager.open(page('moving'));
    const webContents = other.manager.activeContents();
    const moved = other.manager.detach(moving);
    assert.deepEqual(other.closed, [other.window]);
    assert.equal(other.manager.activeTabId, null);
    assert.equal(other.pages().length, 0);
    main.manager.adopt(moved);
    assert.deepEqual(rows(main.manager), [moving]);
    assert.equal(main.manager.count, 1, 'the search page gives way to the tab');
    assert.equal(main.manager.activeContents(), webContents, 'the page moves without loading again');
    assert.deepEqual(main.pages(), [moved.view]);
    console.log(
      'PASS: the only tab of a window moves to another one, takes the place of its search page and leaves none',
    );
  })
  .then(
    () => app.quit(),
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
