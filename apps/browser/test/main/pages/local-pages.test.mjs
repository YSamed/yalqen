import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import {
  clearLocalPages,
  localPageGate,
  localPageRedirect,
  localPageVerdict,
} from '../../../dist/main/pages/local-page-gate.js';
import { initializeLocalPages, openLocalPage } from '../../../dist/main/pages/local-page-store.js';
import { serveLocalRequest } from '../../../dist/main/pages/local-pages.js';
import { tempFolder } from '../../helpers/temp-folder.mjs';

const root = tempFolder('local-pages');
const write = (name, content) => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};
const page = write('page/index.html', '<!doctype html><link rel="stylesheet" href="style.css"><p>local</p>');
const svg = write('page/icon.svg', '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>');
const bare = write('page/unknown', '<!doctype html><p>sniffed</p>');
const xhtml = write(
  'page/strict.xhtml',
  '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head></head><body><p>strict</p></body></html>',
);
write('page/style.css', 'body { color: red }');
write('page/script.js', 'window.scriptRan = true');
write('page/module.mjs', 'export default 1');
write('page/font.woff2', 'font');
write('page/image.png', fs.readFileSync('resources/icon-512.png'));
write('page/child.html', '<p>child</p>');
write('page/data.json', '{"ok":true}');
write('page/README', 'plain readme');
write('secret.txt', 'secret');
const pdf = write('page/document.pdf', '%PDF-1.4\n');
const text = write('page/notes.txt', 'notes');
const imageSize = fs.statSync(path.join(root, 'page/image.png')).size;

const docHeaders = new Headers({ 'sec-fetch-dest': 'document' });
const navigate = new Headers({ accept: 'text/html,application/xhtml+xml' });
// A document is served from <token>.doc, its resources from <token>.res.
const tokenOf = (address) => new URL(address).host.slice(0, -'.doc'.length);
const resUrl = (token, name) => `yalqen-local://${token}.res/${name}`;

test('only local documents move to the isolated viewer, other files keep file:', () => {
  const redirect = localPageRedirect({ url: pathToFileURL(page).href, resourceType: 'mainFrame' });
  assert.match(redirect.redirectURL, /^yalqen-local:\/\/[0-9a-f-]{36}\.doc\/index\.html$/);
  assert.equal(
    localPageRedirect({ url: pathToFileURL(svg).href, resourceType: 'mainFrame' }).redirectURL.includes(
      '.doc/icon.svg',
    ),
    true,
  );
  assert.equal(
    localPageRedirect({ url: pathToFileURL(bare).href, resourceType: 'mainFrame' }).redirectURL.includes(
      '.doc/unknown',
    ),
    true,
  );
  for (const file of [
    pdf,
    text,
    path.join(root, 'page/data.json'),
    path.join(root, 'page/README'),
    path.join(root, 'page/style.css'),
  ]) {
    assert.equal(localPageRedirect({ url: pathToFileURL(file).href, resourceType: 'mainFrame' }), null, file);
  }
  assert.equal(localPageRedirect({ url: pathToFileURL(`${root}/page/`).href, resourceType: 'mainFrame' }), null);
  assert.equal(localPageRedirect({ url: pathToFileURL(page).href, resourceType: 'subFrame' }), null);
});

