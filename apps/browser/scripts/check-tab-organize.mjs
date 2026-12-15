import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Runs tab organizing end to end in the real app: a throwaway profile, a window that draws but is never seen.
const require = createRequire(import.meta.url);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const driver = fileURLToPath(new URL('check-tab-organize-driver.mjs', import.meta.url));
const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-organize-check-'));

const child = spawn(require('electron'), [driver], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, YALQEN_CHECK_APPDATA: appData },
});
const timer = setTimeout(() => {
  // CI once hung here after every check had passed; the stacks show where.
  if (process.platform === 'darwin') spawnSync('sample', [String(child.pid), '2'], { stdio: 'inherit' });
  child.kill('SIGKILL');
}, 60_000);
child.on('exit', (code, signal) => {
  clearTimeout(timer);
  try {
    if (signal) throw new Error(`the app stopped with ${signal}`);
    if (code === 0) checkStayedLocal();
    process.exitCode = code ?? 1;
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
});

// Net log addresses come as full URLs ("http://localhost:80/a"), scheme and host ("https://a.com") or host and port.
const hostOf = (address) =>
  /^[a-z][\w+.-]*:\/\//i.test(address) ? new URL(address).hostname : address.replace(/:\d+$/, '');

function checkStayedLocal() {
  const log = JSON.parse(fs.readFileSync(path.join(appData, 'net-log.json'), 'utf8'));
  const names = Object.fromEntries(Object.entries(log.constants.logEventTypes).map(([name, id]) => [id, name]));
  const hosts = JSON.parse(fs.readFileSync(path.join(appData, 'node-hosts.json'), 'utf8'));
  for (const { type, params = {} } of log.events) {
    const address = {
      URL_REQUEST_START_JOB: params.url,
      HOST_RESOLVER_MANAGER_REQUEST: params.host,
      TCP_CONNECT_ATTEMPT: params.address,
      QUIC_SESSION: params.host,
      // UDP_CONNECT is left out: Chromium only binds a UDP socket to probe IPv6 reachability and sends nothing.
    }[names[type]];
    if (address) hosts.push(hostOf(address));
  }
  const outside = [...new Set(hosts)].filter((host) => host && !LOCAL_HOSTS.has(host.replace(/^\[|\]$/g, '')));
  if (outside.length > 0) throw new Error(`the app reached outside hosts: ${outside.join(', ')}`);
  if (hosts.length === 0) throw new Error('the net log recorded no connection at all');
  console.log(`PASS: all ${hosts.length} connections stayed on this machine`);
}
