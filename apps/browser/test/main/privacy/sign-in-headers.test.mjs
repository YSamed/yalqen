import assert from 'node:assert/strict';
import { test } from 'node:test';
import headers from '../../../dist/main/privacy/sign-in-headers.js';

const { signInRequestHeaders, signInTabHeaders } = headers;

const chromium = {
  'User-Agent': 'Mozilla/5.0 (Macintosh) Chrome/152.0.7977.130 Safari/537.36',
  'sec-ch-ua': '"Chromium";v="152"',
  'sec-ch-ua-mobile': '?0',
  'Sec-CH-UA-Platform': '"macOS"',
  Cookie: 'SID=1',
};

test('google sign-in requests drop chromium client hints and present firefox', () => {
  const rewritten = signInRequestHeaders('https://accounts.google.com/v3/signin/identifier', chromium, 'darwin');
  assert.deepEqual(Object.keys(rewritten).sort(), ['Cookie', 'User-Agent']);
  assert.match(rewritten['User-Agent'], /Firefox\//);
  assert.equal(rewritten.Cookie, 'SID=1');
});

test('other requests keep their headers', () => {
  assert.equal(signInRequestHeaders('https://mail.google.com/mail/', chromium, 'darwin'), null);
});

test('requests from a tab presenting firefox drop chromium client hints', () => {
  const firefoxTab = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0';
  assert.deepEqual(Object.keys(signInTabHeaders(firefoxTab, chromium)).sort(), ['Cookie', 'User-Agent']);
});

test('chromium tabs and requests without client hints stay unchanged', () => {
  assert.equal(signInTabHeaders(chromium['User-Agent'], chromium), null);
  assert.equal(signInTabHeaders('Gecko/20100101 Firefox/162.0', { Cookie: 'SID=1' }), null);
});