test('every html, xhtml and svg spelling moves to the isolated viewer with its own type', async () => {
  const root = '<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body><p>x</p></body></html>';
  for (const [name, body, type] of [
    ['kinds/a.shtml', '<!-- note --><p>x</p>', 'text/html'],
    ['kinds/a.SHTM', '<!-- note --><p>x</p>', 'text/html'],
    ['kinds/a.ehtml', '<!-- note --><p>x</p>', 'text/html'],
    ['kinds/a.xht', root, 'application/xhtml+xml'],
    ['kinds/a.xhtm', root, 'application/xhtml+xml'],
    ['kinds/a.xml', `<?xml version="1.0"?><!-- note -->${root}`, 'application/xhtml+xml'],
    ['kinds/b.xml', '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml'],
  ]) {
    const url = pathToFileURL(write(name, body)).href;
    const redirect = localPageRedirect({ url, resourceType: 'mainFrame' });
    assert.match(redirect?.redirectURL ?? '', /^yalqen-local:\/\/[0-9a-f-]{36}\.doc\//, name);
    const response = await serveLocalRequest(redirect.redirectURL, docHeaders);
    assert.equal(response.status, 200, name);
    assert.equal(response.headers.get('content-type').split(';')[0], type, name);
  }
  const feed = write(
    'kinds/feed.xml',
    '<?xml version="1.0"?><feed><div xmlns="http://www.w3.org/1999/xhtml">x</div></feed>',
  );
  assert.equal(localPageRedirect({ url: pathToFileURL(feed).href, resourceType: 'mainFrame' }), null);
});

test('each document gets its own origin and reuses it for the same file', () => {
  const first = openLocalPage(page);
  const again = openLocalPage(page);
  const other = openLocalPage(bare);
  assert.equal(first, again);
  assert.notEqual(new URL(first).host, new URL(other).host);
});

test('a document loads with a resource base and a policy that refuses file:', async () => {
  const address = openLocalPage(page);
  const token = tokenOf(address);
  const response = await serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.ok(body.includes(`<base href="yalqen-local://${token}.res/index.html">`));
  assert.ok(body.includes('history.pushState'));
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /img-src data: blob: yalqen-local: http: https:/);
  assert.match(csp, /script-src 'unsafe-inline' 'unsafe-eval'/);
  assert.match(csp, /frame-src http: https:/);
  assert.doesNotMatch(csp, /(^|[ ;])file:/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
});

test('a non-document path at the document origin is refused', async () => {
  const address = openLocalPage(page);
  const token = tokenOf(address);
  const image = await serveLocalRequest(`yalqen-local://${token}.doc/image.png`, new Headers());
  assert.equal(image.status, 404);
});

test('own resources load with their content types; only scripts allow the document origin', async () => {
  const address = openLocalPage(page);
  const token = tokenOf(address);
  for (const [name, type, cors] of [
    ['image.png', 'image/png', null],
    ['style.css', 'text/css; charset=utf-8', null],
    ['script.js', 'text/javascript; charset=utf-8', `yalqen-local://${token}.doc`],
  ]) {
    const response = await serveLocalRequest(resUrl(token, name), new Headers());
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), new RegExp(type.split(';')[0]));
    assert.equal(response.headers.get('access-control-allow-origin'), cors);
  }
});

test('CORS-mode requests are refused except own module scripts and fonts', async () => {
  const address = openLocalPage(page);
  const token = tokenOf(address);
  const own = `yalqen-local://${token}.doc`;
  const request = (url, origin) => serveLocalRequest(url, new Headers({ origin }));
  assert.equal((await request(resUrl(token, 'image.png'), own)).status, 404);
  assert.equal((await request(resUrl(token, 'style.css'), own)).status, 404);
  assert.equal((await request(resUrl(token, 'module.mjs'), own)).status, 200);
  assert.equal((await request(resUrl(token, 'font.woff2'), own)).status, 200);
  assert.equal((await request(resUrl(token, 'module.mjs'), 'https://example.com')).status, 404);
  assert.equal((await request(resUrl(token, 'module.mjs'), 'null')).status, 404);
  assert.equal((await request(address, own)).status, 404);
  assert.equal((await request(address, 'https://example.com')).status, 404);
});

test('a document reached through a resource or another document origin moves to its own origin', async () => {
  const address = openLocalPage(page);
  const token = tokenOf(address);
  const viaResource = await serveLocalRequest(resUrl(token, 'child.html'), navigate);
  assert.equal(viaResource.status, 302);
  const childHost = new URL(viaResource.headers.get('location')).host;
  assert.match(childHost, /^[0-9a-f-]{36}\.doc$/);
  assert.notEqual(childHost, `${token}.doc`);
  const viaDocument = await serveLocalRequest(`yalqen-local://${token}.doc/child.html`, docHeaders);
  assert.equal(viaDocument.status, 302);
  assert.equal(new URL(viaDocument.headers.get('location')).host, childHost);
});

