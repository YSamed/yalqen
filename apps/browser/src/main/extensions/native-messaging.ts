import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, posix, win32 } from 'node:path';

export const NATIVE_HOST_NOT_FOUND = 'Specified native messaging host not found.';
export const NATIVE_HOST_FORBIDDEN = 'Access to the specified native messaging host is forbidden.';
export const NATIVE_HOST_EXITED = 'Native host has exited.';
export const NATIVE_HOST_ERROR = 'Error when communicating with the native messaging host.';

// Chrome's limits: 1 MB from the host, 64 MiB to it.
const MAX_FROM_HOST = 1024 * 1024;
const MAX_TO_HOST = 64 * 1024 * 1024;
const HOST_NAME = /^[a-z0-9_]+(\.[a-z0-9_]+)*$/;

// Hosts such as KeePassXC register only with the browsers they know, so Yalqen reads theirs.
const BROWSER_DIRS: Record<string, { user: string[]; system: string[] }> = {
  darwin: {
    user: [
      'Library/Application Support/Google/Chrome',
      'Library/Application Support/Chromium',
      'Library/Application Support/BraveSoftware/Brave-Browser',
      'Library/Application Support/Microsoft Edge',
      'Library/Application Support/Vivaldi',
    ].map((dir) => `${dir}/NativeMessagingHosts`),
    system: [
      '/Library/Google/Chrome/NativeMessagingHosts',
      '/Library/Application Support/Chromium/NativeMessagingHosts',
    ],
  },
  linux: {
    user: ['google-chrome', 'chromium', 'BraveSoftware/Brave-Browser', 'microsoft-edge', 'vivaldi'].map(
      (dir) => `.config/${dir}/NativeMessagingHosts`,
    ),
    system: ['/etc/opt/chrome/native-messaging-hosts', '/etc/chromium/native-messaging-hosts'],
  },
};

const REGISTRY_KEYS = ['Google\\Chrome', 'Chromium', 'BraveSoftware\\Brave-Browser', 'Microsoft\\Edge'].flatMap(
  (browser) => ['HKCU', 'HKLM'].map((root) => `${root}\\Software\\${browser}\\NativeMessagingHosts`),
);

export interface NativeHost {
  path: string;
  origin: string;
}

export function manifestCandidates(name: string, platform: string, home: string, userData: string): string[] {
  const { join } = platform === 'win32' ? win32 : posix;
  const dirs = BROWSER_DIRS[platform];
  const own = join(userData, 'NativeMessagingHosts');
  if (!dirs) return [join(own, `${name}.json`)];
  return [own, ...dirs.user.map((dir) => join(home, dir)), ...dirs.system].map((dir) => join(dir, `${name}.json`));
}

function registryManifest(key: string): Promise<string | null> {
  return new Promise((done) => {
    execFile('reg', ['query', key, '/ve'], { windowsHide: true }, (error, stdout) => {
      const match = error ? null : /REG_(?:EXPAND_)?SZ\s+(.+)$/m.exec(stdout);
      done(match ? match[1]!.trim() : null);
    });
  });
}

export function hostFromManifest(
  raw: string,
  manifestPath: string,
  name: string,
  extensionId: string,
  platform: string = process.platform,
): NativeHost {
  const manifest = JSON.parse(raw) as { name?: unknown; path?: unknown; type?: unknown; allowed_origins?: unknown };
  const origin = `chrome-extension://${extensionId}/`;
  if (manifest.name !== name || manifest.type !== 'stdio' || typeof manifest.path !== 'string')
    throw new Error(NATIVE_HOST_NOT_FOUND);
  if (!Array.isArray(manifest.allowed_origins) || !manifest.allowed_origins.includes(origin))
    throw new Error(NATIVE_HOST_FORBIDDEN);
  const paths = platform === 'win32' ? win32 : posix;
  if (paths.isAbsolute(manifest.path)) return { path: manifest.path, origin };
  // Only Windows manifests may name a path relative to the manifest file.
  if (platform !== 'win32' || manifest.path === '') throw new Error(NATIVE_HOST_NOT_FOUND);
  return { path: paths.resolve(paths.dirname(manifestPath), manifest.path), origin };
}

export async function findNativeHost(
  name: string,
  extensionId: string,
  userData: string,
  platform: string = process.platform,
): Promise<NativeHost> {
  if (!HOST_NAME.test(name)) throw new Error(NATIVE_HOST_NOT_FOUND);
  const candidates =
    platform === 'win32'
      ? [
          join(userData, 'NativeMessagingHosts', `${name}.json`),
          ...(await Promise.all(REGISTRY_KEYS.map((key) => registryManifest(`${key}\\${name}`)))).filter(
            (path): path is string => path !== null,
          ),
        ]
      : manifestCandidates(name, platform, homedir(), userData);
  for (const manifestPath of candidates) {
    const raw = await readFile(manifestPath, 'utf8').catch(() => null);
    if (raw === null) continue;
    try {
      return hostFromManifest(raw, manifestPath, name, extensionId, platform);
    } catch (error) {
      if ((error as Error).message === NATIVE_HOST_FORBIDDEN) throw error;
    }
  }
  throw new Error(NATIVE_HOST_NOT_FOUND);
}

