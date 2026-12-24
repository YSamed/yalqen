import assert from 'node:assert/strict';
import { test } from 'node:test';
import privacy from '../../../dist/main/app/privacy-services.js';

const LOADED = 'a'.repeat(32);
const GONE = 'b'.repeat(32);

function setup(privacyOverrides = {}) {
  let values = { savePasswords: true, autofillAddresses: true, autofillCards: false, privacyOverrides };
  const services = privacy.createPrivacyServices({
    daily: { extensions: { getExtension: (id) => (id === LOADED ? { name: 'Vault' } : null) } },
    settings: { get: () => values },
    updateSettings: (patch) => {
      values = { ...values, ...patch };
    },
    webRtcPolicy: () => 'default',
  });
  return { services, values: () => values };
}

test('a loaded extension decides over the setting, and a removed one does not', () => {
  const { services } = setup({
    passwordSavingEnabled: { extensionId: LOADED, value: false },
    autofillAddressEnabled: { extensionId: GONE, value: false },
  });
  assert.equal(services.enabled('passwordSavingEnabled'), false);
  assert.equal(services.enabled('autofillAddressEnabled'), true);
  assert.deepEqual(services.controllers({ passwordSavingEnabled: { extensionId: LOADED, value: false } }), {
    passwordSavingEnabled: 'Vault',
  });
  assert.deepEqual(services.controllers({ passwordSavingEnabled: { extensionId: GONE, value: false } }), {});
});

test('an extension can only clear its own choice', () => {
  const { services, values } = setup();
  services.host.set(LOADED, 'passwordSavingEnabled', false);
  services.host.set(GONE, 'passwordSavingEnabled', null);
  assert.deepEqual(values().privacyOverrides, { passwordSavingEnabled: { extensionId: LOADED, value: false } });
  services.host.set(LOADED, 'passwordSavingEnabled', null);
  assert.deepEqual(values().privacyOverrides, {});
});

test('removing an extension drops its choices and leaves the others', () => {
  const kept = { autofillAddressEnabled: { extensionId: GONE, value: false } };
  const { services, values } = setup({ passwordSavingEnabled: { extensionId: LOADED, value: false }, ...kept });
  services.forget(LOADED);
  assert.deepEqual(values().privacyOverrides, kept);
  const before = values();
  services.forget('c'.repeat(32));
  assert.equal(values(), before);
});

test('only the services whose value or owner changed are reported', () => {
  const { services, values } = setup();
  const previous = values();
  assert.deepEqual(services.changed(previous, { ...previous, autofillCards: true }), ['autofillCreditCardEnabled']);
  // The value stays the same, but an extension holds the switch now.
  const held = { ...previous, privacyOverrides: { passwordSavingEnabled: { extensionId: LOADED, value: true } } };
  assert.deepEqual(services.changed(previous, held), ['passwordSavingEnabled']);
  assert.deepEqual(services.changed(previous, previous), []);
});
