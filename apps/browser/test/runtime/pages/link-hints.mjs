import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import linkHints from '../../../dist/main/pages/link-hints.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-link-hints-'));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 40_000);
const SCREENSHOTS = process.env.OUT;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const RECORD = `<script>
  window.seen = [];
  window.clicked = [];
  for (const type of ['keydown', 'keypress', 'keyup'])
    addEventListener(type, (event) => seen.push(type + ':' + event.key), true);
  addEventListener('click', (event) => {
    const target = event.composedPath()[0];
    if (target.closest('a')) event.preventDefault();
    clicked.push(target.id + ':' + event.isTrusted);
  }, true);
</script>`;
const PAGES = {
  '/main': `<title>Main</title>${RECORD}<style>body{margin:20px;font:16px sans-serif}p{margin:12px 0}</style>
    <p><a id=first href=/one>First link</a> <a href=/two id=second>Second link</a></p>
    <p><button id=button>Button</button> <button disabled>Disabled</button></p>
    <p><input id=field value=text> <label for=field>Label of a shown field</label></p>
    <p><label id=custom><input type=checkbox style="display:none">Custom box</label></p>
    <p><span id=pointer style="cursor:pointer">Script button <b>inside</b></span></p>
    <p id=shadow-host></p>
    <p style="position:relative"><a href=/covered id=covered>Covered</a><span style="position:absolute;inset:0;background:#ddd"></span></p>
    <p style="visibility:hidden"><a href=/hidden>Hidden</a></p>
    <iframe id=frame src=/frame style="border:7px solid;padding:5px;width:300px;height:80px"></iframe>
    <iframe src="data:text/html,<a href=/>Other site</a>" style="width:200px;height:60px"></iframe>
    <p style="margin-top:3000px"><a href=/below>Below</a></p>
    <script>
      document.getElementById('shadow-host').attachShadow({ mode: 'open' }).innerHTML = '<a id=in-shadow href=/shadow>In shadow</a>';
    </script>`,
  '/frame': `<body style="margin:0"><button id=in-frame onclick="parent.clicked.push('in-frame:' + event.isTrusted)">In frame</button><p style="margin-top:300px"><a href=/x>Below in frame</a></p>`,
  '/many': `<title>Many</title>${RECORD}<style>a{display:inline-block;width:30px;margin:2px}</style>${Array.from({ length: 400 }, (_, i) => `<a id=n${i} href=/n/${i}>${i}</a>`).join(' ')}`,
  '/rtl': `<html dir=rtl><title>RTL</title>${RECORD}<style>::-webkit-scrollbar{width:40px}body{margin:20px}</style><p><a id=first href=/one>رابط أول</a> <button id=button>زر</button></p><div style="height:3000px">`,
  '/dialog': `<title>Dialog</title>${RECORD}<a id=behind href=/behind>Behind</a><dialog id=dialog><button id=button>In dialog</button></dialog><script>dialog.showModal()</script>`,
  '/empty': '<title>Empty</title><p>Nothing here</p>',
};
const server = http.createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (request.url === '/strict') {
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'none'; script-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'; sandbox allow-same-origin",
    );
    response.end('<title>Strict</title><p><a href="#clicked">Strict link</a></p>');
  } else response.end(PAGES[request.url] ?? 'x');
});

async function overlay(contents) {
  const send = (method, params) => contents.debugger.sendCommand(method, params);
  const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
  const all = (node) => [node, ...[...(node.children ?? []), ...(node.shadowRoots ?? [])].flatMap(all)];
  const shadow = all(root).find((node) => node.shadowRootType === 'closed');
  if (!shadow) return null;
  const { object } = await send('DOM.resolveNode', { backendNodeId: shadow.backendNodeId });
  const { result } = await send('Runtime.callFunctionOn', {
    objectId: object.objectId,
    functionDeclaration: `function () {
      return [...this.querySelectorAll('span')].map((tag) => {
        const { x, y, width, height } = tag.getBoundingClientRect();
        return { text: tag.textContent, shown: !tag.hidden, x, y, width, height };
      });
    }`,
    returnByValue: true,
  });
  return result.value;
}

