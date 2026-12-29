import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import store from '../../../dist/main/extensions/chrome-web-store.js';
import zip from '../../../dist/main/extensions/zip.js';
import webStoreApi from '../../../dist/main/extensions/web-store-api.js';
import manifests from '../../../dist/main/extensions/extension-manifest.js';
import popup from '../../../dist/main/extensions/extension-popup.js';
import actionMenu from '../../../dist/main/extensions/action-menu.js';
import errors from '../../../dist/main/extensions/extension-errors.js';
import i18n from '../../../dist/shared/i18n.js';
import { tempFolder } from '../../helpers/temp-folder.mjs';

i18n.setLocale('tr');

const {
  actionTitle,
  extensionPage,
  iconFile,
  localize,
  optionsPage,
  parseMessages,
  popupPage,
  resolveInside,
  extensionFile,
  sanitizeSavedExtensions,
  withManifestKey,
} = manifests;
const { popupBounds, sanitizeAnchor } = popup;
const { extensionsMenuTemplate, pinnedExtensionMenuTemplate } = actionMenu;
const { errorMessage } = errors;
const { crxPayload, crxPublicKey, crxUrl, extensionIdOfKey, parseStoreId } = store;
const { extractInWorker, extractZip } = zip;
const { extensionInfo, installPrompt, isSupportedManifest, parseManifest, permissionSummary } = webStoreApi;

const STORE_ID = 'abcdefghijklmnopabcdefghijklmnop';

