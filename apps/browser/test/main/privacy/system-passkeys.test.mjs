import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import systemPasskeys from '../../../dist/main/privacy/system-passkeys.js';

import passkeyPage from '../../../dist/shared/passkey-page.js';

const { relyingPartyFor, nativeRequest, readAttestation, pageCredential, requestOrigins } = systemPasskeys;
const { iframeAllows } = passkeyPage;

test('a page may use its own host or a registrable parent domain as relying party, never a public suffix', () => {
  assert.equal(relyingPartyFor('https://github.com', undefined), 'github.com');
  assert.equal(relyingPartyFor('https://login.example.co.uk', 'example.co.uk'), 'example.co.uk');
  assert.equal(relyingPartyFor('https://login.example.com', 'EXAMPLE.com'), 'example.com');
  assert.equal(relyingPartyFor('https://example.co.uk', 'co.uk'), null);
  assert.equal(relyingPartyFor('https://evil.com', 'github.com'), null);
  assert.equal(relyingPartyFor('https://notgithub.com', 'github.com'), null);
  assert.equal(relyingPartyFor('https://github.com', 'login.github.com'), null);
  assert.equal(relyingPartyFor('http://github.com', undefined), null);
  assert.equal(relyingPartyFor('https://192.168.1.1', undefined), null);
  assert.equal(relyingPartyFor('https://github.com', 5), null);
  assert.equal(relyingPartyFor('https://github.com/path', undefined), null);
  assert.equal(relyingPartyFor('http://localhost:8080', undefined), 'localhost');
  assert.equal(relyingPartyFor('http://app.localhost:8080', 'localhost'), null);
});

const b64 = (value) => Buffer.from(value).toString('base64url');

test('creation requests are checked and translated, with the origin from the frame', () => {
  const request = nativeRequest(
    'create',
    {
      rp: { id: 'example.com' },
      user: { id: b64('user-1'), name: 'ana@example.com', displayName: 'Ana' },
      challenge: b64('challenge-bytes-16'),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      excludeCredentials: [{ type: 'public-key', id: b64('old') }],
      authenticatorSelection: { userVerification: 'required' },
    },
    'https://login.example.com',
  );
  assert.equal(request.kind, 'create');
  assert.equal(request.rpId, 'example.com');
  assert.equal(request.origin, 'https://login.example.com');
  assert.equal(request.userVerification, 'required');
  assert.equal(request.userDisplayName, 'Ana');
  assert.deepEqual(request.userId, Buffer.from('user-1'));
  assert.deepEqual(request.exclude, [Buffer.from('old')]);

  const user = { id: b64('u'), name: 'n' };
  const challenge = b64('c');
  assert.equal(
    nativeRequest('create', { rp: { id: 'github.com' }, user, challenge }, 'https://evil.com').name,
    'SecurityError',
  );
  assert.equal(
    nativeRequest('create', { user, challenge, pubKeyCredParams: [{ alg: -36 }] }, 'https://a.com').name,
    'NotSupportedError',
  );
  // Only security keys sign with RS256 or EdDSA, so such a request goes to them alone.
  const rsa = nativeRequest('create', { user, challenge, pubKeyCredParams: [{ alg: -257 }] }, 'https://a.com');
  assert.equal(rsa.attachment, 'cross-platform');
  assert.deepEqual(rsa.algorithms, [-257]);
  assert.equal(
    nativeRequest(
      'create',
      {
        user,
        challenge,
        pubKeyCredParams: [{ alg: -8 }],
        authenticatorSelection: { authenticatorAttachment: 'platform' },
      },
      'https://a.com',
    ).name,
    'NotSupportedError',
  );
  const key = nativeRequest(
    'create',
    {
      user,
      challenge,
      authenticatorSelection: { authenticatorAttachment: 'cross-platform', requireResidentKey: true },
      attestation: 'direct',
    },
    'https://a.com',
  );
  assert.deepEqual([key.attachment, key.residentKey, key.attestation], ['cross-platform', 'required', 'direct']);
  assert.deepEqual(key.algorithms, [-7, -257]);
  const plain = nativeRequest('create', { user, challenge, attestation: 'bogus' }, 'https://a.com');
  assert.deepEqual([plain.attachment, plain.residentKey, plain.attestation], [undefined, 'discouraged', 'none']);
  assert.equal(nativeRequest('create', { user: { name: 'n' }, challenge }, 'https://a.com').name, 'TypeError');
  assert.equal(nativeRequest('create', { user, challenge: 'not base64!' }, 'https://a.com').name, 'TypeError');
  assert.equal(
    nativeRequest('create', { user: { id: b64('x'.repeat(65)), name: 'n' }, challenge }, 'https://a.com').name,
    'TypeError',
  );
});

