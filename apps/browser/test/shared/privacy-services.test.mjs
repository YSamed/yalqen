import assert from 'node:assert/strict';
import { test } from 'node:test';
import privacy from '../../dist/shared/privacy-services.js';

const { levelOfControl, privacyServiceValue, sanitizePrivacyOverrides } = privacy;
const bitwarden = 'a'.repeat(32);
const onePassword = 'b'.repeat(32);
const values = (privacyOverrides) => ({
  savePasswords: true,
  autofillAddresses: true,
  autofillCards: false,
  privacyOverrides,
});

test('a loaded extension override wins over the user setting', () => {
  const settings = values({ passwordSavingEnabled: { extensionId: bitwarden, value: false } });
  assert.equal(
    privacyServiceValue(settings, 'passwordSavingEnabled', () => true),
    false,
  );
  assert.equal(
    privacyServiceValue(settings, 'autofillCreditCardEnabled', () => true),
    false,
  );
  assert.equal(
    privacyServiceValue(settings, 'autofillAddressEnabled', () => true),
    true,
  );
});

test('the user setting returns once the extension is not loaded', () => {
  const settings = values({ passwordSavingEnabled: { extensionId: bitwarden, value: false } });
  assert.equal(
    privacyServiceValue(settings, 'passwordSavingEnabled', () => false),
    true,
  );
});

test('level of control follows the owning extension', () => {
  const overrides = { passwordSavingEnabled: { extensionId: bitwarden, value: false } };
  const loaded = () => true;
  assert.equal(levelOfControl(overrides, 'passwordSavingEnabled', bitwarden, loaded), 'controlled_by_this_extension');
  assert.equal(
    levelOfControl(overrides, 'passwordSavingEnabled', onePassword, loaded),
    'controlled_by_other_extensions',
  );
  assert.equal(
    levelOfControl(overrides, 'passwordSavingEnabled', onePassword, () => false),
    'controllable_by_this_extension',
  );
  assert.equal(
    levelOfControl(overrides, 'autofillAddressEnabled', onePassword, loaded),
    'controllable_by_this_extension',
  );
});

test('overrides keep only known services, valid ids and boolean values', () => {
  assert.deepEqual(
    sanitizePrivacyOverrides(
      {
        passwordSavingEnabled: { extensionId: bitwarden, value: false },
        autofillAddressEnabled: { extensionId: 'not-an-id', value: false },
        autofillCreditCardEnabled: { extensionId: bitwarden, value: 'no' },
        safeBrowsingEnabled: { extensionId: bitwarden, value: false },
      },
      {},
    ),
    { passwordSavingEnabled: { extensionId: bitwarden, value: false } },
  );
  const fallback = { passwordSavingEnabled: { extensionId: bitwarden, value: false } };
  assert.equal(sanitizePrivacyOverrides([], fallback), fallback);
});
