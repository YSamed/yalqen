// The Electron entry point of check-tab-organize.mjs: it sets up a throwaway profile, then loads the app itself,
// so the app can never start on the real profile if this file fails.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, BrowserWindow, components, nativeImage, webContents } from 'electron';

const appData = process.env.YALQEN_CHECK_APPDATA ?? '';
if (!path.resolve(appData).startsWith(path.resolve(os.tmpdir()) + path.sep)) {
  console.error('FAIL: YALQEN_CHECK_APPDATA must be a folder in the temp directory');
  process.exit(1);
}
app.setPath('appData', appData);
app.setAppPath(path.resolve(import.meta.dirname, '..'));
// Bench mode keeps the app off the network (threat lists, extension and update checks) and skips the first-run import.
process.env.YALQEN_BENCH = path.join(appData, 'bench.json');
process.env.YALQEN_BENCH_PROFILE = path.join(appData, 'profile');
// Filter lists would otherwise download on the first start of a new profile.
fs.mkdirSync(process.env.YALQEN_BENCH_PROFILE, { recursive: true });
fs.writeFileSync(path.join(process.env.YALQEN_BENCH_PROFILE, 'settings.json'), JSON.stringify({ adBlocking: false }));
delete process.env.YALQEN_BENCH_SCENARIO;
delete process.env.YALQEN_BENCH_URLS;
// Without these each run would fetch the DRM module and other browser components into its new profile.
if (components) components.whenReady = async () => {};
app.commandLine.appendSwitch('disable-component-update');
// Every connection is recorded, so check-tab-organize.mjs can prove the run stayed on this machine.
app.commandLine.appendSwitch('log-net-log', path.join(appData, 'net-log.json'));
const nodeHosts = [];
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : typeof args[0] === 'object' ? args[0] : { host: args[1] };
  if (!options?.path) nodeHosts.push(options?.host ?? 'localhost');
  return connect.apply(this, args);
};
process.on('exit', () => fs.writeFileSync(path.join(appData, 'node-hosts.json'), JSON.stringify(nodeHosts)));
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

// A hidden window draws no frames, so animations would never run; this one draws, is fully clear and lets clicks through.
const showInactive = BaseWindow.prototype.showInactive;
for (const Window of [BaseWindow, BrowserWindow]) {
  for (const name of ['focus', 'moveTop', 'maximize']) Window.prototype[name] = function () {};
  Window.prototype.show = Window.prototype.showInactive = function () {
    this.setOpacity(0);
    this.setIgnoreMouseEvents(true);
    showInactive.call(this);
  };
}
app.focus = () => {};
if (app.dock) app.dock.show = async () => {};
app.on('web-contents-created', (_event, contents) => contents.setBackgroundThrottling(false));

const PAGES = [
  ['localhost', 'Roma otel rehberi', [220, 60, 60]],
  ['localhost', 'Roma otel fiyatları 2026', [50, 110, 230]],
  ['localhost', 'Roma otel yorumları', [220, 60, 60]],
  ['localhost', 'Roma otel haritası', [50, 110, 230]],
  ['127.0.0.1', 'Svelte runes dersi', [40, 160, 90]],
  ['127.0.0.1', 'Svelte runes örnekleri', [220, 170, 40]],
  ['127.0.0.1', 'Svelte runes state kullanımı', [40, 160, 90]],
  ['127.0.0.1', 'Svelte runes effect rehberi', [220, 170, 40]],
];

function icon([red, green, blue]) {
  const bitmap = Buffer.alloc(16 * 16 * 4);
  for (let pixel = 0; pixel < 256; pixel++) bitmap.set([blue, green, red, 255], pixel * 4);
  return nativeImage.createFromBitmap(bitmap, { width: 16, height: 16 }).toPNG();
}