test('sign-in requests keep only public-key credentials and reject bad ids', () => {
  const request = nativeRequest(
    'get',
    {
      challenge: b64('c'),
      allowCredentials: [
        { type: 'public-key', id: b64('one') },
        { type: 'other', id: b64('skip') },
      ],
    },
    'https://example.com',
  );
  assert.equal(request.rpId, 'example.com');
  assert.equal(request.userVerification, 'preferred');
  assert.deepEqual(request.allow, [Buffer.from('one')]);
  assert.equal(
    nativeRequest('get', { challenge: b64('c'), allowCredentials: [{ type: 'public-key', id: '' }] }, 'https://a.com')
      .name,
    'TypeError',
  );
  assert.equal(nativeRequest('delete', { challenge: b64('c') }, 'https://a.com').name, 'TypeError');
});

test('a same-site frame on another origin names the tab as top origin; a frame on another site is refused', () => {
  assert.deepEqual(requestOrigins('https://shop.com', [], undefined), { origin: 'https://shop.com' });
  assert.deepEqual(requestOrigins('https://shop.com', ['https://pay.shop.com'], 'https://pay.shop.com'), {
    origin: 'https://pay.shop.com',
    topOrigin: 'https://shop.com',
  });
  assert.equal(requestOrigins('https://shop.com', ['https://pay.com'], 'https://pay.com'), null);
  assert.equal(requestOrigins('https://a.github.io', ['https://b.github.io'], 'https://b.github.io'), null);
  assert.deepEqual(requestOrigins('https://shop.com', ['https://shop.com'], 'https://shop.com'), {
    origin: 'https://shop.com',
  });
  assert.equal(requestOrigins('https://shop.com', ['https://pay.com'], 'https://bank.com'), null);
  assert.equal(requestOrigins('https://shop.com', ['https://pay.com'], 5), null);
  const framed = nativeRequest('get', { challenge: b64('c') }, 'https://pay.com', 'https://shop.com');
  assert.equal(framed.rpId, 'pay.com');
  assert.equal(framed.topOrigin, 'https://shop.com');
  assert.equal(nativeRequest('get', { challenge: b64('c') }, 'https://pay.com').topOrigin, undefined);
});

test('an iframe may use passkeys only when its allow attribute grants the feature to its origin', () => {
  const get = 'publickey-credentials-get';
  const origin = 'https://pay.com';
  assert.equal(iframeAllows(null, get, origin), false);
  assert.equal(iframeAllows('camera', get, origin), false);
  assert.equal(iframeAllows(get, get, origin), true);
  assert.equal(iframeAllows(`camera; ${get} *`, get, origin), true);
  assert.equal(iframeAllows(`${get} 'src'`, get, origin), true);
  assert.equal(iframeAllows(`${get} https://pay.com`, get, origin), true);
  assert.equal(iframeAllows(`${get} https://other.com`, get, origin), false);
  assert.equal(iframeAllows(`${get} 'none'`, get, origin), false);
  assert.equal(iframeAllows(get, 'publickey-credentials-create', origin), false);
});

