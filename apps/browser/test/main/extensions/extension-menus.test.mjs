import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { tempFolder } from '../../helpers/temp-folder.mjs';
import menusModule from '../../../dist/main/extensions/extension-menus.js';

const { ExtensionMenus } = menusModule;
const ID = 'abcdefghijklmnopabcdefghijklmnop';
const context = (overrides = {}) => ({
  linkURL: '',
  srcURL: '',
  mediaType: 'none',
  selectionText: '',
  isEditable: false,
  pageURL: 'https://example.com/',
  frameURL: '',
  ...overrides,
});
const labels = (items) => items.map((item) => (item.submenu ? { [item.label]: labels(item.submenu) } : item.label));
const shown = (menus, overrides) => labels(menus.template(ID, 'Ext', context(overrides), () => {}));

test('a single top-level item shows directly and several group under the extension name', () => {
  const menus = new ExtensionMenus();
  menus.call(ID, 'create', [{ id: 'fill', title: 'Fill' }]);
  assert.deepEqual(shown(menus), ['Fill']);
  menus.call(ID, 'create', [{ id: 'copy', title: 'Copy' }]);
  assert.deepEqual(shown(menus), [{ Ext: ['Fill', 'Copy'] }]);
  assert.deepEqual(
    menus.template('other', 'Other', context(), () => {}),
    [],
  );
});

test('items follow contexts, children and url patterns', () => {
  const menus = new ExtensionMenus();
  menus.call(ID, 'create', [{ id: 'root', title: 'Vault', contexts: ['all'] }]);
  menus.call(ID, 'create', [{ id: 'fill', parentId: 'root', title: 'Fill', contexts: ['editable'] }]);
  menus.call(ID, 'create', [{ id: 'find', parentId: 'root', title: 'Find "%s"', contexts: ['selection'] }]);
  menus.call(ID, 'create', [
    { id: 'link', title: 'Save link', contexts: ['link'], targetUrlPatterns: ['https://*/*'] },
  ]);
  menus.call(ID, 'create', [{ id: 'local', title: 'Local', documentUrlPatterns: ['https://local.test/*'] }]);
  assert.deepEqual(shown(menus), ['Vault']);
  assert.deepEqual(shown(menus, { isEditable: true }), [{ Vault: ['Fill'] }]);
  assert.deepEqual(shown(menus, { selectionText: 'word' }), [{ Vault: ['Find "word"'] }]);
  assert.deepEqual(shown(menus, { linkURL: 'https://a.example/' }), [{ Ext: ['Vault', 'Save link'] }]);
  assert.deepEqual(shown(menus, { linkURL: 'http://a.example/' }), ['Vault']);
  assert.deepEqual(shown(menus, { pageURL: 'https://local.test/x' }), [{ Ext: ['Vault', 'Local'] }]);
});

test('clicks report Chrome click info and toggle checkboxes', () => {
  const menus = new ExtensionMenus();
  const clicks = [];
  const link = context({ linkURL: 'https://a.example/' });
  menus.call(ID, 'create', [{ id: 7, type: 'checkbox', title: 'Block', contexts: ['link'] }]);
  menus.template(ID, 'Ext', link, (info) => clicks.push(info))[0].click();
  assert.deepEqual(clicks, [
    {
      menuItemId: 7,
      editable: false,
      pageUrl: 'https://example.com/',
      linkUrl: 'https://a.example/',
      wasChecked: false,
      checked: true,
    },
  ]);
  assert.equal(menus.template(ID, 'Ext', link, () => {})[0].checked, true);
});

test('update, remove and removeAll change the stored items', () => {
  const menus = new ExtensionMenus();
  menus.call(ID, 'create', [{ id: 'root', title: 'Root' }]);
  menus.call(ID, 'create', [{ id: 'child', parentId: 'root', title: 'Child' }]);
  menus.call(ID, 'create', [{ id: 'other', title: 'Other' }]);
  assert.throws(() => menus.call(ID, 'create', [{ id: 'root', title: 'Again' }]), /duplicate id/);
  assert.throws(() => menus.call(ID, 'create', [{ id: 'x', parentId: 'missing' }]), /Cannot find/);
  assert.throws(() => menus.call(ID, 'create', [{ title: 'No id' }]), /id is required/);
  menus.call(ID, 'update', ['other', { title: 'Renamed' }]);
  menus.call(ID, 'remove', ['root']);
  assert.deepEqual(shown(menus), ['Renamed']);
  assert.throws(() => menus.call(ID, 'update', ['child', { title: 'Gone' }]), /Cannot find/);
  menus.call(ID, 'removeAll', []);
  assert.deepEqual(shown(menus), []);
  assert.throws(() => menus.call(ID, 'open', []), /Unsupported/);
});

const WORKER = { background: { service_worker: 'worker.js' } };
const button = (menus, onClick = () => {}) => menus.buttonTemplate(ID, onClick);

test('the menu of a worker is saved until the extension changes its version or is removed', () => {
  const file = `${tempFolder('extension-menus')}/extension-menus.json`;
  const extension = { id: ID, version: '1.0', manifest: WORKER };
  const start = () => new ExtensionMenus(file);
  let menus = start();
  menus.loaded(extension);
  menus.call(ID, 'create', [{ id: 'root', title: 'Root', contexts: ['all'], documentUrlPatterns: ['https://*/*'] }]);
  menus.call(ID, 'create', [{ id: 'box', parentId: 'root', type: 'checkbox', title: 'Box', contexts: ['all'] }]);
  menus.template(ID, 'Ext', context(), () => {})[0].submenu[0].click();
  menus.saveNow();

  menus = start();
  menus.loaded(extension);
  assert.deepEqual(shown(menus), [{ Root: ['Box'] }]);
  assert.deepEqual(shown(menus, { pageURL: 'http://example.com/' }), []);
  assert.equal(button(menus)[0].submenu[0].checked, true);
  menus.loaded(extension);
  assert.deepEqual(shown(menus), [{ Root: ['Box'] }], 'another load of the same version keeps it');

  menus.loaded({ ...extension, version: '1.1' });
  assert.deepEqual(shown(menus), [], 'an update makes its own menu');
  menus.call(ID, 'create', [{ id: 'new', title: 'New' }]);
  menus.forget(ID);
  menus.saveNow();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
});