test('traversal and unknown tokens are refused', async () => {
  const address = openLocalPage(page);
  const token = tokenOf(address);
  for (const url of [
    resUrl(token, '%2e%2e%2f%2e%2e%2fsecret.txt'),
    resUrl(token, '..%2f..%2fsecret.txt'),
    'yalqen-local://not-a-token.res/image.png',
    'yalqen-local://not-a-token.doc/index.html',
    'yalqen-local://localdoc/not-a-token/index.html',
    'yalqen-local://localres/not-a-token/image.png',
  ]) {
    const response = await serveLocalRequest(url, docHeaders);
    assert.equal(response.status, 404, url);
  }
});

test('a document with no extension is recognised by content and gets the base', async () => {
  const address = openLocalPage(bare);
  const response = await serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.ok(body.includes('sniffed'));
  assert.ok(body.includes(`<base href="yalqen-local://${tokenOf(address)}.res/unknown">`));
});

test('an xhtml document gets a self-closing base element', async () => {
  const address = openLocalPage(xhtml);
  const response = await serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/xhtml\+xml/);
  const body = await response.text();
  assert.ok(body.includes(`<base href="yalqen-local://${tokenOf(address)}.res/strict.xhtml"/>`));
  assert.ok(!body.includes('history.pushState'));
});

test('an svg document gets an xml:base for its resources', async () => {
  const address = openLocalPage(svg);
  const response = await serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.ok(body.startsWith(`<svg xml:base="yalqen-local://${tokenOf(address)}.res/icon.svg"`));
});

test('a document with no matching file is refused', async () => {
  const address = openLocalPage(path.join(root, 'missing.html'));
  const response = await serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 404);
});

test('an svg image stays a resource, an svg navigation moves to the document origin', async () => {
  const address = openLocalPage(page);
  const token = tokenOf(address);
  const image = await serveLocalRequest(resUrl(token, 'icon.svg'), new Headers());
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  const navigation = await serveLocalRequest(resUrl(token, 'icon.svg'), navigate);
  assert.equal(navigation.status, 302);
  assert.match(navigation.headers.get('location'), /^yalqen-local:\/\/[0-9a-f-]{36}\.doc\/icon\.svg$/);
});

test('a page charset declaration is not overridden and bytes are preserved', async () => {
  const declared = write(
    'page/legacy.html',
    Buffer.concat([Buffer.from('<meta charset="windows-1254"><p>'), Buffer.from([0xfe, 0xfd]), Buffer.from('</p>')]),
  );
  const address = openLocalPage(declared);
  const response = await serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/html');
  const body = Buffer.from(await response.arrayBuffer());
  assert.notEqual(body.indexOf(Buffer.from([0xfe, 0xfd])), -1);
  const utf8Address = openLocalPage(page);
  const utf8 = await serveLocalRequest(utf8Address, docHeaders);
  assert.match(utf8.headers.get('content-type'), /charset=utf-8/);
});

test('a suffix range returns the final bytes', async () => {
  const address = openLocalPage(page);
  const token = tokenOf(address);
  const response = await serveLocalRequest(resUrl(token, 'image.png'), new Headers({ range: 'bytes=-4' }));
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), `bytes ${imageSize - 4}-${imageSize - 1}/${imageSize}`);
  assert.equal(Buffer.from(await response.arrayBuffer()).length, 4);
});

test('open documents are remembered across restarts, private to the user', () => {
  clearLocalPages();
  const directory = tempFolder('local-pages-store');
  initializeLocalPages(directory);
  const address = openLocalPage(page);
  const file = path.join(directory, 'local-pages.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.version, 2);
  assert.ok(saved.entries.some((entry) => entry.token === tokenOf(address) && entry.file === page));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('a private or developer document is not written to the store', () => {
  clearLocalPages();
  const directory = tempFolder('local-pages-private');
  const secret = write('private/secret.html', '<!doctype html><p>secret</p>');
  initializeLocalPages(directory);
  openLocalPage(secret, false);
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'local-pages.json'), 'utf8'));
  assert.ok(saved.entries.every((entry) => entry.file !== secret));
});

