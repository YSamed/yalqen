import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const { build } = JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));

// https://github.com/castlabs/electron-releases/wiki/FAQ lists the only set that the VMP signing service accepts.
test('the packaged app uses the fuses that castLabs signs', () => {
  const { resetAdHocDarwinSignature: _signature, ...fuses } = build.electronFuses;
  assert.deepEqual(fuses, {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: true,
  });
});
