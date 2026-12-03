import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

assert.equal(process.platform, 'linux', 'Run the packaged update test on Linux');
assert.equal(process.arch, 'x64', 'The published AppImages target x64');
assert.ok(
  process.argv[2] && process.argv[3],
  'Usage: node scripts/test-linux-update.mjs OLD.AppImage NEW.AppImage [results-directory]',
);
const older = path.resolve(process.argv[2]);
const newer = path.resolve(process.argv[3]);
const output = path.resolve(process.argv[4] ?? 'build/linux-update-results');
const expectedVersion = path.basename(newer).match(/^Yalqen-(\d+\.\d+\.\d+)-x64\.AppImage$/)?.[1];
const initialVersion = path.basename(older).match(/^Yalqen-(\d+\.\d+\.\d+)-x64\.AppImage$/)?.[1];
assert.ok(expectedVersion, 'The newer image must retain its official versioned filename');
assert.ok(initialVersion, 'The older image must retain its official versioned filename');
const digest = async (file) =>
  createHash('sha256')
    .update(await fs.readFile(file))
    .digest('hex');
const expectedDigest = await digest(newer);
assert.notEqual(await digest(older), expectedDigest, 'Use two different releases');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'yalqen-update-'));
await fs.mkdir(output, { recursive: true });
const report = {
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  sourceCommit: process.env.GITHUB_SHA ?? null,
  candidate: process.env.YALQEN_UPDATE_CANDIDATE === '1',
  olderDigest: await digest(older),
  runtime: process.env.YALQEN_UPDATE_EXTRACT === '1' ? 'extract-and-run' : 'fuse',
  older: path.basename(older),
  newer: path.basename(newer),
  expectedDigest,
  scenarios: [],
};

async function until(label, action, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await action();
    if (result) return result;
    await delay(500);
  }
  throw new Error(`Timed out: ${label}`);
}

const launches = new Map();

async function processes(home) {
  const roots = new Set(launches.get(home) ?? []);
  try {
    const lock = await fs.readlink(path.join(home, 'config/yalqen-electron-prototype/SingletonLock'));
    roots.add(Number(lock.match(/-(\d+)$/)?.[1]));
  } catch {}
  const entries = await fs.readdir('/proc');
  const found = await Promise.all(
    entries
      .filter((entry) => /^\d+$/.test(entry))
      .map(async (pid) => {
        try {
          const [status, command] = await Promise.all([
            fs.readFile(`/proc/${pid}/status`, 'utf8'),
            fs.readFile(`/proc/${pid}/cmdline`, 'utf8'),
          ]);
          let owned = false;
          try {
            const environment = await fs.readFile(`/proc/${pid}/environ`, 'utf8');
            owned = environment.split('\0').includes(`XDG_CONFIG_HOME=${home}/config`);
          } catch {}
          return { pid: Number(pid), parent: Number(status.match(/^PPid:\s+(\d+)/m)[1]), owned, status, command };
        } catch {
          return null;
        }
      }),
  );
  const all = found.filter(Boolean);
  const owned = new Set(
    all
      .filter((entry) => entry.owned || (roots.has(entry.pid) && entry.command.includes('yalqen')))
      .map(({ pid }) => pid),
  );
  let count;
  do {
    count = owned.size;
    for (const entry of all) if (owned.has(entry.parent)) owned.add(entry.pid);
  } while (owned.size !== count);
  return all.filter(({ pid }) => owned.has(pid));
}

