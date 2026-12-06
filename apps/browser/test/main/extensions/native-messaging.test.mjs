import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import nativeMessaging from '../../../dist/main/extensions/native-messaging.js';

const {
  NATIVE_HOST_EXITED,
  NATIVE_HOST_FORBIDDEN,
  NATIVE_HOST_NOT_FOUND,
  NativeMessaging,
  encodeNativeMessage,
  findNativeHost,
  hostFromManifest,
  manifestCandidates,
  nativeMessageReader,
} = nativeMessaging;
const ID = 'a'.repeat(32);
const ORIGIN = `chrome-extension://${ID}/`;

test('messages survive framing split across chunks', () => {
  const received = [];
  const read = nativeMessageReader((message) => received.push(message));
  const bytes = Buffer.concat([encodeNativeMessage({ action: 'ping', text: 'ş' }), encodeNativeMessage([1, 2])]);
  for (let i = 0; i < bytes.length; i += 3) read(bytes.subarray(i, i + 3));
  assert.deepEqual(received, [{ action: 'ping', text: 'ş' }, [1, 2]]);
});

test('a host message over 1 MB is refused', () => {
  const header = Buffer.alloc(4);
  header.writeUInt32LE(1024 * 1024 + 1);
  assert.throws(() => nativeMessageReader(() => {})(header));
});

test('the host manifest must allow the extension origin', () => {
  const name = 'org.keepassxc.keepassxc_browser';
  const manifest = (origins) => JSON.stringify({ name, type: 'stdio', path: '/hosts/proxy', allowed_origins: origins });
  const host = hostFromManifest(manifest([ORIGIN]), '/hosts/x.json', name, ID, 'darwin');
  assert.deepEqual(host, { path: '/hosts/proxy', origin: ORIGIN });
  assert.throws(() => hostFromManifest(manifest(['chrome-extension://other/']), '/x.json', name, ID, 'darwin'), {
    message: NATIVE_HOST_FORBIDDEN,
  });
  assert.throws(() => hostFromManifest(manifest([ORIGIN]), '/x.json', 'other.name', ID, 'darwin'), {
    message: NATIVE_HOST_NOT_FOUND,
  });
});

test('only Windows host manifests can use paths relative to the manifest', () => {
  const manifest = JSON.stringify({ name: 'a.b', type: 'stdio', path: 'proxy.exe', allowed_origins: [ORIGIN] });
  assert.deepEqual(hostFromManifest(manifest, 'C:\\hosts\\a.b.json', 'a.b', ID, 'win32'), {
    path: 'C:\\hosts\\proxy.exe',
    origin: ORIGIN,
  });
  for (const platform of ['darwin', 'linux']) {
    assert.throws(() => hostFromManifest(manifest, '/hosts/a.b.json', 'a.b', ID, platform), {
      message: NATIVE_HOST_NOT_FOUND,
    });
  }
});

test('Yalqen reads its own folder before the Chrome folders on macOS', () => {
  const [own, chrome] = manifestCandidates('a.b', 'darwin', '/Users/me', '/data');
  assert.equal(own, '/data/NativeMessagingHosts/a.b.json');
  assert.equal(chrome, '/Users/me/Library/Application Support/Google/Chrome/NativeMessagingHosts/a.b.json');
});

test('a name with path characters is not looked up', async () => {
  await assert.rejects(findNativeHost('../evil', ID, '/nowhere', 'darwin'), { message: NATIVE_HOST_NOT_FOUND });
});

test('a port talks to a real host process', { skip: process.platform === 'win32' }, async () => {
  const userData = await mkdtemp(join(tmpdir(), 'yalqen-native-'));
  await mkdir(join(userData, 'NativeMessagingHosts'));
  const script = join(userData, 'echo-host.mjs');
  await writeFile(
    script,
    `#!${process.execPath}
let pending = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= 4 && pending.length >= 4 + pending.readUInt32LE(0)) {
    const length = pending.readUInt32LE(0);
    const message = JSON.parse(pending.subarray(4, 4 + length).toString());
    pending = pending.subarray(4 + length);
    if (message.quit) process.exit(0);
    const body = Buffer.from(JSON.stringify({ echo: message, origin: process.argv[2] }));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([header, body]));
  }
});
`,
  );
  await chmod(script, 0o755);
  await writeFile(
    join(userData, 'NativeMessagingHosts', 'test.echo.json'),
    JSON.stringify({ name: 'test.echo', type: 'stdio', path: script, allowed_origins: [ORIGIN] }),
  );
  const hosts = new NativeMessaging((name, extensionId) => findNativeHost(name, extensionId, userData));

  assert.deepEqual(await hosts.sendOnce(ID, 'test.echo', { hello: 1 }), { echo: { hello: 1 }, origin: ORIGIN });

  const events = [];
  let held = 0;
  const closed = new Promise((done) => {
    const owner = {
      key: 'worker:1',
      message: (_id, message) => events.push(message),
      disconnect: (_id, error) => done(error),
      hold: () => {
        held++;
        return () => held--;
      },
    };
    const id = hosts.connect(ID, 'test.echo', owner);
    hosts.post(id, { n: 1 }, 'worker:1');
    assert.throws(() => hosts.post(id, { n: 2 }, 'contents:9'));
    setTimeout(() => hosts.post(id, { quit: true }, 'worker:1'), 300);
  });
  assert.equal(await closed, NATIVE_HOST_EXITED);
  assert.deepEqual(events, [{ echo: { n: 1 }, origin: ORIGIN }]);
  assert.equal(held, 0);

  await assert.rejects(hosts.sendOnce(ID, 'missing.host', {}), { message: NATIVE_HOST_NOT_FOUND });
});
