import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import translate from '../../../dist/main/tabs/translate.js';

const { restorePage, translatePage, TranslationCache } = translate;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-translation-test-'));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30_000);
void run();

const reply = (text) => ({ ok: true, json: async () => [[[text, 'original']], null, 'en'] });

function engine() {
  const requests = [];
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const fetchLike = async (_url, init) => {
    const lines = decodeURIComponent(init.body.slice(2)).split('\n');
    requests.push(lines);
    if (requests.length > 1) await gate;
    return reply(lines.map((line) => `TR ${line}`).join('\n'));
  };
  return { requests, fetchLike, release };
}

const page = `<!doctype html><html><body style="margin:0">
  <nav><a href="#">Home page</a> <a href="#">About us</a></nav>
  ${Array.from({ length: 200 }, (_, index) => `<p style="height:40px;margin:0">Paragraph ${index}</p>`).join('')}
  <p id="kept" translate="no">Keep <b>this text</b></p>
  <div class="notranslate"><span>Also kept</span></div>
  <pre id="code">code block</pre>
  <p id="spaced">   Spaced   text   </p>
</body></html>`;

async function run() {
  try {
    await app.whenReady();
    const window = new BrowserWindow({ width: 600, height: 400, show: false });
    const { webContents } = window;
    await webContents.loadURL(`data:text/html,${encodeURIComponent(page)}`);
    await webContents.executeJavaScript('window.scrollTo(0, 4000)');
    const text = (selector) =>
      webContents.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).textContent`);
    const cache = new TranslationCache();
    const top = await webContents.executeJavaScript('document.elementFromPoint(10, 1).textContent');
    const topIndex = Number(top.split(' ')[1]);
    assert.ok(topIndex > 90 && topIndex < 110, top);

    const first = engine();
    const running = translatePage(webContents, first.fetchLike, 'tr', { cancelled: () => false }, cache);
    while (first.requests.length < 2) await new Promise((resolve) => setTimeout(resolve, 10));
    // What is on screen is asked for first, then the rest below it.
    assert.equal(first.requests[0][0], top);
    // The first batch is already on the page while the others are still out.
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(await text(`p:nth-of-type(${topIndex + 1})`), `TR ${top}`);
    assert.equal(await text('p:nth-of-type(61)'), 'Paragraph 60');
    first.release();
    assert.deepEqual(await running, { source: 'en' });
    const order = first.requests.flat();
    assert.ok(order.indexOf('Paragraph 199') < order.indexOf('Home page'));
    assert.ok(order.indexOf('Home page') < order.indexOf('Paragraph 0'));
    assert.equal(await text('nav'), 'TR Home page TR About us');
    assert.equal(await text('p:nth-of-type(1)'), 'TR Paragraph 0');
    assert.equal(await text('#kept'), 'Keep this text');
    assert.equal(await text('.notranslate'), 'Also kept');
    assert.equal(await text('#code'), 'code block');
    assert.equal(await text('#spaced'), '   TR Spaced text   ');

    await restorePage(webContents);
    assert.equal(await text('nav'), 'Home page About us');
    assert.equal(await text('#spaced'), '   Spaced   text   ');

    // Translating the same page again needs no request.
    const second = engine();
    assert.deepEqual(await translatePage(webContents, second.fetchLike, 'tr', { cancelled: () => false }, cache), {
      source: 'en',
    });
    assert.equal(second.requests.length, 0);
    assert.equal(await text('p:nth-of-type(51)'), 'TR Paragraph 50');
    await restorePage(webContents);

    // A run cancelled part-way puts the page back.
    let cancelled = false;
    const third = engine();
    const cancelling = translatePage(webContents, third.fetchLike, 'de', { cancelled: () => cancelled });
    while (third.requests.length < 2) await new Promise((resolve) => setTimeout(resolve, 10));
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(await text(`p:nth-of-type(${topIndex + 1})`), `TR ${top}`);
    cancelled = true;
    third.release();
    assert.equal(await cancelling, null);
    assert.equal(await text(`p:nth-of-type(${topIndex + 1})`), top);
    // Text removed while its batch is out is skipped; hidden text is still translated.
    await webContents.loadURL(
      `data:text/html,${encodeURIComponent(page.replace('<nav>', '<nav><span hidden>Hidden note</span>'))}`,
    );
    const fourth = engine();
    const removing = translatePage(webContents, fourth.fetchLike, 'tr', { cancelled: () => false });
    while (fourth.requests.length < 2) await new Promise((resolve) => setTimeout(resolve, 10));
    await webContents.executeJavaScript('document.querySelector("p:nth-of-type(150)").remove()');
    fourth.release();
    assert.deepEqual(await removing, { source: 'en' });
    assert.equal(await text('nav span'), 'TR Hidden note');
    assert.equal(await text('p:nth-of-type(150)'), 'TR Paragraph 150');

    // A batch that fails puts back what earlier batches wrote.
    await webContents.loadURL(`data:text/html,${encodeURIComponent(page)}`);
    let failing = 0;
    const failingFetch = async (_url, init) => {
      const lines = decodeURIComponent(init.body.slice(2)).split('\n');
      if (++failing > 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return { ok: false, json: async () => null };
      }
      return reply(lines.map((line) => `TR ${line}`).join('\n'));
    };
    await assert.rejects(translatePage(webContents, failingFetch, 'tr', { cancelled: () => false }), /request failed/);
    assert.equal(await webContents.executeJavaScript('document.body.textContent.includes("TR ")'), false);

    // A page that opts out as a whole has nothing to translate.
    await webContents.loadURL(
      `data:text/html,${encodeURIComponent('<html translate="no"><body><p>Hello there</p></body></html>')}`,
    );
    await assert.rejects(
      translatePage(webContents, engine().fetchLike, 'tr', { cancelled: () => false }),
      /nothing to translate/,
    );

    console.log('PASS: page translation fills in on-screen text first, reuses translations and undoes cancelled runs');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    app.quit();
  }
}

registerBeforeQuit(() => {
  clearTimeout(deadline);
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