async function stop(home) {
  for (const entry of await processes(home)) {
    try {
      process.kill(entry.pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  await until('test processes stop', async () => (await processes(home)).length === 0);
}

async function sandbox(home, previous = new Set()) {
  const renderers = (await processes(home)).filter(
    (entry) => entry.command.includes('--type=renderer') && !previous.has(entry.pid),
  );
  if (renderers.length < 2) return null;
  for (const entry of renderers) assert.doesNotMatch(entry.command, /--no-sandbox/);
  // A renderer is visible in /proc shortly before it enters its sandbox, so the caller polls again.
  const sandboxed = renderers.every(
    ({ status }) => /^NoNewPrivs:\s+1$/m.test(status) && /^Seccomp:\s+2$/m.test(status),
  );
  return sandboxed ? renderers.map(({ pid }) => pid) : null;
}

function killGroup(child) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

async function rejectsUnsandboxed(image, home) {
  const child = spawn(image, ['--no-sandbox'], {
    detached: true,
    env: {
      ...process.env,
      APPIMAGE_EXTRACT_AND_RUN: process.env.YALQEN_UPDATE_EXTRACT === '1' ? '1' : undefined,
      XDG_CONFIG_HOME: `${home}/config`,
      XDG_CACHE_HOME: `${home}/cache`,
      ELECTRON_RUN_AS_NODE: undefined,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let log = '';
  child.stderr.on('data', (data) => (log += data));
  try {
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Unsandboxed launch did not exit')), 30_000);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    assert.equal(code, 1, log);
    assert.match(log, /Yalqen requires the Chromium sandbox/);
  } finally {
    killGroup(child);
  }
}

async function launch(image, home, log) {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  const child = spawn(image, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], {
    detached: true,
    env: {
      ...process.env,
      APPIMAGE_EXTRACT_AND_RUN: process.env.YALQEN_UPDATE_EXTRACT === '1' ? '1' : undefined,
      XDG_CONFIG_HOME: `${home}/config`,
      XDG_CACHE_HOME: `${home}/cache`,
      ELECTRON_RUN_AS_NODE: undefined,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (child.pid) {
    const roots = launches.get(home) ?? new Set();
    roots.add(child.pid);
    launches.set(home, roots);
  }
  child.stdout.on('data', (data) => log.push(data.toString()));
  child.stderr.on('data', (data) => log.push(data.toString()));
  let failure;
  child.once('error', (error) => {
    failure = error;
  });
  child.once('exit', (code, signal) => {
    failure = new Error(`AppImage exited: ${code ?? signal}`);
  });
  const target = await until('packaged browser debugging endpoint', async () => {
    if (failure) throw failure;
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      // The browser's own interface is also a yalqen:// page, but only tabs can open the settings.
      return targets.find((entry) => entry.type === 'page' && /^yalqen:\/\/(?!interface\/)/.test(entry.url));
    } catch {
      return null;
    }
  });
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  ws.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  });
  ws.addEventListener('close', () => {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error('Debugging connection closed'));
    }
    pending.clear();
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Debugging command timed out: ${method}`));
      }, 15_000);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await send('Page.navigate', { url: 'yalqen://settings/' });
  await until('settings preload', () => evaluate('typeof window.yalqenSettings === "object"'));
  return { evaluate, close: () => ws.close(), child };
}

try {
  const scenarios = [
    { name: 'original', directory: 'original', filename: path.basename(older) },
    { name: 'moved', directory: 'Moved applications', filename: path.basename(older) },
    { name: 'renamed', directory: 'renamed', filename: 'My browser.AppImage' },
  ];
  for (const scenario of scenarios) {
    if (process.env.YALQEN_UPDATE_SCENARIO && process.env.YALQEN_UPDATE_SCENARIO !== scenario.name) continue;
    const home = path.join(root, scenario.name, 'profile');
    const initial = path.join(root, scenario.name, 'download', path.basename(older));
    const image = path.join(root, scenario.name, scenario.directory, scenario.filename);
    await fs.mkdir(path.dirname(initial), { recursive: true });
    await fs.mkdir(path.dirname(image), { recursive: true });
    await fs.copyFile(older, initial);
    await fs.chmod(initial, 0o755);
    await fs.rename(initial, image);
    const result = { name: scenario.name, image, states: [] };
    report.scenarios.push(result);
    const log = [];
    let client;
    try {
      client = await launch(image, home, log);
      const before = await client.evaluate('window.yalqenSettings.get()');
      result.beforeVersion = before.version;
      assert.equal(before.version, initialVersion);
      assert.equal(before.values.autoUpdate, true, 'Keep the automatic startup check enabled');
      await client.evaluate('window.yalqenSettings.update({theme: "light", confirmQuit: false})');
      result.beforeRenderers = await until('old release sandbox', () => sandbox(home));
      await until(
        'automatic update download',
        async () => {
          const { update } = await client.evaluate('window.yalqenSettings.get()');
          if (JSON.stringify(update) !== JSON.stringify(result.states.at(-1))) {
            result.states.push(update);
            console.log(`${scenario.name}: ${JSON.stringify(update)}`);
          }
          assert.notEqual(update.state, 'failed', log.join(''));
          assert.notEqual(update.state, 'up-to-date', 'The supplied older release must have an available update');
          if (update.state !== 'ready') return false;
          assert.equal(update.version, expectedVersion, 'The upstream latest release changed; select fresh inputs');
          return true;
        },
        240_000,
      );
      const oldPids = new Set((await processes(home)).map(({ pid }) => pid));
      await client.evaluate('window.yalqenSettings.installUpdate()').catch((error) => {
        if (!/Debugging connection closed/.test(error.message)) throw error;
      });
      client.close();
      client = null;
      const destination = /\d+\.\d+\.\d+/.test(scenario.filename)
        ? path.join(path.dirname(image), path.basename(newer))
        : image;
      await until('installed AppImage digest', async () => {
        try {
          return (await digest(destination)) === expectedDigest;
        } catch (error) {
          if (error.code === 'ENOENT') return false;
          throw error;
        }
      });
      result.installedDigest = await digest(destination);
      try {
        result.restartedRenderers = await until(
          'updated release automatically relaunches with its sandbox',
          () => sandbox(home, oldPids),
          20_000,
        );
      } catch (error) {
        result.relaunchError = error.message;
        result.remainingProcesses = (await processes(home)).map(({ pid, parent, command }) => ({
          pid,
          parent,
          command,
        }));
      }
      await stop(home);
      client = await launch(destination, home, log);
      const after = await client.evaluate('window.yalqenSettings.get()');
      assert.equal(after.version, expectedVersion);
      assert.equal(after.values.theme, 'light', 'An update must preserve user settings');
      result.afterVersion = after.version;
      result.settingsPreserved = true;
      result.afterRenderers = await until('installed release sandbox', () => sandbox(home));
      result.destination = destination;
      client.close();
      client = null;
      await stop(home);
      await rejectsUnsandboxed(destination, home);
      result.unsandboxedLaunchRejected = true;
      assert.equal(result.relaunchError, undefined, result.relaunchError);
      result.status = 'passed';
      console.log(
        `PASS ${scenario.name}: ${before.version} -> ${after.version}; installed digest, settings and sandbox verified`,
      );
    } catch (error) {
      result.status = 'failed';
      result.processes = (await processes(home)).map(({ pid, parent, command }) => ({ pid, parent, command }));
      result.error = error.stack;
      throw error;
    } finally {
      client?.close();
      await fs.writeFile(path.join(output, `${scenario.name}.log`), log.join(''));
      await fs.writeFile(path.join(output, 'results.json'), `${JSON.stringify(report, null, 2)}\n`);
      await stop(home);
    }
  }
  assert.ok(report.scenarios.length, 'No scenario selected');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
