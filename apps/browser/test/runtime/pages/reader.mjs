import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { app, BrowserWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import { codeLiteral } from '../../helpers/code-literal.mjs';
import reader from '../../../dist/main/pages/reader.js';
import readerStore from '../../../dist/main/pages/reader-store.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-reader-'));
app.setPath('userData', profile);
const windows = [];
const deadline = setTimeout(() => app.exit(1), 30_000);
const paragraph =
  'The browser should preserve the article while removing distractions. This is a detailed account of a scientific journey, with observations, careful measurements, and useful conclusions. Readers can follow the argument and compare the evidence without navigation controls interrupting their progress. ';
const article = `<title>Scientific journey</title><meta name=author content="Ada Lovelace"><nav><a href=/nav>Navigation clutter</a></nav><form><input id=draft></form><article><h1>Scientific journey</h1>${Array.from({ length: 12 }, () => `<p>${paragraph}</p>`).join('')}<p><a href=/reference>Useful reference</a> <a href="javascript:window.pwned=1" onclick="window.pwned=1">Unsafe link</a></p><form><input value="Form secret" name=secret></form><iframe src=/frame></iframe></article><aside class=advertisement>Advertisement clutter</aside>`;
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  if (req.url === '/strict')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'none'; script-src 'none'; img-src 'none'; require-trusted-types-for 'script'; trusted-types none",
    );
  res.end(
    req.url === '/short'
      ? '<title>Dashboard</title><input id=draft><p>Short dashboard</p>'
      : req.url === '/frame'
        ? '<input value="Frame secret">'
        : article,
  );
});
function windowFor(browsing) {
  const window = new BrowserWindow({
    show: false,
    width: 1000,
    height: 800,
    webPreferences: { session: browsing, sandbox: true, contextIsolation: true },
  });
  windows.push(window);
  return window;
}
async function shadow(contents, operation) {
  const tree = await contents.debugger.sendCommand('DOM.getDocument', { depth: -1, pierce: true });
  const all = (node) => [node, ...[...(node.children ?? []), ...(node.shadowRoots ?? [])].flatMap(all)];
  const host = all(tree.root).find((node) => node.attributes?.includes('data-yalqen-reader'));
  assert.ok(host);
  const resolved = await contents.debugger.sendCommand('DOM.resolveNode', { nodeId: host.shadowRoots[0].nodeId });
  const result = await contents.debugger.sendCommand('Runtime.callFunctionOn', {
    objectId: resolved.object.objectId,
    functionDeclaration: `function(){${operation}}`,
    returnByValue: true,
  });
  if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function click(contents, label) {
  const rect = await shadow(
    contents,
    `const button=[...this.querySelectorAll('button,input')].find(b=>[b.textContent,b.ariaLabel].includes(${codeLiteral(label)}));const r=button.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`,
  );
  contents.focus();
  contents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...rect });
  contents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...rect });
  await new Promise((resolve) => setTimeout(resolve, 30));
}
async function until(check, label) {
  for (const end = Date.now() + 5000; Date.now() < end;) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out: ${label}`);
}
// The real voices would speak through the speakers of whoever runs this test.
const FAKE_SPEECH = `(() => {
  globalThis.said = [];
  globalThis.cancelled = 0;
  const voices = [
    { name: 'Network', lang: 'en-US', localService: false, default: true },
    { name: 'Local', lang: 'en-US', localService: true, default: false },
  ];
  globalThis.fakeVoices = voices;
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  const speech = Object.assign(new EventTarget(), {
    getVoices: () => globalThis.fakeVoices,
    speak: (utterance) => said.push(utterance),
    cancel: () => { cancelled++; said.at(-1)?.onerror?.(); },
  });
  Object.defineProperty(globalThis, 'speechSynthesis', { value: speech, configurable: true });
})()`;
const inReader = (contents, code) => contents.executeJavaScriptInIsolatedWorld(1020, [{ code }]);

async function checkComfort(window, url) {
  const contents = window.webContents;
  await window.loadURL(`${url}/article`);
  await inReader(contents, FAKE_SPEECH);
  const store = new readerStore.ReaderStore(profile);
  const speaking = [];
  const host = { store, speaking: (on) => speaking.push(on) };
  const toggle = () => reader.toggleReader(contents, undefined, host);
  const page = `${url}/article`;
  const read = (code) =>
    shadow(
      contents,
      `const main=this.querySelector('main'),bar=this.querySelector('.controls'),dialog=this.querySelector('dialog'),button=(name)=>[...this.querySelectorAll('button,input')].find(b=>[b.textContent,b.ariaLabel].includes(name));${code}`,
    );
  assert.equal(await toggle(), true);
  assert.deepEqual(
    await read(
      `return [...this.querySelectorAll('button,input')].filter(b=>!b.hidden).map(b=>b.ariaLabel||b.textContent)`,
    ),
    [
      'Smaller text',
      'Larger text',
      'Easy-to-read text',
      'Automatic',
      'Light',
      'Sepia',
      'Dark',
      'Read aloud',
      'Always open in reader view',
      'Return to page',
    ],
  );
  assert.equal(await read(`return this.activeElement.textContent`), 'Return to page');

  const plain = await read(
    `const s=getComputedStyle(main);return{width:main.clientWidth,line:parseFloat(s.lineHeight),letter:s.letterSpacing}`,
  );
  await click(contents, 'Easy-to-read text');
  await until(() => store.get(page).easy, 'the site remembers easy text');
  const easy = await read(
    `const s=getComputedStyle(main);return{width:main.clientWidth,line:parseFloat(s.lineHeight),letter:parseFloat(s.letterSpacing),word:parseFloat(s.wordSpacing),family:s.fontFamily,pressed:button('Easy-to-read text').ariaPressed}`,
  );
  assert.equal(plain.letter, 'normal');
  assert.ok(easy.width < plain.width && easy.line > plain.line && easy.letter > 0 && easy.word > 0);
  assert.match(easy.family, /^Verdana/);
  assert.equal(easy.pressed, 'true');

  await click(contents, 'Sepia');
  await until(() => store.get(page).color === 'sepia', 'the site remembers the color');
  assert.equal(await read(`return getComputedStyle(dialog).backgroundColor`), 'rgb(240, 226, 198)');
  await click(contents, 'Dark');
  await until(() => store.get(page).color === 'dark', 'the color changes again');
  assert.equal(await read(`return getComputedStyle(dialog).backgroundColor`), 'rgb(32, 33, 36)');
  await click(contents, 'Larger text');
  await click(contents, 'Always open in reader view');
  await until(() => store.get(page).always, 'the site remembers to open in the reader');
  const chosen = { size: 22, easy: true, color: 'dark', always: true };
  assert.deepEqual(store.get(page), chosen);

  // A page can send clicks and change events of its own, and neither may count.
  await read(
    `button('Easy-to-read text').click();button('Light').checked=true;button('Light').dispatchEvent(new Event('change'));return 0`,
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(store.get(page), chosen);
  assert.equal(
    await contents.executeJavaScript(
      `typeof YalqenReader + typeof said + document.querySelector('[data-yalqen-reader]').shadowRoot`,
    ),
    'undefinedundefinednull',
  );

  // A caller from an earlier page gets nothing, so one site's choices never land under another site.
  assert.equal(await inReader(contents, `__yalqenReader.nextReport('another')`), null);
  await click(contents, 'Read aloud');
  await until(() => speaking.at(-1) === true, 'the tab knows that it reads aloud');
  assert.deepEqual(await inReader(contents, `said.map(u=>[u.text,u.voice.name,u.lang])`), [
    ['Scientific journey', 'Local', 'en-US'],
  ]);
  const marked = () => read(`return this.querySelector('[aria-current]')?.textContent.slice(0,20)??null`);
  assert.equal(await marked(), 'Scientific journey');
  const end = () => inReader(contents, `said.at(-1).onend();0`);
  await end();
  await end();
  assert.equal(await marked(), 'The browser should p');
  assert.ok(await inReader(contents, `said.every(u=>u.text.length<=200)`));

  await inReader(contents, `said.at(-1).onboundary({charIndex:4});0`);
  await click(contents, 'Pause');
  await until(() => speaking.at(-1) === false, 'a pause lets the tab rest');
  const paused = await inReader(contents, `said.at(-1).text`);
  await click(contents, 'Continue reading');
  assert.equal(await inReader(contents, `said.at(-1).text`), paused.slice(4));

  // The page follows the voice until the person scrolls away, and then stays put.
  const seen = () =>
    read(
      `const r=this.querySelector('[aria-current]').getBoundingClientRect();return r.bottom>bar.getBoundingClientRect().bottom&&r.top<dialog.clientHeight`,
    );
  for (let i = 0; i < 16; i++) {
    await end();
    await until(seen, `piece ${i} is in view`);
  }
  assert.ok((await read(`return dialog.scrollTop`)) > 200);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await read(`dialog.scrollTop=0;return 0`);
  for (let i = 0; i < 3; i++) await end();
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(await read(`return dialog.scrollTop`), 0);

  await click(contents, 'Stop reading');
  assert.equal(await marked(), null);
  assert.equal(await read(`return this.activeElement.textContent`), 'Read aloud');
  await click(contents, 'Read aloud');
  await until(() => speaking.at(-1) === true, 'reading starts again');
  const before = await inReader(contents, `cancelled`);
  assert.equal(await toggle(), true);
  await until(() => speaking.at(-1) === false, 'closing the reader ends the speech');
  assert.equal(await inReader(contents, `cancelled`), before + 1);

  assert.equal(await toggle(), true);
  assert.equal(
    await read(`return getComputedStyle(main).fontSize+dialog.dataset.color+button('Dark').checked`),
    '22pxdarktrue',
  );
  assert.equal(await reader.toggleReader(contents, undefined, host, true), false);
  assert.equal(await contents.executeJavaScript("!!document.querySelector('[data-yalqen-reader]')"), true);
  await inReader(
    contents,
    `fakeVoices=fakeVoices.slice(0,1);speechSynthesis.dispatchEvent(new Event('voiceschanged'));0`,
  );
  assert.deepEqual(
    await read(
      `const b=button('Read aloud');return[b.disabled,this.getElementById(b.getAttribute('aria-describedby')).checkVisibility()]`,
    ),
    [true, true],
  );
  window.setContentSize(340, 700);
  await until(() => read(`return dialog.clientWidth<=340`), 'the narrow window');
  assert.deepEqual(
    await read(
      `return[...bar.querySelectorAll('button,input')].filter(b=>!b.hidden).filter(b=>{const r=b.getBoundingClientRect();return r.left<0||r.right>dialog.clientWidth}).map(b=>b.textContent)`,
    ),
    [],
  );
  assert.ok(await read(`return dialog.scrollWidth<=dialog.clientWidth`));
  store.saveNow();
  assert.deepEqual(new readerStore.ReaderStore(profile).get(page), chosen);
}
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});
app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://localhost:${server.address().port}`;
    const window = windowFor(session.fromPartition('reader'));
    const contents = window.webContents;
    await window.loadURL(`${url}/article`);
    contents.focus();
    await contents.executeJavaScript(
      "window.originalDraft=document.getElementById('draft');originalDraft.value='Unsaved native text';originalDraft.focus();window.onbeforeunload=e=>{e.preventDefault();e.returnValue=''};true",
    );
    const historyLength = contents.navigationHistory.length();
    assert.equal(await reader.toggleReader(contents), true);
    assert.equal(contents.getURL(), `${url}/article`);
    assert.equal(contents.navigationHistory.length(), historyLength);
    assert.equal(await contents.executeJavaScript('typeof window.__yalqenReader'), 'undefined');
    contents.debugger.attach('1.3');
    const result = await shadow(
      contents,
      `const main=this.querySelector('main');return{title:main.querySelector('h1').textContent,text:main.textContent,bad:main.querySelectorAll('script,form,input,textarea,iframe,object,embed,[onclick],a[href^="javascript:"]').length,href:main.querySelector('a[href]').href,font:getComputedStyle(main).fontSize,width:this.querySelector('dialog').getBoundingClientRect().width}`,
    );
    assert.equal(result.title, 'Scientific journey');
    assert.ok(result.text.includes(paragraph));
    assert.equal(result.bad, 0);
    assert.equal(result.text.includes('Form secret'), false);
    assert.equal(result.text.includes('Frame secret'), false);
    assert.equal(result.text.includes('Navigation clutter'), false);
    assert.equal(result.text.includes('Advertisement clutter'), false);
    assert.equal(result.href, `${url}/reference`);
    assert.equal(result.font, '20px');
    assert.ok(result.width >= 984);
    await click(contents, 'Larger text');
    assert.ok(
      ['20px', '22px'].includes(await shadow(contents, "return getComputedStyle(this.querySelector('main')).fontSize")),
    );
    await click(contents, 'Return to page');
    assert.equal(await contents.executeJavaScript("!!document.querySelector('[data-yalqen-reader]')"), false);
    assert.equal(
      await contents.executeJavaScript(
        'originalDraft===document.getElementById("draft") && originalDraft.value==="Unsaved native text" && document.activeElement===originalDraft',
      ),
      true,
    );
    assert.equal(await contents.executeJavaScript('typeof window.onbeforeunload'), 'function');
    assert.equal(await reader.toggleReader(contents), true);
    contents.focus();
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(await contents.executeJavaScript("!!document.querySelector('[data-yalqen-reader]')"), false);
    assert.equal(await reader.toggleReader(contents), true);
    assert.equal(await reader.toggleReader(contents), true);
    assert.equal(await contents.executeJavaScript("!!document.querySelector('[data-yalqen-reader]')"), false);
    await contents.executeJavaScript('window.onbeforeunload=null');
    await window.loadURL(`${url}/strict`);
    assert.equal(await reader.toggleReader(contents), true);
    assert.ok((await shadow(contents, "return this.querySelector('dialog').getBoundingClientRect().width")) >= 984);
    assert.equal(await reader.toggleReader(contents), true);
    await window.loadURL(`${url}/short`);
    assert.equal(await reader.toggleReader(contents), false);
    await window.loadURL(`${url}/article`);
    const execute = contents.executeJavaScriptInIsolatedWorld.bind(contents);
    let calls = 0;
    contents.executeJavaScriptInIsolatedWorld = async (...args) => {
      const result = await execute(...args);
      if (++calls === 1) await window.loadURL(`${url}/article`);
      return result;
    };
    assert.equal(await reader.toggleReader(contents), null);
    contents.executeJavaScriptInIsolatedWorld = execute;
    assert.equal(await contents.executeJavaScript("!!document.querySelector('[data-yalqen-reader]')"), false);
    await checkComfort(window, url);
    contents.debugger.detach();
    const privateWindow = windowFor(session.fromPartition('private-reader'));
    await privateWindow.loadURL(`${url}/article`);
    assert.equal(await reader.toggleReader(privateWindow.webContents), true);
    assert.equal(await reader.toggleReader(privateWindow.webContents), true);
    await privateWindow.loadURL('data:text/html,Internal');
    assert.equal(await reader.toggleReader(privateWindow.webContents), false);
    console.log(
      'PASS: genuine Chromium reader extracts/sanitizes article, preserves forms/history/focus, supports native font/exit/Escape controls and strict CSP, rejects same-URL navigation, works in private tabs without persistence, remembers easy text, size and color per site, and reads aloud with local voices only while the page follows',
    );
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  server.close();
  for (const window of windows) if (!window.isDestroyed()) window.destroy();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