const server = http.createServer((request, response) => {
  const [, kind, index] = request.url.match(/^\/(page|icon)\/(\d+)/) ?? [];
  const page = PAGES[Number(index)];
  if (!page) return response.writeHead(404).end();
  if (kind === 'icon') return response.writeHead(200, { 'content-type': 'image/png' }).end(icon(page[2]));
  response
    .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    .end(`<!doctype html><title>${page[1]}</title><link rel="icon" href="/icon/${index}"><h1>${page[1]}</h1>`);
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const find = (test) => webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && test(contents));
async function until(label, check, limit = 15_000) {
  for (let spent = 0; spent < limit; spent += 100) {
    const value = await Promise.resolve()
      .then(check)
      .catch(() => null);
    if (value) return value;
    await wait(100);
  }
  throw new Error(`timed out waiting for ${label}`);
}
const pass = (text) => console.log(`PASS: ${text}`);

async function check() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const ui = await until('the sidebar', () => find((contents) => contents.getURL().includes('/index.html')));
  const run = (script) => ui.executeJavaScript(script);
  // CI machines ask for reduced motion, which skips the flight on purpose.
  ui.debugger.attach('1.3');
  await ui.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  await until('the sidebar to draw', () => run(`!!document.querySelector('.new-tab-row')`));

  for (const [index, [host]] of PAGES.entries())
    await run(`window.yalqen.send({ type: 'new-tab', url: 'http://${host}:${port}/page/${index}' }); 0`);
  await until('every page with its icon', () =>
    run(
      `[...document.querySelectorAll('.row[data-tab-id] img')].filter((img) => img.src.includes(':${port}/icon/') && img.naturalWidth > 0).length === ${PAGES.length}`,
    ),
  );

  const hint = await until('the organize hint', () =>
    run(`document.querySelector('.organize-hint')?.textContent.trim()`),
  );
  assert.match(hint, /8/);
  pass(`the sidebar offers "${hint}"`);
  await run(`{
    window.flown = new Set();
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.matches('.row')) window.flown.add(this.dataset.tabId);
      return animate.apply(this, args);
    };
    0;
  }`);
  await run(`document.querySelector('.organize-hint .organize').click(); 0`);

  const dialog = await until('the confirm dialog', () =>
    find((contents) => contents.getURL().includes('confirm.html')),
  );
  const items = await until('the dialog items', () =>
    dialog
      .executeJavaScript(`[...document.querySelectorAll('li')].map((item) => item.textContent.trim())`)
      .then((list) => list.length && list),
  );
  assert.equal(items.length, 2);
  // The click closes the dialog, so it waits until this call has its answer.
  await dialog.executeJavaScript(`setTimeout(() => document.querySelector('[data-confirm]').click()); 0`);

  const folders = await until('the new folders', () =>
    run(`(() => {
      const cards = [...document.querySelectorAll('.folder.organized')];
      return cards.length && cards.map((card) => ({
        name: card.dataset.folderCard,
        reason: !!card.querySelector('.folder-reason')?.textContent.trim(),
        ring: !!card.querySelector('.organize-ring'),
        tabs: card.querySelectorAll('.row[data-tab-id]').length,
      }));
    })()`),
  );
  assert.deepEqual(
    folders.map(({ name, tabs }) => [name, tabs]),
    [
      ['Roma otel', 4],
      ['Svelte runes', 4],
    ],
  );
  assert.ok(folders.every(({ reason, ring }) => reason && ring));
  pass('two named folders light up and say why');
  await until('all eight rows to fly in', () => run(`window.flown.size === 8`));
  pass('every filed tab flies into its folder');
  await until('the hint to step aside', () => run(`!document.querySelector('.organize-hint')`));

  const notice = await until('the notice', async () => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed() || !contents.getURL().startsWith('data:')) continue;
      const lines = await contents
        .executeJavaScript(
          `document.getElementById('chip') && [...document.querySelectorAll('.line')].map((line) => [...line.querySelectorAll('img')].filter((img) => img.naturalWidth > 0).length)`,
        )
        .catch(() => null);
      // Icons load one by one, so wait for both folders, not just the first one that fills.
      if (lines?.length && lines.filter((count) => count === 4).length === 2) return lines;
    }
    return null;
  });
  assert.deepEqual(notice, [0, 4, 4, 0]);
  pass('the notice shows each folder with its site icons');

  await until(
    'the highlight to fade',
    () => run(`!document.querySelector('.folder.organized, .folder-reason')`),
    8_000,
  );
  await run(`window.flown.clear(); window.yalqen.send({ type: 'undo-organize-tabs' }); 0`);
  await until('the folders to go', () => run(`!document.querySelector('[data-folder-card]')`));
  await until('the rows to fly back', () => run(`window.flown.size === 8`));
  pass('undo removes the folders and flies the tabs back');
}

await import(new URL('../dist/main/main.js', import.meta.url).href);

app.whenReady().then(() =>
  check()
    .then(() => app.quit())
    .catch((error) => {
      console.error(`FAIL: ${error.message}`);
      app.exit(1);
    })
    .finally(() => server.close()),
);