export function encodeNativeMessage(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message) ?? 'null', 'utf8');
  if (body.length > MAX_TO_HOST) throw new Error('Message exceeds maximum allowed size.');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}

export function nativeMessageReader(onMessage: (message: unknown) => void): (chunk: Buffer) => void {
  let pending = Buffer.alloc(0);
  return (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const length = pending.readUInt32LE(0);
      if (length > MAX_FROM_HOST) throw new Error(NATIVE_HOST_ERROR);
      if (pending.length < 4 + length) return;
      const body = pending.subarray(4, 4 + length).toString('utf8');
      pending = pending.subarray(4 + length);
      onMessage(JSON.parse(body));
    }
  };
}

export function launchNativeHost({ path, origin }: NativeHost, platform: string = process.platform): ChildProcess {
  const args = platform === 'win32' ? [origin, '--parent-window=0'] : [origin];
  const script = platform === 'win32' && /\.(bat|cmd)$/i.test(path);
  return script
    ? spawn('cmd.exe', ['/d', '/s', '/c', `"${path}" ${args.join(' ')}`], {
        windowsHide: true,
        windowsVerbatimArguments: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      })
    : spawn(path, args, { cwd: dirname(path), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
}

export interface NativePortOwner {
  key: string;
  message(portId: number, message: unknown): void;
  disconnect(portId: number, error: string | null): void;
  hold?(): () => void;
}

interface NativePort {
  extensionId: string;
  owner: NativePortOwner;
  child: ChildProcess | null;
  queue: unknown[];
  release: () => void;
  closed: boolean;
}

export class NativeMessaging {
  private nextId = 1;
  private readonly ports = new Map<number, NativePort>();

  constructor(
    private readonly find: (name: string, extensionId: string) => Promise<NativeHost>,
    private readonly launch: (host: NativeHost) => ChildProcess = launchNativeHost,
  ) {}

  connect(extensionId: string, name: string, owner: NativePortOwner): number {
    const id = this.nextId++;
    const port: NativePort = {
      extensionId,
      owner,
      child: null,
      queue: [],
      release: owner.hold?.() ?? (() => {}),
      closed: false,
    };
    this.ports.set(id, port);
    this.find(name, extensionId).then(
      (host) => {
        if (port.closed) return;
        const child = this.launch(host);
        port.child = child;
        const read = nativeMessageReader((message) => {
          if (!port.closed) owner.message(id, message);
        });
        child.stdout!.on('data', (chunk: Buffer) => {
          try {
            read(chunk);
          } catch {
            this.close(id, NATIVE_HOST_ERROR);
          }
        });
        child.stdin!.on('error', () => this.close(id, NATIVE_HOST_EXITED));
        child.once('error', () => this.close(id, NATIVE_HOST_NOT_FOUND));
        child.once('exit', () => this.close(id, NATIVE_HOST_EXITED));
        for (const message of port.queue.splice(0)) this.post(id, message, owner.key);
      },
      (error: Error) => this.close(id, error.message),
    );
    return id;
  }

  post(id: number, message: unknown, ownerKey: string): void {
    const port = this.ports.get(id);
    if (!port || port.owner.key !== ownerKey) throw new Error('Attempting to use a disconnected port object');
    if (!port.child) {
      port.queue.push(message);
      return;
    }
    port.child.stdin!.write(encodeNativeMessage(message));
  }

  disconnect(id: number, ownerKey: string): void {
    if (this.ports.get(id)?.owner.key === ownerKey) this.close(id, null);
  }

  disconnectWhere(matches: (extensionId: string, ownerKey: string) => boolean): void {
    for (const [id, port] of this.ports) if (matches(port.extensionId, port.owner.key)) this.close(id, null);
  }

  sendOnce(extensionId: string, name: string, message: unknown): Promise<unknown> {
    return new Promise((done, fail) => {
      let answered = false;
      const key = `once:${this.nextId}`;
      const id = this.connect(extensionId, name, {
        key,
        message: (portId, reply) => {
          answered = true;
          done(reply);
          this.disconnect(portId, key);
        },
        disconnect: (_portId, error) => {
          if (!answered) fail(new Error(error ?? NATIVE_HOST_EXITED));
        },
      });
      this.post(id, message, key);
    });
  }

  private close(id: number, error: string | null, tell = error !== null): void {
    const port = this.ports.get(id);
    if (!port || port.closed) return;
    port.closed = true;
    this.ports.delete(id);
    port.release();
    port.child?.stdin?.end();
    if (port.child && port.child.exitCode === null) port.child.kill();
    if (tell) port.owner.disconnect(id, error);
  }
}