test('an item that moves below a later one takes its children along, also after a restart', () => {
  const file = `${tempFolder('extension-menus')}/extension-menus.json`;
  const extension = { id: ID, version: '1.0', manifest: WORKER };
  let menus = new ExtensionMenus(file);
  menus.loaded(extension);
  menus.call(ID, 'create', [{ id: 'moves', title: 'Moves' }]);
  menus.call(ID, 'create', [{ id: 'child', parentId: 'moves', title: 'Child' }]);
  menus.call(ID, 'create', [{ id: 'later', title: 'Later' }]);
  menus.call(ID, 'update', ['moves', { parentId: 'later' }]);
  const moved = [{ Later: [{ Moves: ['Child'] }] }];
  assert.deepEqual(shown(menus), moved);
  for (const parentId of ['moves', 'child'])
    assert.throws(() => menus.call(ID, 'update', ['moves', { parentId }]), /Cannot find menu item/);
  assert.deepEqual(shown(menus), moved, 'an item cannot go below itself');
  menus.saveNow();
  menus = new ExtensionMenus(file);
  menus.loaded(extension);
  assert.deepEqual(shown(menus), moved);
  menus.call(ID, 'remove', ['later']);
  assert.deepEqual(shown(menus), []);
});

test('a background page makes its menu again, so that menu is not saved', () => {
  const file = `${tempFolder('extension-menus')}/extension-menus.json`;
  const menus = new ExtensionMenus(file);
  const extension = { id: ID, version: '1.0', manifest: { background: { scripts: ['background.js'] } } };
  menus.loaded(extension);
  menus.call(ID, 'create', [{ id: 'fill', title: 'Fill' }]);
  assert.deepEqual(shown(menus), ['Fill']);
  menus.saveNow();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
  menus.loaded(extension);
  assert.deepEqual(shown(menus), []);
});

test('a damaged file costs only the items it damages', (t) => {
  t.mock.method(console, 'warn', () => {});
  const file = `${tempFolder('extension-menus')}/extension-menus.json`;
  const items = [{ id: 'good', title: 'Good' }, { title: 'No id' }, 'text', { id: 'lost', parentId: 'missing' }];
  fs.writeFileSync(file, JSON.stringify({ [ID]: { version: '1.0', items }, other: { items }, third: null }));
  const menus = new ExtensionMenus(file);
  menus.loaded({ id: ID, version: '1.0', manifest: WORKER });
  assert.deepEqual(shown(menus), ['Good']);
  fs.writeFileSync(file, '{');
  assert.deepEqual(shown(new ExtensionMenus(file)), []);
});

test('the button of an extension shows six of its items, whatever page is open', () => {
  const menus = new ExtensionMenus();
  menus.call(ID, 'create', [{ id: 'page', title: 'Page' }]);
  menus.call(ID, 'create', [{ id: 'hidden', title: 'Hidden', contexts: ['action'], visible: false }]);
  menus.call(ID, 'create', [
    { id: 'site', title: 'Site', contexts: ['action'], documentUrlPatterns: ['https://local.test/*'] },
  ]);
  menus.call(ID, 'create', [{ id: 'more', title: 'More', contexts: ['all'] }]);
  menus.call(ID, 'create', [{ id: 'child', parentId: 'more', title: 'Child', contexts: ['action'] }]);
  menus.call(ID, 'create', [{ id: 'aside', parentId: 'more', title: 'Aside' }]);
  for (const id of ['3', '4', '5', '6', '7']) menus.call(ID, 'create', [{ id, title: id, contexts: ['action'] }]);
  assert.deepEqual(labels(button(menus)), ['Site', { More: ['Child'] }, '3', '4', '5', '6']);
  const clicks = [];
  button(menus, (info) => clicks.push(info))[1].submenu[0].click();
  assert.deepEqual(clicks, [{ menuItemId: 'child', parentMenuItemId: 'more', editable: false }]);
});

test('one radio item of every run is checked, as in Chrome', () => {
  const menus = new ExtensionMenus();
  const radio = (id, properties) => ({ id, title: id, type: 'radio', contexts: ['action'], ...properties });
  const checked = () => button(menus).flatMap((item) => (item.checked ? [item.label] : []));
  menus.call(ID, 'create', [radio('a')]);
  menus.call(ID, 'create', [radio('b', { checked: true })]);
  menus.call(ID, 'create', [{ id: 'line', type: 'separator', contexts: ['action'] }]);
  menus.call(ID, 'create', [radio('c')]);
  menus.call(ID, 'create', [radio('d')]);
  assert.deepEqual(checked(), ['b', 'c']);
  button(menus)[0].click();
  assert.deepEqual(checked(), ['a', 'c']);
  menus.call(ID, 'update', ['d', { checked: true }]);
  assert.deepEqual(checked(), ['a', 'd']);
});

test('an extension creates at most a thousand items', () => {
  const menus = new ExtensionMenus();
  for (let id = 0; id < 1000; id += 1) menus.call(ID, 'create', [{ id, title: String(id) }]);
  assert.throws(() => menus.call(ID, 'create', [{ id: 1000, title: 'More' }]), /maximum of 1000 menu items/);
});
