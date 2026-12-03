import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const systemPreferences = {};
require('electron');
require.cache[require.resolve('electron')].exports = { systemPreferences };
const { confirmOwner } = require('../../../dist/main/privacy/password-handlers.js');

test('saved passwords open only after the system confirms the owner, with or without Touch ID', async () => {
  const reasons = [];
  systemPreferences.canPromptTouchID = () => false;
  systemPreferences.promptTouchID = async (reason) => void reasons.push(reason);
  assert.equal(await confirmOwner('show a saved password'), true);
  assert.deepEqual(reasons, ['show a saved password']);

  systemPreferences.promptTouchID = async () => {
    throw new Error('Canceled');
  };
  assert.equal(await confirmOwner('show a saved password'), false);
});

test('a system without an owner prompt confirms nothing', async () => {
  delete systemPreferences.canPromptTouchID;
  delete systemPreferences.promptTouchID;
  assert.equal(await confirmOwner('show a saved password'), false);
});
