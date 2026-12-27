import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import launch from '../../../dist/main/app/launch.js';

const { externalUrls, launchedWebApp, miniWindowUrl, opensWithYalqen } = launch;
const home = path.resolve('/home/a');
const doc = path.join(home, 'doc.pdf');
const page = path.join(home, 'sayfa ben.html');
const files = new Set([doc, page]);
const isFile = (file) => files.has(file);

test('links and existing files become addresses; the rest is skipped', () => {
  assert.deepEqual(
    externalUrls(
      [
        '/usr/bin/yalqen',
        '.',
        '--no-sandbox',
        'https://example.com/a?b=1',
        'HTTP://x.com',
        'doc.pdf',
        'sayfa ben.html',
        'missing.html',
        'javascript:alert(1)',
        'mailto:a@b.c',
      ],
      home,
      isFile,
    ),
    ['https://example.com/a?b=1', 'http://x.com/', pathToFileURL(doc).toString(), pathToFileURL(page).toString()],
  );
});

test('file addresses are kept', () => {
  assert.deepEqual(
    externalUrls(['file:///tmp/x.html'], '/', () => false),
    ['file:///tmp/x.html'],
  );
});

test('one web link goes to the mini window when the setting is on', () => {
  assert.equal(miniWindowUrl(['https://example.com/a'], true), 'https://example.com/a');
  assert.equal(miniWindowUrl(['http://example.com/'], true), 'http://example.com/');
});

test('files, several links, or a turned-off setting keep the normal tab', () => {
  assert.equal(miniWindowUrl(['https://example.com/a'], false), null);
  assert.equal(miniWindowUrl(['file:///home/a/doc.pdf'], true), null);
  assert.equal(miniWindowUrl(['https://a.example/', 'https://b.example/'], true), null);
  assert.equal(miniWindowUrl([], true), null);
});

test('a launcher names an installed app by its id only', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal(launchedWebApp(['/yalqen', '--yalqen-profile=default', `--yalqen-web-app=${id}`]), id);
  assert.equal(launchedWebApp(['/yalqen']), null);
  assert.equal(launchedWebApp(['--yalqen-web-app=https://evil.example/']), null);
  assert.equal(launchedWebApp([`--yalqen-web-app=${id}/..`]), null);
  assert.equal(launchedWebApp([`--yalqen-web-app=${id}`, `--yalqen-web-app=${id}`]), null);
  assert.deepEqual(
    externalUrls([`--yalqen-web-app=${id}`], home, () => true),
    [],
  );
});

test('Yalqen is the default browser when links open in it directly or through its wscript launcher', () => {
  const exe = 'C:\\Users\\a\\AppData\\Local\\Programs\\Yalqen\\Yalqen.exe';
  const host = 'C:\\Windows\\System32\\wscript.exe';
  assert.equal(opensWithYalqen(exe.toUpperCase(), 'Yalqen', exe, 'Yalqen'), true);
  assert.equal(opensWithYalqen(host, 'Yalqen', exe, 'Yalqen'), true);
  assert.equal(opensWithYalqen(host, 'Microsoft Windows Based Script Host', exe, 'Yalqen'), false);
  assert.equal(opensWithYalqen('C:\\Program Files\\Other\\other.exe', 'Other', exe, 'Yalqen'), false);
});
