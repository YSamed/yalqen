import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import passwords from '../../../dist/main/privacy/passwords.js';
import handlers from '../../../dist/main/privacy/password-handlers.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-login-runtime-'));
app.setPath('userData', profile);
const windows = [];
const allowed = new Set();
const deadline = setTimeout(() => app.exit(1), 35_000);
const server = http.createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html');
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-src 'self'; style-src 'none'; script-src 'unsafe-inline'",
  );
  if (request.url === '/iframe') response.end('<iframe src="/login"></iframe>');
  else if (request.url === '/signup')
    response.end(
      '<form><input autocomplete="username"><input type="password" autocomplete="new-password"><input type="password" autocomplete="new-password"></form>',
    );
  else
    response.end(`<form><input id="username" autocomplete="username" ${request.url === '/readonly' ? 'value="ada" readonly' : ''}><input id="password" type="password" autocomplete="current-password"><label for="username">Name</label></form><p>Text</p><input id="search">
    <script>window.inputEvents=[];document.addEventListener('input', e=>inputEvents.push(e.target.id));</script>`);
});

async function eventually(contents, predicate) {
  const start = Date.now();
  while (!(await contents.executeJavaScript(predicate))) {
    if (Date.now() - start > 5000) throw new Error(`Timed out: ${predicate}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}
async function clickPicker(contents, selector = '[data-yalqen-login-picker]') {
  const rect = await contents.executeJavaScript(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  contents.focus();
  contents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...rect });
  contents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...rect });
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const store = new passwords.PasswordStore(null, {
      available: () => true,
      encrypt: (value) => value,
      decrypt: (value) => value,
    });
    store.save(origin, { username: 'ada', password: 'secret-a' }, 1);
    store.save(origin, { username: 'grace', password: 'secret-g' }, 2);
    let selected = store.choices(origin).find((choice) => choice.username === 'ada').id;
    let gate;
    let prompts = 0;
    let anchor;
    let filter;
    handlers.installPasswordHandlers({
      storeFor: () => store,
      savesPasswords: (contents) => allowed.has(contents),
      isSettingsFrame: () => false,
      parentOf: (contents) => windows.find((window) => window.webContents === contents),
      onChange: () => {},
      chooseAccount: async (_parent, _choices, rect, _contents, text) => {
        anchor = rect;
        filter = text;
        prompts++;
        if (gate) await gate.promise;
        return selected;
      },
    });
    const open = async (url, privatePage = false) => {
      const window = new BrowserWindow({
        show: false,
        webPreferences: {
          preload: path.resolve('dist/preload/page-preload.js'),
          sandbox: true,
          contextIsolation: true,
        },
      });
      windows.push(window);
      if (!privatePage) allowed.add(window.webContents);
      await window.loadURL(url);
      await new Promise((resolve) => setTimeout(resolve, 250));
      return window.webContents;
    };
    const page = await open(`${origin}/login`);
    await eventually(page, "!!document.querySelector('[data-yalqen-login-picker]')");
    assert.deepEqual(await page.executeJavaScript('[username.value,password.value]'), ['', '']);
    assert.equal(await page.executeJavaScript("document.documentElement.outerHTML.includes('secret-a')"), false);
    assert.equal(await page.executeJavaScript("document.querySelector('[data-yalqen-login-picker]').shadowRoot"), null);
    await page.executeJavaScript("document.querySelector('[data-yalqen-login-picker]').click()");
    assert.equal(prompts, 0);
    await clickPicker(page);
    await eventually(page, "password.value === 'secret-a'");
    assert.equal(await page.executeJavaScript('username.value'), 'ada');
    const boxOf = (contents, selector) =>
      contents.executeJavaScript(
        `(({ x, y, width, height }) => ({ x, y, width, height }))(document.querySelector('${selector}').getBoundingClientRect())`,
      );
    const field = await boxOf(page, '#password');
    assert.deepEqual(anchor, { ...field, focus: true });
    const button = await boxOf(page, '[data-yalqen-login-picker]');
    assert.equal(button.x + button.width, field.x + field.width - 4, 'the button sits inside the end of the field');
    assert.deepEqual(await page.executeJavaScript('inputEvents'), ['username', 'password']);
    selected = store.choices(origin).find((choice) => choice.username === 'grace').id;
    await clickPicker(page);
    await eventually(page, "password.value === 'secret-g'");
    assert.equal(await page.executeJavaScript('username.value'), 'grace');

    let release;
    gate = {
      promise: new Promise((resolve) => {
        release = resolve;
      }),
    };
    await clickPicker(page);
    while (prompts < 3) await new Promise((resolve) => setTimeout(resolve, 30));
    await page.executeJavaScript("password.value = 'typed-during-choice'");
    release();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await page.executeJavaScript('password.value'), 'typed-during-choice');

    gate = {
      promise: new Promise((resolve) => {
        release = resolve;
      }),
    };
    await clickPicker(page);
    while (prompts < 4) await new Promise((resolve) => setTimeout(resolve, 30));
    await page.loadURL(`http://localhost:${server.address().port}/login`);
    release();
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(await page.executeJavaScript('password.value'), '');
    gate = null;

    const fieldClick = await open(`${origin}/login`);
    await eventually(fieldClick, "!!document.querySelector('[data-yalqen-login-picker]')");
    await fieldClick.executeJavaScript(`
      window.submits = 0;
      window.pageKeys = 0;
      document.forms[0].addEventListener('submit', (event) => { submits++; event.preventDefault(); });
      document.addEventListener('keydown', () => pageKeys++);
      username.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      username.click();
    `);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(prompts, 4);
    gate = {
      promise: new Promise((resolve) => {
        release = resolve;
      }),
    };
    await clickPicker(fieldClick, '#username');
    while (prompts < 5) await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(filter, '');
    assert.deepEqual(
      anchor,
      await fieldClick.executeJavaScript(
        '(({ x, y, width, height }) => ({ x, y, width, height, focus: false }))(username.getBoundingClientRect())',
      ),
    );
    const press = (contents, keyCode) => {
      for (const type of ['keyDown', 'char', 'keyUp']) contents.sendInputEvent({ type, keyCode });
    };
    press(fieldClick, 'Down');
    press(fieldClick, 'Enter');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(await fieldClick.executeJavaScript('[submits, pageKeys]'), [0, 0]);
    release();
    await eventually(fieldClick, "password.value === 'secret-g' && username.value === 'grace'");

    const plainEnter = await open(`${origin}/login`);
    await eventually(plainEnter, "!!document.querySelector('[data-yalqen-login-picker]')");
    await plainEnter.executeJavaScript(`
      window.enters = 0;
      document.addEventListener('keydown', (event) => event.key === 'Enter' && enters++);
    `);
    gate = {
      promise: new Promise((resolve) => {
        release = resolve;
      }),
    };
    await clickPicker(plainEnter, '#username');
    while (prompts < 6) await new Promise((resolve) => setTimeout(resolve, 30));
    press(plainEnter, 'Enter');
    await eventually(plainEnter, 'enters === 1');
    release();
    gate = null;

    const privatePage = await open(`${origin}/login`, true);
    assert.equal(await privatePage.executeJavaScript("!!document.querySelector('[data-yalqen-login-picker]')"), false);
    const signup = await open(`${origin}/signup`);
    assert.equal(await signup.executeJavaScript("!!document.querySelector('[data-yalqen-login-picker]')"), false);
    await eventually(signup, "!!document.querySelector('[data-yalqen-password-generator]')");
    await signup.executeJavaScript("document.querySelector('[data-yalqen-password-generator]').click()");
    assert.deepEqual(
      await signup.executeJavaScript(
        "Array.from(document.querySelectorAll('input[type=password]')).map(input => input.value)",
      ),
      ['', ''],
    );
    await clickPicker(signup, '[data-yalqen-password-generator]');
    await eventually(signup, "document.querySelector('input[type=password]').value.length === 20");
    const generated = await signup.executeJavaScript(
      "Array.from(document.querySelectorAll('input[type=password]')).map(input => input.value)",
    );
    assert.equal(generated[0], generated[1]);
    for (const pattern of [/[a-z]/, /[A-Z]/, /[0-9]/, /[!@#$%*_=+?-]/]) assert.match(generated[0], pattern);
    const privateSignup = await open(`${origin}/signup`, true);
    assert.equal(
      await privateSignup.executeJavaScript("!!document.querySelector('[data-yalqen-password-generator]')"),
      false,
    );
    const framed = await open(`${origin}/iframe`);
    assert.equal(
      await framed.executeJavaScript(
        "!!document.querySelector('iframe').contentDocument.querySelector('[data-yalqen-login-picker]')",
      ),
      false,
    );
    store.remove(store.choices(origin).find((choice) => choice.username === 'ada').id);
    const single = await open(`${origin}/login`);
    const pause = () => new Promise((resolve) => setTimeout(resolve, 250));
    const values = (contents) => contents.executeJavaScript('[username.value,password.value]');
    await eventually(single, "!!document.querySelector('[data-yalqen-login-picker]')");
    await single.executeJavaScript(`
      for (const input of [username, password]) {
        input.focus();
        input.click();
        input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      }
      document.activeElement.blur();
    `);
    await pause();
    assert.deepEqual(await values(single), ['', '']);
    await clickPicker(single, 'body > p');
    await pause();
    assert.deepEqual(await values(single), ['', '']);
    await clickPicker(single, '#password');
    await eventually(single, "password.value === 'secret-g'");
    assert.deepEqual(await values(single), ['grace', 'secret-g']);

    // A site that draws the field on a wrapper, first with free space at its end and then with a button of its own.
    const wrapped = await open(`${origin}/login`);
    await eventually(wrapped, "!!document.querySelector('[data-yalqen-login-picker]')");
    await wrapped.executeJavaScript(`{
      const box = document.createElement('div');
      box.id = 'box';
      box.style.cssText = 'display: flex; width: 300px; height: 32px; border: 1px solid gray';
      password.style.cssText = 'all: unset; width: 200px';
      password.before(box);
      box.append(password);
      dispatchEvent(new Event('resize'));
    }`);
    const box = await boxOf(wrapped, '#box');
    const end = async () => (await boxOf(wrapped, '[data-yalqen-login-picker]')).x;
    assert.equal(await end(), box.x + box.width - 32);
    await wrapped.executeJavaScript(`{
      const toggle = document.createElement('button');
      toggle.style.cssText = 'margin-left: auto; width: 32px';
      box.append(toggle);
      dispatchEvent(new Event('resize'));
    }`);
    assert.equal(await end(), box.x + box.width + 6, 'the button leaves the site its own button');

    const labelled = await open(`${origin}/login`);
    await clickPicker(labelled, 'label');
    await eventually(labelled, "username.value === 'grace' && password.value === 'secret-g'");

    const keyboard = await open(`${origin}/login`);
    await keyboard.executeJavaScript("username.focus(); username.value = 'someone-else'");
    const tab = () => {
      keyboard.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
      keyboard.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    };
    keyboard.focus();
    tab();
    await eventually(keyboard, 'document.activeElement === password');
    await pause();
    assert.deepEqual(await values(keyboard), ['someone-else', '']);
    await keyboard.executeJavaScript("username.focus(); username.value = 'grace'");
    tab();
    await eventually(keyboard, "password.value === 'secret-g'");

    const hijacked = await open(`${origin}/login`);
    await hijacked.executeJavaScript(`
      window.redirects = 0;
      addEventListener('keydown', (event) => { redirects++; event.preventDefault(); password.focus(); }, true);
      search.focus();
    `);
    hijacked.focus();
    hijacked.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
    hijacked.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    await eventually(hijacked, 'redirects === 1 && document.activeElement === password');
    await pause();
    assert.deepEqual(await values(hijacked), ['', '']);

    const readonly = await open(`${origin}/readonly`);
    await clickPicker(readonly, '#password');
    await pause();
    assert.equal(await readonly.executeJavaScript('password.value'), '');
    console.log(
      'PASS: real password choice, account switching, input events, navigation and private/frame/form safeguards',
    );
  })
  .then(() => app.quit())
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

registerBeforeQuit(() => {
  clearTimeout(deadline);
  for (const window of windows) window.destroy();
  server.close();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
