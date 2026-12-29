import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';
import proxy from '../../../dist/main/privacy/proxy.js';

const { ProxyControl, ProxySwitch, probeProxy, proxyConfig, webRtcPolicy } = proxy;

const OFF = { enabled: false, scheme: 'socks5', host: '127.0.0.1', port: 1080 };
const ON = { ...OFF, enabled: true };

function fakeSession() {
  const configs = [];
  return { configs, setProxy: async (config) => void configs.push(config) };
}

function fakeContents(destroyed = false) {
  const policies = [];
  return { policies, isDestroyed: () => destroyed, setWebRTCIPHandlingPolicy: (policy) => void policies.push(policy) };
}

function fakeCommandLine(launch = null) {
  const switches = new Map(launch ? [['proxy-server', launch]] : []);
  return {
    switches,
    hasSwitch: (name) => switches.has(name),
    getSwitchValue: (name) => switches.get(name) ?? '',
    appendSwitch: (name, value = '') => void switches.set(name, value),
    removeSwitch: (name) => void switches.delete(name),
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
}

test('an active proxy is the only route, otherwise the system settings apply', () => {
  assert.deepEqual(proxyConfig(ON), { mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1080' });
  assert.deepEqual(proxyConfig({ ...ON, scheme: 'https', host: '[::1]', port: 8443 }), {
    mode: 'fixed_servers',
    proxyRules: 'https://[::1]:8443',
  });
  assert.doesNotMatch(proxyConfig(ON).proxyRules, /direct/);
  assert.deepEqual(proxyConfig(OFF), { mode: 'system' });
  assert.deepEqual(proxyConfig({ ...ON, host: '' }), { mode: 'system' });
  assert.deepEqual(proxyConfig(OFF, 'http://launch.test:80'), {
    mode: 'fixed_servers',
    proxyRules: 'http://launch.test:80',
  });
  assert.deepEqual(proxyConfig(ON, 'http://launch.test:80').proxyRules, 'socks5://127.0.0.1:1080');
});

test('the start-up switch follows the setting and gives a launch proxy back when it is off', () => {
  const commandLine = fakeCommandLine();
  const proxySwitch = new ProxySwitch(commandLine);
  proxySwitch.set(proxyConfig(ON));
  assert.equal(commandLine.switches.get('proxy-server'), 'socks5://127.0.0.1:1080');
  proxySwitch.set(null);
  assert.equal(commandLine.hasSwitch('proxy-server'), false);

  const launched = fakeCommandLine('http://launch.test:80');
  const own = new ProxySwitch(launched);
  assert.equal(own.launchServer, 'http://launch.test:80');
  own.set(proxyConfig(ON));
  own.set(null);
  assert.equal(launched.switches.get('proxy-server'), 'http://launch.test:80');
});

test('the start-up switches carry a script and a bypass list, and only for the route in use', () => {
  const commandLine = fakeCommandLine('http://launch.test:80');
  const switches = () => Object.fromEntries([...commandLine.switches].filter(([name]) => name.startsWith('proxy-')));
  const proxySwitch = new ProxySwitch(commandLine);
  proxySwitch.set({ mode: 'fixed_servers', proxyRules: 'https://vpn.test:443', proxyBypassRules: '<local>' });
  assert.deepEqual(switches(), {
    'proxy-server': 'https://vpn.test:443',
    'proxy-bypass-list': '<local>',
  });
  proxySwitch.set({ mode: 'pac_script', pacScript: 'data:,x' });
  assert.deepEqual(switches(), { 'proxy-pac-url': 'data:,x' });
  proxySwitch.set(null);
  assert.deepEqual(switches(), { 'proxy-server': 'http://launch.test:80' });
});

test('pages look up no hosts early while a proxy is in use, and other page settings stay', () => {
  const commandLine = fakeCommandLine();
  commandLine.appendSwitch('blink-settings', 'other=1');
  const settings = () => commandLine.getSwitchValue('blink-settings');
  const proxySwitch = new ProxySwitch(commandLine);
  proxySwitch.set(proxyConfig(ON));
  proxySwitch.set({ mode: 'pac_script', pacScript: 'data:,x' });
  assert.equal(settings(), 'other=1,dnsPrefetchingEnabled=false');
  proxySwitch.set({ mode: 'direct' });
  assert.equal(settings(), 'other=1');
  proxySwitch.expect(true);
  assert.equal(settings(), 'other=1,dnsPrefetchingEnabled=false', 'nor once an extension could connect');
  proxySwitch.expect(false);
  assert.equal(settings(), 'other=1');
  proxySwitch.set(proxyConfig(ON));
  proxySwitch.set(null);
  assert.equal(settings(), 'other=1');
});

test('the route an extension left behind is in use from the first session on', async () => {
  const route = { mode: 'fixed_servers', proxyRules: 'https://vpn.test:443' };
  const page = fakeContents();
  const control = new ProxyControl(OFF, { contents: () => [page], extension: route });
  const session = fakeSession();
  control.addSession(session);
  assert.deepEqual(session.configs, [route]);
  assert.deepEqual(page.policies, ['disable_non_proxied_udp']);

  control.apply(ON);
  assert.deepEqual(session.configs.at(-1), proxyConfig(ON), 'the setting of the user comes first');
  control.apply(OFF);
  assert.deepEqual(session.configs.at(-1), route);
  await control.applyExtension(null);
  assert.deepEqual(session.configs.at(-1), { mode: 'system' });
  assert.equal(page.policies.at(-1), 'default');
});

test('WebRTC may only use the proxy while it is on', () => {
  assert.equal(webRtcPolicy(ON), 'disable_non_proxied_udp');
  assert.equal(webRtcPolicy(OFF), 'default');
});

test('sessions and pages get the proxy when added and whenever it changes', async () => {
  const before = fakeContents();
  const closed = fakeContents(true);
  const pages = [before, closed];
  const control = new ProxyControl(OFF, { contents: () => pages, probe: async () => true });
  assert.deepEqual(before.policies, ['default']);
  assert.deepEqual(closed.policies, []);

  const daily = fakeSession();
  control.addSession(daily);
  assert.deepEqual(daily.configs, [], 'a session made while it is off is left as it started');

  control.apply({ ...OFF, host: '10.0.0.1' });
  assert.deepEqual(daily.configs, [], 'editing the address while it is off changes no route');

  control.apply(ON);
  const later = fakeSession();
  control.addSession(later);
  control.addSession(later);
  const page = fakeContents();
  control.addContents(page);
  pages.push(page);
  assert.deepEqual(daily.configs.at(-1), { mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1080' });
  assert.deepEqual(
    later.configs,
    [{ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1080' }],
    'a session is set up once',
  );
  assert.deepEqual(before.policies, ['default', 'disable_non_proxied_udp']);
  assert.deepEqual(page.policies, ['disable_non_proxied_udp']);

  control.apply({ ...ON });
  assert.equal(daily.configs.length, 1, 'the same setting changes nothing');

  control.apply(OFF);
  assert.deepEqual(daily.configs.at(-1), { mode: 'system' });
  assert.deepEqual(later.configs.at(-1), { mode: 'system' });
  assert.equal(page.policies.at(-1), 'default');
});

test('a change moves the start-up switch before the open sessions', () => {
  const commandLine = fakeCommandLine();
  const order = [];
  const target = { setProxy: async () => void order.push(`session:${commandLine.getSwitchValue('proxy-server')}`) };
  const control = new ProxyControl(OFF, {
    contents: () => [],
    proxySwitch: new ProxySwitch(commandLine),
    probe: async () => true,
  });
  control.addSession(target);
  control.apply(ON);
  assert.deepEqual(order, ['session:socks5://127.0.0.1:1080']);
  control.apply(OFF);
  assert.equal(commandLine.hasSwitch('proxy-server'), false);
});

test('open connections are closed once a proxy route is in place, so none keep going direct', async () => {
  const events = [];
  const session = {
    setProxy: async (config) => void events.push(`proxy:${config.mode}`),
    closeAllConnections: async () => void events.push('close'),
  };
  const app = { setProxy: async (config) => void events.push(`app:${config.mode}`) };
  const control = new ProxyControl(OFF, { contents: () => [], probe: async () => true });
  control.addSession(session);
  control.addSession(app);

  control.apply(ON);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['proxy:fixed_servers', 'app:fixed_servers', 'close'], 'closed after the new route');

  events.length = 0;
  control.apply({ ...ON, port: 1081 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['proxy:fixed_servers', 'app:fixed_servers', 'close'], 'a new server closes them too');

  events.length = 0;
  control.apply(OFF);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['proxy:system', 'app:system'], 'turning it off leaves open connections alone');
});

test('an extension that only changes servers keeps open connections, any other change closes them', async () => {
  let closed = 0;
  const control = new ProxyControl(OFF, { contents: () => [], probe: async () => true });
  control.addSession({ setProxy: async () => {}, closeAllConnections: async () => void closed++ });
  const closes = async (config) => {
    closed = 0;
    await control.applyExtension(config);
    return closed === 1;
  };
  const server = (proxyRules, proxyBypassRules = 'a.test') => ({ mode: 'fixed_servers', proxyRules, proxyBypassRules });

  assert.equal(await closes(server('https://one.test:1')), true, 'from no proxy');
  assert.equal(await closes(server('https://two.test:1')), false, 'to another server');
  assert.equal(await closes(server('https://two.test:1', 'b.test')), true, 'other exceptions');
  assert.equal(await closes(server('http=one.test:1', 'b.test')), true, 'to rules that can leave a scheme direct');
  assert.equal(await closes(server('https://one.test:1', 'b.test')), true, 'from rules that can leave a scheme direct');
  assert.equal(await closes({ mode: 'pac_script', pacScript: 'data:,x' }), true, 'to a script');
  assert.equal(await closes(server('https://one.test:1', 'b.test')), true, 'from a script');
  assert.equal(await closes({ mode: 'direct' }), false, 'to no proxy');
});

test('the status follows the latest check of the proxy server', async () => {
  const answers = [];
  const probes = [];
  let changes = 0;
  const control = new ProxyControl(ON, {
    contents: () => [],
    probe: (host, port) => {
      probes.push(`${host}:${port}`);
      const answer = deferred();
      answers.push(answer);
      return answer.promise;
    },
    onStatus: () => changes++,
  });
  assert.equal(control.status(), 'checking');
  assert.equal(changes, 0, 'nothing is announced while starting up');
  assert.deepEqual(probes, ['127.0.0.1:1080']);

  answers[0].resolve(true);
  await answers[0].promise;
  await Promise.resolve();
  assert.equal(control.status(), 'reachable');
  assert.equal(changes, 1);

  control.check();
  control.check();
  assert.equal(control.status(), 'checking');
  answers[2].resolve(false);
  answers[1].resolve(true);
  await Promise.all([answers[1].promise, answers[2].promise]);
  await Promise.resolve();
  assert.equal(control.status(), 'unreachable', 'an older answer does not overwrite a newer one');

  control.apply(OFF);
  assert.equal(control.status(), 'off');
  assert.equal(probes.length, 3, 'nothing is checked while the proxy is off');
});

test('the check connects to the proxy server', async () => {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    assert.equal(await probeProxy('127.0.0.1', port), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(await probeProxy('127.0.0.1', port), false);
  assert.equal(await probeProxy('[::1]', port), false);
});
