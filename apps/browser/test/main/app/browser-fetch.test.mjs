import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const net = {};
require('electron');
require.cache[require.resolve('electron')].exports = { net };
const { answerProxyLogin, appFetch, onProxyLogin } = require('../../../dist/main/app/browser-fetch.js');
const settled = () => new Promise(setImmediate);

test('the password of the proxy never goes to a site that asks for one', async () => {
  onProxyLogin(async () => ({ username: 'user', password: 'pass' }));
  const answer = (isProxy) => new Promise((resolve) => answerProxyLogin({ isProxy }, (...given) => resolve(given)));
  assert.deepEqual(await answer(true), ['user', 'pass']);
  assert.deepEqual(await answer(false), []);
});

test('a site that does not answer the login request holds the others only for a while', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked = [];
  net.fetch = async (url) => ({ status: asked.push(url) > 2 ? 200 : 407 });
  net.request = () => Object.assign(new EventEmitter(), { end() {} });
  const both = Promise.all([appFetch('https://silent.test/'), appFetch('https://other.test/')]);
  await settled();
  t.mock.timers.tick(15_000);
  assert.deepEqual(
    (await both).map(({ status }) => status),
    [200, 200],
  );
});

test('a request that gives up does not wait for its second try', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  net.fetch = async () => {
    throw new Error('net::ERR_PROXY_CONNECTION_FAILED');
  };
  const controller = new AbortController();
  const request = appFetch('https://a.test/', { signal: controller.signal });
  await settled();
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
});
