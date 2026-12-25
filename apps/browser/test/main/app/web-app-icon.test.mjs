import assert from 'node:assert/strict';
import { test } from 'node:test';
import icon from '../../../dist/main/app/web-app-icon.js';

const page = 'http://localhost:3000/board';

test('icons are tried from the largest, and only from the site itself, a secure address or the page', () => {
  const links = [
    { url: 'https://cdn.example/16.png', sizes: '16x16' },
    { url: 'data:image/png;base64,AA==', sizes: '32x32 64x64' },
    { url: 'http://192.168.1.1/admin', sizes: '512x512' },
    { url: 'file:///etc/hosts', sizes: '512x512' },
    { url: 5 },
  ];
  assert.deepEqual(icon.iconAddresses([{ url: 'http://localhost:3000/a.svg', sizes: 'any' }], links, page), [
    'http://localhost:3000/a.svg',
    'data:image/png;base64,AA==',
    'https://cdn.example/16.png',
    'http://localhost:3000/favicon.ico',
  ]);
});

test('an icon written into the page cannot be larger than a downloaded one', () => {
  const huge = [{ url: `data:image/png;base64,${'A'.repeat(4 * 1024 * 1024)}`, sizes: '512x512' }];
  assert.deepEqual(icon.iconAddresses(undefined, huge, page), ['http://localhost:3000/favicon.ico']);
});