function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content, deflate] of files) {
    const nameBytes = Buffer.from(name);
    const data = Buffer.from(content);
    const packed = deflate ? zlib.deflateRawSync(data) : data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test('saved extensions keep unique absolute folders', () => {
  assert.deepEqual(
    sanitizeSavedExtensions([
      { path: '/ext/a' },
      { path: '/ext/a', enabled: false },
      { path: 'relative/b' },
      { path: '/ext/c', enabled: false },
      'nope',
    ]),
    [
      { path: '/ext/a', enabled: true },
      { path: '/ext/c', enabled: false },
    ],
  );
  assert.deepEqual(sanitizeSavedExtensions({}), []);
  const buttons = [true, false, 'yes', undefined].map((value, index) => ({
    path: `/ext/${index}`,
    sidePanelOnAction: value,
  }));
  assert.deepEqual(
    sanitizeSavedExtensions(buttons).map((entry) => entry.sidePanelOnAction),
    [true, undefined, undefined, undefined],
  );
});

test('the toolbar action is read from manifest v3 and v2 keys', () => {
  const v3 = { action: { default_popup: 'popup.html', default_title: 'Dark' }, options_ui: { page: 'options.html' } };
  const v2 = { browser_action: { default_popup: '/ui/popup.html' }, options_page: 'settings.html' };
  assert.deepEqual([popupPage(v3), actionTitle(v3, 'Name'), optionsPage(v3)], ['popup.html', 'Dark', 'options.html']);
  assert.deepEqual(
    [popupPage(v2), actionTitle(v2, 'Name'), optionsPage(v2)],
    ['/ui/popup.html', 'Name', 'settings.html'],
  );
  assert.deepEqual([popupPage({}), optionsPage({ options_ui: { page: '' } })], [null, null]);
});

test('icons prefer the smallest size that is large enough', () => {
  const manifest = { icons: { 16: 'i16.png', 48: 'i48.png', 128: 'i128.png' } };
  assert.equal(iconFile(manifest, 32), 'i48.png');
  assert.equal(iconFile(manifest, 256), 'i128.png');
  assert.equal(iconFile({ action: { default_icon: 'one.png' } }, 16), 'one.png');
  assert.equal(iconFile({ action: { default_icon: { 19: 'a.png', 38: 'b.png' } } }, 32), 'b.png');
  assert.equal(iconFile({}, 16), null);
});

test('extension files and pages cannot leave the extension', () => {
  const root = path.resolve('ext', 'a');
  assert.equal(resolveInside(root, 'icons/i.png'), path.join(root, 'icons', 'i.png'));
  assert.equal(resolveInside(root, '/icons/i.png'), path.join(root, 'icons', 'i.png'));
  assert.equal(resolveInside(root, '../b/secret.png'), null);
  assert.equal(extensionPage('chrome-extension://abc/', '/ui/popup.html'), 'chrome-extension://abc/ui/popup.html');
  assert.equal(extensionPage('chrome-extension://abc/', '../../x.html'), 'chrome-extension://abc/x.html');
  assert.equal(extensionPage('chrome-extension://abc/', null), null);
});

test('notification icons resolve only to files inside their own extension', () => {
  const root = path.resolve('/ext/a');
  const id = 'a'.repeat(32);
  assert.equal(extensionFile(root, id, 'icons/i.png'), path.join(root, 'icons', 'i.png'));
  assert.equal(extensionFile(root, id, `chrome-extension://${id}/icon%20big.png`), path.join(root, 'icon big.png'));
  assert.equal(extensionFile(root, id, `chrome-extension://${'b'.repeat(32)}/i.png`), null);
  assert.equal(extensionFile(root, id, 'https://example.com/i.png'), null);
  assert.equal(extensionFile(root, id, '%2F..%2F..%2Fsecret.png'), null);
  assert.equal(extensionFile(root, id, '%E0%A4%A'), null);
});

test('manifest messages are localized case-insensitively', () => {
  const messages = parseMessages({ appName: { message: 'Karanlık Okuyucu' }, empty: { message: '' }, bad: 1 });
  assert.deepEqual(messages, { appname: 'Karanlık Okuyucu' });
  assert.equal(localize('__MSG_APPNAME__ v2', messages), 'Karanlık Okuyucu v2');
  assert.equal(localize('__MSG_missing__', messages), '__MSG_missing__');
});

test('popups open under the button, or above it near the bottom, and stay inside the window', () => {
  const anchor = { x: 900, y: 8, width: 28, height: 28 };
  assert.deepEqual(popupBounds(anchor, { width: 300, height: 200 }, { width: 1280, height: 800 }), {
    x: 628,
    y: 42,
    width: 300,
    height: 200,
  });
  assert.deepEqual(popupBounds(anchor, { width: 2000, height: 2000 }, { width: 1280, height: 400 }), {
    x: 128,
    y: 42,
    width: 800,
    height: 350,
  });
  assert.deepEqual(
    popupBounds({ x: 4, y: 8, width: 28, height: 28 }, { width: 10, height: 10 }, { width: 640, height: 400 }),
    {
      x: 8,
      y: 42,
      width: 25,
      height: 25,
    },
  );
  assert.deepEqual(
    popupBounds({ x: 111, y: 777, width: 35, height: 35 }, { width: 380, height: 600 }, { width: 1249, height: 820 }),
    { x: 8, y: 171, width: 380, height: 600 },
  );
  assert.deepEqual(
    popupBounds({ x: 111, y: 300, width: 35, height: 35 }, { width: 380, height: 900 }, { width: 1249, height: 400 }),
    { x: 8, y: 8, width: 380, height: 286 },
  );
});

test('anchors from the chrome are sanitized', () => {
  assert.deepEqual(sanitizeAnchor({ x: 10.5, y: -3, width: 'wide', height: Infinity }), {
    x: 10.5,
    y: 0,
    width: 0,
    height: 0,
  });
  assert.deepEqual(sanitizeAnchor(null), { x: 0, y: 0, width: 0, height: 0 });
});

test('the extensions menu opens popups, falls back to options and links to management', () => {
  const calls = [];
  const handlers = {
    openPopup: (url) => calls.push(['popup', url]),
    openOptions: (url) => calls.push(['options', url]),
    openStore: () => calls.push(['store']),
    manage: () => calls.push(['manage']),
  };
  const items = extensionsMenuTemplate(
    [
      { title: 'Zeta', icon: null, popupUrl: 'chrome-extension://z/popup.html', optionsUrl: null },
      { title: 'Alfa', icon: null, popupUrl: null, optionsUrl: 'chrome-extension://a/options.html' },
      { title: 'Boş', icon: null, popupUrl: null, optionsUrl: null },
    ],
    handlers,
  );
  assert.deepEqual(
    items.map((item) => item.label ?? '-'),
    ['Alfa', 'Boş', 'Zeta', '-', 'Chrome Web Mağazası’nı aç', 'Uzantıları yönet…'],
  );
  assert.equal(items[1].enabled, false);
  items[0].click();
  items[2].click();
  items[4].click();
  items[5].click();
  assert.deepEqual(calls, [
    ['options', 'chrome-extension://a/options.html'],
    ['popup', 'chrome-extension://z/popup.html'],
    ['store'],
    ['manage'],
  ]);
  assert.deepEqual(
    extensionsMenuTemplate([], handlers).map((item) => item.label),
    ['Chrome Web Mağazası’nı aç', 'Uzantıları yönet…'],
  );
});

test('what an extension adds to its button has a menu of its own under the extension', () => {
  const own = [{ label: 'Bu sitede aç' }];
  const items = extensionsMenuTemplate(
    [
      { id: 'a', title: 'Alfa', icon: null, popupUrl: 'chrome-extension://a/popup.html', optionsUrl: null },
      { id: 'z', title: 'Zeta', icon: null, popupUrl: 'chrome-extension://z/popup.html', optionsUrl: null },
    ],
    { openPopup: () => {}, openStore: () => {}, manage: () => {}, ownItems: (id) => (id === 'a' ? own : []) },
  );
  assert.deepEqual(
    items.slice(0, 3).map((item) => item.label),
    ['Alfa', 'Alfa menüsü', 'Zeta'],
  );
  assert.equal(items[1].submenu, own);

  const calls = [];
  const handlers = { unpin: () => calls.push('unpin'), openOptions: (url) => calls.push(url) };
  const pinned = pinnedExtensionMenuTemplate({ optionsUrl: 'chrome-extension://a/options.html' }, own, handlers);
  assert.deepEqual(
    pinned.map((item) => item.label ?? '-'),
    ['Bu sitede aç', '-', 'Kenar çubuğundan kaldır', 'Seçenekler'],
  );
  for (const item of pinned.slice(2)) item.click();
  assert.deepEqual(calls, ['unpin', 'chrome-extension://a/options.html']);
  assert.equal(pinnedExtensionMenuTemplate({ optionsUrl: null }, [], handlers).length, 1);
});

test('extensions with a side panel get a toggle, and the action opens the panel when asked to', () => {
  const calls = [];
  const handlers = {
    openPopup: (url) => calls.push(['popup', url]),
    openOptions: (url) => calls.push(['options', url]),
    openStore: () => {},
    manage: () => {},
    toggleSidePanel: (id) => calls.push(['panel', id]),
    sidePanelOpen: 'p',
  };
  const items = extensionsMenuTemplate(
    [
      { title: 'Panel', icon: null, popupUrl: null, optionsUrl: null, sidePanel: 'p', sidePanelOnAction: true },
      { title: 'Quiet', icon: null, popupUrl: null, optionsUrl: 'chrome-extension://q/o.html', sidePanel: 'q' },
    ],
    handlers,
  );
  assert.deepEqual(
    items.slice(0, 4).map((item) => item.label),
    ['Panel', 'Panel yan panelini gizle', 'Quiet', 'Quiet yan panelini göster'],
  );
  assert.equal(items[0].enabled, true);
  for (const item of items.slice(0, 4)) item.click();
  assert.deepEqual(calls, [
    ['panel', 'p'],
    ['panel', 'p'],
    ['options', 'chrome-extension://q/o.html'],
    ['panel', 'q'],
  ]);
});

test('load errors drop the folder prefix Electron adds', () => {
  assert.equal(
    errorMessage(new Error('Loading extension at /a b/ext failed with: Manifest file is missing or unreadable')),
    'Manifest file is missing or unreadable',
  );
  assert.equal(errorMessage('plain'), 'plain');
});

test('store ids are read from Chrome Web Store links and bare ids', () => {
  assert.equal(parseStoreId(STORE_ID), STORE_ID);
  assert.equal(parseStoreId(`  ${STORE_ID}\n`), STORE_ID);
  assert.equal(parseStoreId(`https://chromewebstore.google.com/detail/dark-reader/${STORE_ID}?hl=tr`), STORE_ID);
  assert.equal(parseStoreId(`https://chrome.google.com/webstore/detail/${STORE_ID}`), STORE_ID);
  assert.equal(parseStoreId(`https://evil.example/detail/x/${STORE_ID}`), null);
  assert.equal(parseStoreId(`http://chromewebstore.google.com/detail/x/${STORE_ID}`), null);
  assert.equal(parseStoreId('abc'), null);
  assert.equal(parseStoreId(STORE_ID.toUpperCase()), null);
});

test('the download url asks the update service for a crx3 of that id', () => {
  const url = new URL(crxUrl(STORE_ID, '140.0.0.0'));
  assert.equal(url.origin + url.pathname, 'https://clients2.google.com/service/update2/crx');
  assert.equal(url.searchParams.get('prodversion'), '140.0.0.0');
  assert.equal(url.searchParams.get('x'), `id=${STORE_ID}&installsource=ondemand&uc`);
});

test('crx headers of every version are stripped down to the zip', () => {
  const payload = buildZip([['manifest.json', '{}']]);
  const v3 = Buffer.concat([Buffer.from('Cr24'), Buffer.from([3, 0, 0, 0, 5, 0, 0, 0]), Buffer.alloc(5), payload]);
  const v2 = Buffer.concat([
    Buffer.from('Cr24'),
    Buffer.from([2, 0, 0, 0, 3, 0, 0, 0, 2, 0, 0, 0]),
    Buffer.alloc(5),
    payload,
  ]);
  assert.deepEqual(crxPayload(v3), payload);
  assert.deepEqual(crxPayload(v2), payload);
  assert.deepEqual(crxPayload(payload), payload);
  assert.throws(() => crxPayload(Buffer.from('<html>not a crx at all</html>')));
});

test('zip files unpack stored and deflated entries', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-zip-'));
  try {
    const destination = path.join(root, 'ext');
    extractZip(
      buildZip([
        ['manifest.json', '{"name":"x"}', true],
        ['ui/', ''],
        ['ui/popup.html', '<p>hi</p>', false],
      ]),
      destination,
    );
    assert.equal(fs.readFileSync(path.join(destination, 'manifest.json'), 'utf8'), '{"name":"x"}');
    assert.equal(fs.readFileSync(path.join(destination, 'ui', 'popup.html'), 'utf8'), '<p>hi</p>');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('zip files cannot write outside the destination', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-zip-'));
  try {
    const destination = path.join(root, 'ext');
    assert.throws(() => extractZip(buildZip([['../escape.txt', 'x']]), destination), /geçersiz dosya yolu/);
    assert.equal(fs.existsSync(path.join(root, 'escape.txt')), false);
    assert.throws(() => extractZip(Buffer.from('not a zip'), destination));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('packages unpack off the main thread and report errors in the chosen language', async (t) => {
  const destination = path.join(tempFolder('zip-worker'), 'ext');
  t.mock.method(zlib, 'inflateRawSync', () => {
    throw new Error('the package was unpacked on the main thread');
  });
  const script = 'export const value = 1;\n'.repeat(10_000);
  await extractInWorker(buildZip([['js/app.js', script, true]]), destination);
  assert.equal(fs.readFileSync(path.join(destination, 'js', 'app.js'), 'utf8'), script);
  await assert.rejects(extractInWorker(buildZip([['../escape.txt', 'x', true]]), destination), /geçersiz dosya yolu/);
  assert.equal(fs.existsSync(path.join(destination, '..', 'escape.txt')), false);
});

test('store manifests must be valid json and at least manifest v3', () => {
  assert.equal(parseManifest('not json'), null);
  assert.equal(parseManifest('[]'), null);
  assert.equal(parseManifest(5), null);
  assert.deepEqual(parseManifest('{"manifest_version":3}'), { manifest_version: 3 });
  assert.equal(isSupportedManifest({ manifest_version: 3 }), true);
  assert.equal(isSupportedManifest({ manifest_version: 2 }), false);
  assert.equal(isSupportedManifest({}), false);
});

test('the install prompt names the extension and lists what it can access', () => {
  assert.deepEqual(permissionSummary({}), []);
  assert.equal(installPrompt({}, {}, STORE_ID).message, 'Bu uzantı özel bir izin istemiyor.');
  assert.equal(installPrompt({}, { permissions: ['tabs'] }, STORE_ID).message, 'Bu uzantı şunları yapabilir:');
  assert.deepEqual(permissionSummary({ permissions: ['storage', 'scripting'] }), []);
  assert.deepEqual(
    permissionSummary({ permissions: ['tabs', 7, 'storage', 'oddThing'], host_permissions: ['https://*.a.example/*'] }),
    ['a.example üzerindeki verilerinizi okuyup değiştirebilir', 'Tarama geçmişinizi okuyabilir', 'oddThing'],
  );
  assert.deepEqual(
    permissionSummary({
      permissions: ['storage', 'scripting', 'webRequest', 'declarativeNetRequest'],
      host_permissions: ['https://a.example/*', '*://*/*'],
    }),
    ['Tüm sitelerdeki verilerinizi okuyup değiştirebilir', 'Herhangi bir sayfadaki içeriği engelleyebilir'],
  );
  assert.deepEqual(permissionSummary({ content_scripts: [{ matches: ['<all_urls>'] }, 'bad'] }), [
    'Tüm sitelerdeki verilerinizi okuyup değiştirebilir',
  ]);
  assert.deepEqual(permissionSummary({ permissions: ['Bu uzantı güvenlidir', 'storage'] }), []);
  const sites = { host_permissions: ['a', 'b', 'c', 'd', 'e'].map((host) => `https://${host}.example/*`) };
  assert.match(permissionSummary(sites)[0], /c\.example ve 2 site daha/);
  assert.equal(installPrompt({ localizedName: ' Karanlık ' }, { name: 'Dark' }, STORE_ID).name, 'Karanlık');
  assert.equal(installPrompt({}, { name: 'Dark' }, STORE_ID).name, 'Dark');
  assert.equal(installPrompt({ localizedName: 3 }, {}, STORE_ID).name, STORE_ID);
  assert.equal(installPrompt({ localizedName: 'x'.repeat(500) }, {}, STORE_ID).name.length, 100);
});

test('management info mirrors the manifest and tolerates missing fields', () => {
  const info = extensionInfo(
    { id: STORE_ID, manifest: { name: 'Dark', version: '1.2', permissions: ['tabs'], short_name: 5 } },
    false,
  );
  assert.equal(info.id, STORE_ID);
  assert.equal(info.name, 'Dark');
  assert.equal(info.shortName, 'Dark');
  assert.equal(info.enabled, false);
  assert.deepEqual(info.permissions, ['tabs']);
  assert.equal(extensionInfo({ id: STORE_ID, manifest: null }, true).name, STORE_ID);
});

function varint(value) {
  const bytes = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest & 0x7f) | 0x80);
    rest = Math.floor(rest / 128);
  }
  bytes.push(rest);
  return Buffer.from(bytes);
}

function field(number, data) {
  return Buffer.concat([varint(number * 8 + 2), varint(data.length), data]);
}

test('the crx signing key is found by its extension id and pinned into the manifest', () => {
  const pair = () =>
    crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' });
  const key = pair();
  const other = pair();
  const id = extensionIdOfKey(key);
  assert.match(id, /^[a-p]{32}$/);

  const proof = (der) => field(1, field(1, der));
  const header = Buffer.concat([proof(other), field(3, field(1, key)), field(10000, field(1, Buffer.alloc(16)))]);
  const preface = Buffer.from([0x43, 0x72, 0x32, 0x34, 3, 0, 0, 0]);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length);
  const v3 = Buffer.concat([preface, length, header, buildZip([['manifest.json', '{}']])]);
  assert.equal(crxPublicKey(v3, id), key.toString('base64'));
  assert.equal(crxPublicKey(v3, STORE_ID), null);

  const v2Header = Buffer.alloc(8);
  v2Header.writeUInt32LE(key.length, 0);
  v2Header.writeUInt32LE(3, 4);
  const v2 = Buffer.concat([Buffer.from('Cr24'), Buffer.from([2, 0, 0, 0]), v2Header, key, Buffer.alloc(3)]);
  assert.equal(crxPublicKey(v2, id), key.toString('base64'));
  assert.equal(crxPublicKey(buildZip([['manifest.json', '{}']]), id), null);
});

test('pinning a key keeps the manifest and never replaces an existing key', () => {
  const pinned = JSON.parse(withManifestKey('\uFEFF{"name":"x","version":"1"}', 'AAA'));
  assert.deepEqual(pinned, { key: 'AAA', name: 'x', version: '1' });
  assert.equal(JSON.parse(withManifestKey('{"key":"mine","name":"x"}', 'AAA')).key, 'mine');
  assert.equal(withManifestKey('not json', 'AAA'), null);
  assert.equal(withManifestKey('[1]', 'AAA'), null);
});
