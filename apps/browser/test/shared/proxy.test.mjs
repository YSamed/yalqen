import assert from 'node:assert/strict';
import { test } from 'node:test';
import proxy from '../../dist/shared/proxy.js';

const { DEFAULT_PROXY, activeProxyServer, proxyHost, proxyPort, proxyServer, sanitizeProxy } = proxy;

test('host names and IP addresses are accepted and tidied', () => {
  assert.equal(proxyHost(' Proxy.Example.com '), 'proxy.example.com');
  assert.equal(proxyHost('proxy.example.com.'), 'proxy.example.com');
  assert.equal(proxyHost('127.0.0.1'), '127.0.0.1');
  assert.equal(proxyHost('localhost'), 'localhost');
  assert.equal(proxyHost('::1'), '[::1]');
  assert.equal(proxyHost('[2001:db8::1]'), '[2001:db8::1]');
  assert.equal(proxyHost('bücher.example'), 'xn--bcher-kva.example');
});

test('anything that is not a bare host is refused', () => {
  for (const value of [
    '',
    '   ',
    'proxy.example.com:1080',
    'socks5://proxy.example.com',
    'user@proxy.example.com',
    'proxy example.com',
    'proxy.example.com/path',
    'proxy..example.com',
    '-proxy.example.com',
    '999.1.1.1',
    '[::1',
    'a%20b',
    `${'a'.repeat(64)}.com`,
  ]) {
    assert.equal(proxyHost(value), null, value);
  }
});

test('ports are whole numbers from 1 to 65535', () => {
  assert.equal(proxyPort(1080), 1080);
  assert.equal(proxyPort(' 8080 '), 8080);
  assert.equal(proxyPort(65535), 65535);
  for (const value of [0, 65536, 1.5, -1, '80a', '', '123456', null, undefined, '0x50']) {
    assert.equal(proxyPort(value), null, String(value));
  }
});

test('the proxy rule names the scheme, host and port', () => {
  assert.equal(proxyServer({ scheme: 'socks5', host: '127.0.0.1', port: 1080 }), 'socks5://127.0.0.1:1080');
  assert.equal(proxyServer({ scheme: 'http', host: '[::1]', port: 3128 }), 'http://[::1]:3128');
  assert.equal(proxyServer({ scheme: 'https', host: 'proxy.example.com', port: null }), null);
  assert.equal(proxyServer({ scheme: 'https', host: '', port: 443 }), null);
  assert.equal(activeProxyServer({ enabled: false, scheme: 'http', host: 'a.com', port: 80 }), null);
  assert.equal(activeProxyServer({ enabled: true, scheme: 'http', host: 'a.com', port: 80 }), 'http://a.com:80');
});

test('saved proxy settings are checked, and the proxy is only on with a full address', () => {
  assert.deepEqual(sanitizeProxy(undefined), DEFAULT_PROXY);
  assert.deepEqual(sanitizeProxy([]), DEFAULT_PROXY);
  assert.deepEqual(sanitizeProxy({ enabled: true, scheme: 'socks5', host: 'Proxy.Test', port: '1080' }), {
    enabled: true,
    scheme: 'socks5',
    host: 'proxy.test',
    port: 1080,
  });
  assert.deepEqual(sanitizeProxy({ enabled: true, scheme: 'socks4', host: '', port: null }), DEFAULT_PROXY);
  const saved = { enabled: true, scheme: 'http', host: 'proxy.test', port: 3128 };
  assert.deepEqual(
    sanitizeProxy({ enabled: true, scheme: 'ftp', host: 'bad host', port: 'nope' }, saved),
    saved,
    'bad values keep the saved ones',
  );
  assert.deepEqual(sanitizeProxy({ ...saved, enabled: 'yes' }, saved), saved);
  assert.deepEqual(sanitizeProxy({ ...saved, host: '' }, saved), { ...saved, enabled: false, host: '' });
  assert.deepEqual(sanitizeProxy({ ...saved, port: null }, saved), { ...saved, enabled: false, port: null });
});
