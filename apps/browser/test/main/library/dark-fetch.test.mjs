import assert from 'node:assert/strict';
import { test } from 'node:test';
import darkFetch from '../../../dist/main/library/dark-fetch.js';

const { fetchDarkResource } = darkFetch;

function host(answers, addresses = {}) {
  const loaded = [];
  const cancelled = [];
  return {
    loaded,
    cancelled,
    load: async (url) => {
      loaded.push(url);
      const answer = answers[url];
      if (!answer) throw new Error('net::ERR_FAILED');
      if (answer.redirect) return answer;
      const body = answer.body ?? 'a{}';
      return {
        status: 200,
        type: answer.type ?? 'text/css',
        length: answer.length ?? 0,
        body: (async function* () {
          yield new TextEncoder().encode(body);
        })(),
        cancel: () => cancelled.push(url),
      };
    },
    resolve: async (_url, name) => (name in addresses ? addresses[name] : ['93.184.216.34']),
  };
}

const text = (result) => result && new TextDecoder().decode(result.body);
const css = 'https://cdn.example/a.css';

test('dark mode loads only css and images from web addresses', async () => {
  assert.equal(text(await fetchDarkResource(host({ [css]: { type: 'text/css; charset=utf-8' } }), css)), 'a{}');
  assert.ok(await fetchDarkResource(host({ [css]: { type: 'image/png' } }), css));
  for (const type of ['application/json', 'text/html', '']) {
    const refused = host({ [css]: { type } });
    assert.equal(await fetchDarkResource(refused, css), null, type);
    assert.deepEqual(refused.cancelled, [css]);
  }
  for (const url of ['file:///etc/passwd', 'yalqen://settings/', 'not a url', 42, null]) {
    const none = host({});
    assert.equal(await fetchDarkResource(none, url), null);
    assert.deepEqual(none.loaded, []);
  }
});

test('dark mode drops files over the size limit, whether or not the server says so', async () => {
  const limit = 8 * 1024 * 1024;
  assert.equal(await fetchDarkResource(host({ [css]: { length: limit + 1 } }), css), null);
  assert.equal(await fetchDarkResource(host({ [css]: { body: 'x'.repeat(limit + 1) } }), css), null);
});

test('dark mode follows redirects between public sites, but not without end', async () => {
  const final = 'https://cdn.example/a@1.css';
  const moved = host({ [css]: { redirect: final }, [final]: {} });
  assert.equal(text(await fetchDarkResource(moved, css)), 'a{}');
  assert.deepEqual(moved.loaded, [css, final]);
  const loop = host({ [css]: { redirect: css } });
  assert.equal(await fetchDarkResource(loop, css), null);
  assert.equal(loop.loaded.length, 6);
});

test('dark mode never asks a local address, directly or after a redirect', async () => {
  const local = [
    'http://localhost:8080/a.css',
    'http://localhost./a.css',
    'http://printer.local/a.css',
    'http://127.0.0.1/a.css',
    'http://2130706433/a.css',
    'http://0.0.0.0/a.css',
    'http://10.0.0.1/a.css',
    'http://100.64.0.1/a.css',
    'http://169.254.169.254/a.css',
    'http://172.31.0.1/a.css',
    'http://192.168.1.1/a.css',
    'http://[::1]/a.css',
    'http://[::ffff:192.168.1.1]/a.css',
    'http://[fd00::1]/a.css',
    'http://[fe80::1]/a.css',
  ];
  for (const target of local) {
    const direct = host({ [target]: {} });
    assert.equal(await fetchDarkResource(direct, target), null, target);
    assert.deepEqual(direct.loaded, [], target);
    const redirected = host({ [css]: { redirect: target }, [target]: {} });
    assert.equal(await fetchDarkResource(redirected, css), null, target);
    assert.deepEqual(redirected.loaded, [css], target);
  }
});

test('a public name that stands for a local address is refused, unless a proxy looks names up', async () => {
  const inside = host({ [css]: {} }, { 'cdn.example': ['93.184.216.34', '192.168.1.1'] });
  assert.equal(await fetchDarkResource(inside, css), null);
  assert.deepEqual(inside.loaded, []);
  assert.ok(await fetchDarkResource(host({ [css]: {} }, { 'cdn.example': null }), css));
  assert.ok(await fetchDarkResource(host({ [css]: {} }, { 'cdn.example': ['198.18.0.7'] }), css));
});
