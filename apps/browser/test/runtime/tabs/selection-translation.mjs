import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import translate from '../../../dist/main/tabs/translate.js';

const { translateSelection, TranslationCache } = translate;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-selection-translation-test-'));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30_000);
void run();

function engine() {
  const requests = [];
  const fetchLike = async (_url, init) => {
    const lines = decodeURIComponent(init.body.slice(2)).split('\n');
    requests.push(lines);
    const text = lines.map((line) => `TR ${line}`).join('\n');
    return { ok: true, json: async () => [[[text, 'original']], null, 'en'] };
  };
  return { requests, fetchLike };
}

const page = `<!doctype html><html><body>
  <p id="one">Good morning <b>dear</b> friends</p>
  <p id="two">Good morning <b>dear</b> friends</p>
</body></html>`;

async function run() {
  try {
    await app.whenReady();
    const window = new BrowserWindow({ width: 600, height: 400, show: false });
    const { webContents } = window;
    await webContents.loadURL(`data:text/html,${encodeURIComponent(page)}`);
    const html = (selector) =>
      webContents.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).innerHTML`);
    const select = (selector) =>
      webContents.executeJavaScript(`(() => {
        const paragraph = document.querySelector(${JSON.stringify(selector)});
        const range = document.createRange();
        range.setStart(paragraph.firstChild, 5);
        range.setEnd(paragraph.lastChild, 4);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      })()`);
    const cache = new TranslationCache();

    // Only the selected part of each text node changes; the rest of the line stays as it was.
    await select('#one');
    const first = engine();
    assert.equal(await translateSelection(webContents, first.fetchLike, 'tr', cache), true);
    assert.deepEqual(first.requests, [['morning', 'dear', 'fri']]);
    assert.equal(await html('#one'), 'Good TR morning <b>TR dear</b> TR friends');

    // The same words selected again come from the cache.
    await select('#two');
    const second = engine();
    assert.equal(await translateSelection(webContents, second.fetchLike, 'tr', cache), true);
    assert.equal(second.requests.length, 0);
    assert.equal(await html('#two'), await html('#one'));

    // A selection holding nothing translatable is an error and changes nothing.
    await webContents.executeJavaScript('window.getSelection().removeAllRanges()');
    await assert.rejects(translateSelection(webContents, engine().fetchLike, 'tr', cache), /nothing selected/);
    assert.equal(await webContents.executeJavaScript('window.__yalqenSelectionTranslation === undefined'), true);
    console.log('PASS: selection translation changes only the selected text and reuses earlier translations');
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