// A minimal CBOR encoder for building attestation objects in the test.
function cbor(value) {
  const head = (major, length) => {
    if (length < 24) return Buffer.from([(major << 5) | length]);
    if (length < 256) return Buffer.from([(major << 5) | 24, length]);
    const out = Buffer.alloc(3);
    out[0] = (major << 5) | 25;
    out.writeUInt16BE(length, 1);
    return out;
  };
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (value instanceof Map)
    return Buffer.concat([head(5, value.size), ...[...value].flatMap(([key, item]) => [cbor(key), cbor(item)])]);
  throw new Error('unsupported');
}

const raw = (value) => Buffer.from(value, 'base64url');
const keys = {
  es256: () => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey,
  eddsa: () => crypto.generateKeyPairSync('ed25519').publicKey,
  rs256: () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey,
};
const coseOf = {
  es256: (jwk) => [
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, raw(jwk.x)],
    [-3, raw(jwk.y)],
  ],
  eddsa: (jwk) => [
    [1, 1],
    [3, -8],
    [-1, 6],
    [-2, raw(jwk.x)],
  ],
  rs256: (jwk) => [
    [1, 3],
    [3, -257],
    [-1, raw(jwk.n)],
    [-2, raw(jwk.e)],
  ],
};

function attestation(withKey = true, kind = 'es256') {
  const publicKey = keys[kind]();
  const credentialId = Buffer.from('credential-id');
  const cose = cbor(new Map(coseOf[kind](publicKey.export({ format: 'jwk' }))));
  const length = Buffer.alloc(2);
  length.writeUInt16BE(credentialId.length);
  const authData = Buffer.concat([
    Buffer.alloc(32, 1),
    Buffer.from([withKey ? 0x45 : 0x05]),
    Buffer.alloc(4),
    ...(withKey ? [Buffer.alloc(16), length, credentialId, cose] : []),
  ]);
  const object = cbor(
    new Map([
      ['fmt', 'none'],
      ['attStmt', new Map()],
      ['authData', authData],
    ]),
  );
  return { object, authData, spki: publicKey.export({ type: 'spki', format: 'der' }) };
}

test('the attestation object yields its authenticator data and the public key as SubjectPublicKeyInfo', () => {
  const { object, authData, spki } = attestation();
  const read = readAttestation(object);
  assert.deepEqual(read.authenticatorData, authData);
  assert.deepEqual(read.publicKey, spki);
  assert.equal(read.algorithm, -7);
  assert.equal(readAttestation(attestation(false).object).publicKey, null);
  assert.throws(() => readAttestation(Buffer.from([0xa0])));
  assert.throws(() => readAttestation(object.subarray(0, 40)));
  for (const [kind, algorithm] of [
    ['eddsa', -8],
    ['rs256', -257],
  ]) {
    const key = attestation(true, kind);
    assert.deepEqual(readAttestation(key.object).publicKey, key.spki, kind);
    assert.equal(readAttestation(key.object).algorithm, algorithm);
  }
});

test('native results become base64url fields for the page', () => {
  const { object, spki } = attestation();
  const created = pageCredential('create', {
    credentialId: Buffer.from('id'),
    clientDataJSON: Buffer.from('{}'),
    attestationObject: object,
    attachment: 'platform',
  }).credential;
  assert.equal(created.id, b64('id'));
  assert.equal(created.publicKey, spki.toString('base64url'));
  assert.deepEqual(created.transports, ['hybrid', 'internal']);
  const signedIn = pageCredential('get', {
    credentialId: Buffer.from('id'),
    clientDataJSON: Buffer.from('{}'),
    authenticatorData: Buffer.from('ad'),
    signature: Buffer.from('sig'),
    attachment: 'cross-platform',
  }).credential;
  assert.equal(signedIn.signature, b64('sig'));
  assert.equal(signedIn.userHandle, null);
  assert.equal(signedIn.authenticatorAttachment, 'cross-platform');
  const securityKey = pageCredential('create', {
    credentialId: Buffer.from('id'),
    clientDataJSON: Buffer.from('{}'),
    attestationObject: object,
    attachment: 'cross-platform',
    transports: 'usb,nfc,weird',
  }).credential;
  assert.deepEqual(securityKey.transports, ['usb', 'nfc']);
});
