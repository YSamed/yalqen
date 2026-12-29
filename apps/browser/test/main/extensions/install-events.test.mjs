import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { test } from 'node:test';
import { tempFolder } from '../../helpers/temp-folder.mjs';
import installEvents from '../../../dist/main/extensions/install-events.js';

const { InstallEvents, installedDetails } = installEvents;

// Plain Node has no browser version.
Object.defineProperty(process, 'versions', { value: { ...process.versions, chrome: '156' } });

test('an extension hears of its install, its update and a new browser version, each once', () => {
  const seen = { extension: '1.0', browser: '150' };
  assert.deepEqual(installedDetails(undefined, seen), { reason: 'install' });
  assert.deepEqual(installedDetails(seen, { extension: '1.1', browser: '151' }), {
    reason: 'update',
    previousVersion: '1.0',
  });
  assert.deepEqual(installedDetails(seen, { ...seen, browser: '151' }), { reason: 'chrome_update' });
  assert.equal(installedDetails(seen, seen), null);
});

test('an extension from an older Yalqen, which kept only its version, hears of the browser update', () => {
  const file = `${tempFolder('install-events')}/extension-versions.json`;
  fs.writeFileSync(file, JSON.stringify({ old: '1.0', updated: '1.0' }));
  const extensions = Object.assign(new EventEmitter(), { getAllExtensions: () => [{ id: 'old', version: '1.0' }] });
  const told = [];
  new InstallEvents({ extensions }, file, (id, details) => told.push([id, details.reason, details.previousVersion]));
  extensions.emit('extension-loaded', {}, { id: 'updated', version: '2.0' });
  extensions.emit('extension-loaded', {}, { id: 'old', version: '1.0' });
  assert.deepEqual(told, [
    ['old', 'chrome_update', undefined],
    ['updated', 'update', '1.0'],
  ]);
});