test('clearing browsing data forgets opened documents', async () => {
  clearLocalPages();
  const directory = tempFolder('local-pages-clear');
  initializeLocalPages(directory);
  openLocalPage(page);
  assert.equal(fs.existsSync(path.join(directory, 'local-pages.json')), true);
  clearLocalPages();
  assert.equal(fs.existsSync(path.join(directory, 'local-pages.json')), false);
  const address = openLocalPage(page);
  const response = await serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 200);
});

test('the request gate lets a document redirect win over the threat verdict', () => {
  const redirect = localPageGate({ url: pathToFileURL(page).href, resourceType: 'mainFrame' }, false, true);
  assert.match(redirect.redirectURL, /\.doc\/index\.html$/);
  assert.deepEqual(localPageGate({ url: pathToFileURL(pdf).href, resourceType: 'mainFrame' }, false, true), {
    cancel: true,
  });
  assert.deepEqual(localPageGate({ url: pathToFileURL(pdf).href, resourceType: 'mainFrame' }, true, false), {
    cancel: false,
  });
});

test('only the own document origin loads subresources from its resource origin', () => {
  const address = openLocalPage(page);
  const token = tokenOf(address);
  const own = { origin: `yalqen-local://${token}.doc` };
  const verdict = (url, resourceType, frame) => localPageVerdict({ url, resourceType, frame });
  assert.equal(verdict(resUrl(token, 'image.png'), 'image', own), null);
  assert.equal(verdict(resUrl(token, 'script.js'), 'script', own), null);
  assert.equal(verdict(address, 'mainFrame', null), null);
  assert.equal(verdict(resUrl(token, 'child.html'), 'subFrame', { origin: 'https://example.com' }), null);
  assert.deepEqual(verdict(resUrl(token, 'image.png'), 'xhr', { origin: 'https://example.com' }), { cancel: true });
  assert.deepEqual(verdict(resUrl(token, 'image.png'), 'image', { origin: 'https://example.com' }), { cancel: true });
  assert.deepEqual(verdict(resUrl(token, 'image.png'), 'xhr', own), { cancel: true });
  assert.deepEqual(verdict(resUrl(token, 'image.png'), 'image', null), { cancel: true });
  assert.deepEqual(verdict(address, 'xhr', { origin: 'https://example.com' }), { cancel: true });
  assert.equal(verdict('https://example.com/', 'xhr', own), null);
});

test('before the document commits, only the tab that navigated to it loads its subresources', () => {
  const address = openLocalPage(page);
  const token = tokenOf(address);
  const other = tokenOf(openLocalPage(path.join(path.dirname(page), 'other.html')));
  const verdict = (url, resourceType, webContentsId) =>
    localPageVerdict({ url, resourceType, frame: null, webContentsId });
  assert.deepEqual(verdict(resUrl(token, 'style.css'), 'stylesheet', 41), { cancel: true });
  assert.equal(verdict(address, 'mainFrame', 41), null);
  const pending = { origin: 'null', url: '' };
  assert.equal(
    localPageVerdict({
      url: resUrl(token, 'script.js'),
      resourceType: 'script',
      frame: pending,
      webContentsId: 41,
    }),
    null,
  );
  assert.deepEqual(
    localPageVerdict({
      url: resUrl(token, 'script.js'),
      resourceType: 'script',
      frame: { origin: 'null', url: 'https://example.com/sandboxed' },
      webContentsId: 41,
    }),
    { cancel: true },
  );
  assert.equal(verdict(resUrl(token, 'style.css'), 'stylesheet', 41), null);
  assert.equal(verdict(resUrl(token, 'image.png'), 'image', 41), null);
  assert.deepEqual(verdict(resUrl(token, 'image.png'), 'xhr', 41), { cancel: true });
  assert.deepEqual(verdict(resUrl(token, 'style.css'), 'stylesheet', 42), { cancel: true });
  assert.deepEqual(verdict(resUrl(other, 'style.css'), 'stylesheet', 41), { cancel: true });
  assert.equal(verdict('https://example.com/', 'mainFrame', 41), null);
  assert.deepEqual(verdict(resUrl(token, 'style.css'), 'stylesheet', 41), { cancel: true });
});
