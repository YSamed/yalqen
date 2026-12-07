import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import * as localPages from '../../../dist/main/pages/local-pages.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-local-pages-'));
const write = (name, content) => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};
const page = write('page/index.html', '<!doctype html><link rel="stylesheet" href="style.css"><p>local</p>');
const svg = write('page/icon.svg', '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>');
const bare = write('page/unknown', '<!doctype html><p>sniffed</p>');
write('page/style.css', 'body { color: red }');
write('page/script.js', 'window.scriptRan = true');
write('page/image.png', fs.readFileSync('resources/icon-512.png'));
write('page/child.html', '<p>child</p>');
write('secret.txt', 'secret');
const pdf = write('page/document.pdf', '%PDF-1.4\n');
const text = write('page/notes.txt', 'notes');

const docHeaders = new Headers({ 'sec-fetch-dest': 'document' });
const tokenOf = (address) => new URL(address).pathname.split('/')[1];
const resUrl = (token, name) => `yalqen-local://localres/${token}/${name}`;

test('top-level local documents move to the isolated viewer, native files stay on file:', () => {
  const redirect = localPages.localPageRedirect({ url: pathToFileURL(page).href, resourceType: 'mainFrame' });
  assert.match(redirect.redirectURL, /^yalqen-local:\/\/localdoc\//);
  assert.equal(localPages.localPageRedirect({ url: pathToFileURL(page).href, resourceType: 'subFrame' }), null);
  assert.equal(localPages.localPageRedirect({ url: pathToFileURL(pdf).href, resourceType: 'mainFrame' }), null);
  assert.equal(localPages.localPageRedirect({ url: pathToFileURL(text).href, resourceType: 'mainFrame' }), null);
});

test('a local document loads with a resource base and a policy that refuses file:', async () => {
  const address = localPages.openLocalPage(page);
  const response = await localPages.serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 200);
  const body = await response.text();
  const token = tokenOf(address);
  assert.ok(body.includes(`<base href="yalqen-local://localres/${token}/">`));
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /img-src data: yalqen-local: https:/);
  assert.match(csp, /script-src 'unsafe-inline' yalqen-local: https:/);
  assert.doesNotMatch(csp, /(^|[ ;])file:/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
});

test('a non-document path at the document origin is refused', async () => {
  const address = localPages.openLocalPage(page);
  const image = await localPages.serveLocalRequest(address.replace(/index\.html$/, 'image.png'), new Headers());
  assert.equal(image.status, 404);
});

test('own resources load from the resource origin with their content types', async () => {
  const address = localPages.openLocalPage(page);
  const token = tokenOf(address);
  for (const [name, type] of [
    ['image.png', 'image/png'],
    ['style.css', 'text/css; charset=utf-8'],
    ['script.js', 'text/javascript; charset=utf-8'],
  ]) {
    const response = await localPages.serveLocalRequest(
      resUrl(token, name),
      new Headers({ 'sec-fetch-dest': name.endsWith('.png') ? 'image' : name.endsWith('.css') ? 'style' : 'script' }),
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), new RegExp(type.split(';')[0]));
  }
});

test('a document reached through the resource origin goes back to the document origin, resources stay resources', async () => {
  const address = localPages.openLocalPage(page);
  const token = tokenOf(address);
  const document = await localPages.serveLocalRequest(
    resUrl(token, 'child.html'),
    new Headers({ 'sec-fetch-dest': 'document' }),
  );
  assert.equal(document.status, 302);
  assert.match(document.headers.get('location'), new RegExp(`^yalqen-local://localdoc/${token}/`));
  const image = await localPages.serveLocalRequest(resUrl(token, 'image.png'), new Headers());
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
});

test('traversal and unknown tokens are refused', async () => {
  const address = localPages.openLocalPage(page);
  const token = tokenOf(address);
  for (const url of [
    resUrl(token, '%2e%2e%2f%2e%2e%2fsecret.txt'),
    resUrl(token, '..%2f..%2fsecret.txt'),
    'yalqen-local://localres/not-a-token/image.png',
    'yalqen-local://localdoc/not-a-token/index.html',
  ]) {
    const response = await localPages.serveLocalRequest(url, docHeaders);
    assert.equal(response.status, 404, url);
  }
});

test('a document with no extension is recognised by content and gets the base', async () => {
  const address = localPages.openLocalPage(bare);
  const response = await localPages.serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.ok(body.includes('data-testid') === false && body.includes('sniffed'));
  assert.ok(body.includes(`<base href="yalqen-local://localres/${tokenOf(address)}/">`));
});

test('an svg document gets an xml:base for its resources', async () => {
  const address = localPages.openLocalPage(svg);
  const response = await localPages.serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.ok(body.startsWith(`<svg xml:base="yalqen-local://localres/${tokenOf(address)}/"`));
});

test('a document with no matching file is refused', async () => {
  const address = localPages.openLocalPage(path.join(root, 'missing.html'));
  const response = await localPages.serveLocalRequest(address, docHeaders);
  assert.equal(response.status, 404);
});

test('an svg image stays a resource, an svg navigation moves to the document origin', async () => {
  const address = localPages.openLocalPage(page);
  const token = tokenOf(address);
  const image = await localPages.serveLocalRequest(resUrl(token, 'icon.svg'), new Headers());
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  const navigation = await localPages.serveLocalRequest(
    resUrl(token, 'icon.svg'),
    new Headers({ accept: 'text/html,application/xhtml+xml' }),
  );
  assert.equal(navigation.status, 302);
});

test('open documents are remembered across restarts, private to the user', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-local-pages-store-'));
  try {
    localPages.initializeLocalPages(directory);
    const address = localPages.openLocalPage(page);
    const file = path.join(directory, 'local-pages.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(saved.version, 1);
    assert.ok(
      saved.entries.some((entry) => entry.token === tokenOf(address) && entry.directory === path.dirname(page)),
    );
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a private or developer document is not written to the store', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-local-pages-private-'));
  try {
    const secret = write('private/secret.html', '<!doctype html><p>secret</p>');
    localPages.initializeLocalPages(directory);
    localPages.openLocalPage(secret, false);
    const saved = JSON.parse(fs.readFileSync(path.join(directory, 'local-pages.json'), 'utf8'));
    assert.ok(saved.entries.every((entry) => entry.directory !== path.dirname(secret)));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
