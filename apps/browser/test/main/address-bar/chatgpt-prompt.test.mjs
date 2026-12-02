import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import vm from 'node:vm';
import chatgpt from '../../../dist/main/address-bar/chatgpt-prompt.js';

const { chatgptPrompt, sendChatgptPrompt, sendPromptScript } = chatgpt;

test('only text the user typed as a ChatGPT search is sent', () => {
  assert.equal(chatgptPrompt(' hava durumu ', 'https://chatgpt.com/?q=hava%20durumu'), 'hava durumu');
  assert.equal(chatgptPrompt('hava', 'https://www.google.com/search?q=hava'), null);
  assert.equal(chatgptPrompt('https://chatgpt.com/?q=hava', 'https://chatgpt.com/?q=hava'), null);
  assert.equal(chatgptPrompt(' ', 'https://chatgpt.com/?q='), null);
});

test('the prompt is used once, for the next page, and only on ChatGPT', () => {
  const contents = new EventEmitter();
  const scripts = [];
  contents.executeJavaScriptInIsolatedWorld = async (_world, [{ code }]) => scripts.push(code);
  sendChatgptPrompt(contents, 'first');
  sendChatgptPrompt(contents, 'second');
  contents.emit('did-navigate', {}, 'https://chatgpt.com/?q=second');
  contents.emit('did-navigate', {}, 'https://chatgpt.com/?q=second');
  assert.deepEqual(scripts, [sendPromptScript('second')]);

  sendChatgptPrompt(contents, 'third');
  contents.emit('did-navigate', {}, 'https://example.com/');
  contents.emit('did-navigate', {}, 'https://chatgpt.com/');
  assert.equal(scripts.length, 1);
});

test('a page reload during the wait starts the script again', async () => {
  for (const [url, runs] of [
    ['https://chatgpt.com/?q=hi', 2],
    ['https://example.com/', 1],
  ]) {
    const contents = new EventEmitter();
    let calls = 0;
    contents.isDestroyed = () => false;
    contents.getURL = () => url;
    contents.executeJavaScriptInIsolatedWorld = async () => {
      calls++;
      throw new Error('WebFrame was removed before script could run');
    };
    sendChatgptPrompt(contents, 'hi');
    contents.emit('did-navigate', {}, 'https://chatgpt.com/?q=hi');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls, runs);
  }
});

async function run(prompt, textAt, hasButton = true) {
  let now = 0;
  let clicks = 0;
  let keys = 0;
  let tick = null;
  const button = { disabled: false, ariaDisabled: null, click: () => clicks++ };
  const result = vm.runInNewContext(sendPromptScript(prompt), {
    location: { pathname: '/' },
    Date: { now: () => now },
    setInterval: (callback) => (tick = callback),
    clearInterval: () => (tick = null),
    KeyboardEvent: class {},
    document: {
      querySelector: (selector) => {
        if (selector.startsWith('#prompt-textarea')) return { innerText: textAt(now), dispatchEvent: () => keys++ };
        return hasButton ? button : null;
      },
    },
  });
  while (tick) {
    now += 100;
    tick();
  }
  return { sent: await result, clicks, keys };
}

test('a filled composer is sent once', async () => {
  const prompt = 'say "hi"\\n  `${now}`';
  assert.deepEqual(await run(prompt, (now) => (now < 1000 ? '' : prompt)), { sent: true, clicks: 1, keys: 0 });
  assert.deepEqual(await run(prompt, () => prompt, false), { sent: true, clicks: 0, keys: 1 });
});

test('a prompt that was already sent, changed or never filled is left alone', async () => {
  const nothing = { sent: false, clicks: 0, keys: 0 };
  assert.deepEqual(await run('hi', (now) => (now < 400 ? 'hi' : '')), nothing);
  assert.deepEqual(await run('hi', (now) => (now < 400 ? 'hi' : 'hi there')), nothing);
  assert.deepEqual(await run('hi', () => 'my draft'), nothing);
});