async function until(check, label) {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await wait(20);
  }
  throw new Error(`timed out: ${label}`);
}

function press(contents, keyCode, modifiers = []) {
  contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  if (keyCode.length === 1 && modifiers.length === 0) contents.sendInputEvent({ type: 'char', keyCode });
  contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
}

async function shot(contents, name) {
  if (!SCREENSHOTS) return;
  const { data } = await contents.debugger.sendCommand('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SCREENSHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const site = `http://localhost:${server.address().port}`;
    const window = new BrowserWindow({
      show: false,
      width: 1000,
      height: 800,
      webPreferences: { session: session.fromPartition('link-hints'), sandbox: true, contextIsolation: true },
    });
    const { webContents: contents } = window;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.debugger.attach('1.3');
    const page = (code) => contents.executeJavaScript(code);
    const load = async (pathname) => {
      await window.loadURL(site + pathname);
      // Chromium drops clicks and keys that reach a page before its first paint. Only macOS paints a hidden window.
      if (process.platform !== 'darwin') return;
      const painted = [{ code: "performance.getEntriesByType('paint').length > 0" }];
      await until(() => contents.executeJavaScriptInIsolatedWorld(999, painted), 'first paint');
    };
    const open = async () => {
      linkHints.toggleLinkHints(contents);
      return until(() => overlay(contents), 'labels');
    };
    const gone = () => until(async () => !(await overlay(contents)), 'labels removed');
    const labelAt = async (labels, id) => {
      const { x, y } = await page(
        `(({ x, y }) => ({ x, y }))(document.getElementById('${id}').getBoundingClientRect())`,
      );
      const [nearest] = labels.toSorted((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
      assert.ok(Math.hypot(nearest.x - x, nearest.y - y) < 12, `${id} has a label at its corner`);
      return nearest.text;
    };
    const choose = async (id) => {
      const text = await labelAt(await open(), id);
      for (const letter of text) press(contents, letter);
      await gone();
      await wait(60);
      return page('clicked.splice(0)');
    };

    await load('/main');
    await wait(200);
    let labels = await open();
    await shot(contents, 'main');
    assert.equal(labels.length, 8, 'first, second, button, field, custom, pointer, shadow, frame');
    assert.equal(await page("document.querySelector('[popover]').shadowRoot"), null);
    assert.equal(await page('typeof __yalqenLinkHints'), 'undefined');
    press(contents, 'Escape');
    await gone();

    assert.deepEqual(await choose('first'), ['first:true']);
    assert.deepEqual(await choose('button'), ['button:true']);
    assert.deepEqual(await choose('pointer'), ['pointer:true']);
    assert.equal((await choose('custom'))[0], 'custom:true');
    assert.deepEqual(await choose('shadow-host'), ['in-shadow:true']);
    labels = await open();
    const frame = await page(
      "(({ x, y }) => ({ x: x + 12, y: y + 12 }))(document.getElementById('frame').getBoundingClientRect())",
    );
    const inFrame = labels.find((tag) => Math.hypot(tag.x - frame.x, tag.y - frame.y) < 12);
    press(contents, inFrame.text);
    await gone();
    await wait(60);
    assert.deepEqual(await page('clicked.splice(0)'), ['in-frame:true']);
    assert.deepEqual(await page('seen'), [], 'no key reached the page');

    await choose('field');
    assert.equal(await page('document.activeElement.id'), 'field');
    press(contents, 'z');
    await wait(60);
    assert.ok((await page('document.activeElement.value')).includes('z'), 'typing works right after');
    await page('seen.length = 0');

    // A focused field gives the letters up and gets the focus back on Escape.
    await open();
    assert.equal(await page('document.activeElement === document.body'), true);
    press(contents, 'x');
    press(contents, 'Escape');
    await gone();
    assert.equal(await page('document.activeElement.id'), 'field');
    assert.deepEqual(await page('seen'), []);

    // The last letter is still down when the field gets the focus: its repeats and its release stay out of it.
    const value = await page('document.activeElement.value');
    const [letter] = await labelAt(await open(), 'field');
    contents.sendInputEvent({ type: 'keyDown', keyCode: letter });
    await until(() => page("document.activeElement.id === 'field'"), 'field focused');
    for (let i = 0; i < 3; i++) {
      contents.sendInputEvent({ type: 'keyDown', keyCode: letter, modifiers: ['isautorepeat'] });
      contents.sendInputEvent({ type: 'char', keyCode: letter, modifiers: ['isautorepeat'] });
    }
    contents.sendInputEvent({ type: 'keyUp', keyCode: letter });
    await wait(60);
    assert.equal(await page('document.activeElement.value'), value);
    assert.deepEqual(await page('seen'), []);
    press(contents, letter);
    await wait(60);
    assert.deepEqual(await page('seen.splice(0).length'), 3, 'the next press reaches the page');
    await page('clicked.length = 0');

    // Letters typed before the labels are drawn count too.
    const firstLabel = await labelAt(await open(), 'first');
    press(contents, 'Escape');
    await gone();
    linkHints.toggleLinkHints(contents);
    press(contents, firstLabel);
    await wait(300);
    assert.deepEqual(await page('clicked.splice(0)'), ['first:true']);

    // Scrolling, a click and navigation remove the labels, and the page gets its keys back.
    for (const leave of [
      () => page('scrollTo(0, 5)'),
      () => {
        for (const type of ['mouseDown', 'mouseUp'])
          contents.sendInputEvent({ type, button: 'left', clickCount: 1, x: 900, y: 700 });
      },
      () => load('/many'),
    ]) {
      await open();
      await leave();
      await gone();
      await until(() => !linkHints.hasLinkHints(contents), 'keys released');
    }
    press(contents, 'q');
    await wait(60);
    assert.ok((await page('seen.splice(0)')).includes('keydown:q'));

    // Many links: short labels, and no label starts with another one.
    const started = performance.now();
    labels = await open();
    console.log(`400 links: ${Math.round(performance.now() - started)} ms`);
    await shot(contents, 'many');
    assert.equal(labels.length, 400);
    const texts = labels.map(({ text }) => text);
    assert.ok(texts.every((text) => text.length <= 3));
    assert.ok(!texts.some((a) => texts.some((b) => a !== b && b.startsWith(a))));
    const long = texts.at(-1);
    press(contents, long[0]);
    await wait(60);
    const narrowed = (await overlay(contents)).filter(({ shown }) => shown);
    assert.ok(narrowed.length < 400 && narrowed.every(({ text }) => text.startsWith(long[0])));
    press(contents, 'Backspace');
    await wait(60);
    assert.equal((await overlay(contents)).filter(({ shown }) => shown).length, 400);
    for (const letter of long) press(contents, letter);
    await gone();
    await wait(60);
    assert.deepEqual(await page('clicked.splice(0)'), ['n399:true']);

    for (const zoom of [1.5, 0.6]) {
      contents.setZoomFactor(zoom);
      await wait(100);
      assert.deepEqual(await choose('n25'), ['n25:true'], `zoom ${zoom}`);
    }
    contents.setZoomFactor(1);

    await load('/rtl');
    await open();
    await shot(contents, 'rtl');
    press(contents, 'Escape');
    await gone();
    assert.deepEqual(await choose('first'), ['first:true']);
    assert.deepEqual(await choose('button'), ['button:true']);

    await load('/dialog');
    assert.equal((await open()).length, 1, 'only the dialog can be clicked');
    await shot(contents, 'dialog');
    press(contents, 'Escape');
    await gone();
    assert.equal(await page('dialog.open'), true, 'Escape closed the labels only');
    assert.deepEqual(await choose('button'), ['button:true']);

    await load('/strict');
    labels = await open();
    await shot(contents, 'strict');
    assert.ok(labels[0].width > 10 && labels[0].width < 40, 'the labels keep their style');
    press(contents, labels[0].text);
    await until(() => contents.getURL().endsWith('#clicked'), 'strict link');

    await load('/empty');
    await new Promise((resolve) => linkHints.toggleLinkHints(contents, { onEmpty: resolve }));
    assert.equal(linkHints.hasLinkHints(contents), false);
    console.log('PASS: link hints click by letter without leaking keys, on zoomed, RTL, strict and framed pages');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  server.close();
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
