import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, session } from 'electron';
import { registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import hostModule from '../../../dist/main/library/dark-fetch-host.js';
import darkFetch from '../../../dist/main/library/dark-fetch.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-dark-fetch-')));
app.setPath('userData', path.join(profile, 'profile'));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.example 127.0.0.1');
const deadline = setTimeout(() => app.exit(1), 20000);
const asked = [];
const server = http.createServer((req, res) => {
  asked.push([req.url, req.headers.cookie]);
  if (req.url === '/moved.css') return void res.writeHead(302, { location: '/secret.css' }).end();
  res.setHeader('Content-Type', 'text/css');
  res.end('a{color:red}');
});

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const browsing = session.fromPartition('dark-fetch');
    const site = `http://cdn.example:${port}`;
    await browsing.cookies.set({ url: site, name: 'login', value: '1' });
    const host = hostModule.darkFetchHost(browsing);

    const loaded = await host.load(`${site}/a.css`);
    assert.equal(loaded.status, 200);
    assert.match(loaded.type, /^text\/css/);
    const chunks = [];
    for await (const chunk of loaded.body) chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString(), 'a{color:red}');
    assert.deepEqual(asked, [['/a.css', undefined]]);

    assert.deepEqual(await host.load(`${site}/moved.css`), { redirect: `${site}/secret.css` });
    await assert.rejects(host.load('http://127.0.0.1:1/'));
    assert.deepEqual(asked.at(-1), ['/moved.css', undefined]);

    assert.deepEqual(await host.resolve(`${site}/`, 'cdn.example'), ['127.0.0.1']);
    assert.equal(await darkFetch.fetchDarkResource(host, `${site}/secret.css`), null);
    assert.equal(asked.length, 2);

    const proxied = session.fromPartition('dark-fetch-proxied');
    await proxied.setProxy({ proxyRules: `127.0.0.1:${port}` });
    // A new session can still answer DIRECT for a moment after setProxy.
    while ((await proxied.resolveProxy('http://cdn.example/')) === 'DIRECT')
      await new Promise((resolve) => setTimeout(resolve, 20));
    const throughProxy = hostModule.darkFetchHost(proxied);
    assert.equal(await throughProxy.resolve('http://cdn.example/', 'cdn.example'), null);
    const result = await darkFetch.fetchDarkResource(throughProxy, 'http://cdn.example/a.css');
    assert.equal(Buffer.from(result.body).toString(), 'a{color:red}');
    console.log('PASS: dark mode loads files without cookies, sees each redirect first and never asks a local address');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    clearTimeout(deadline);
    server.close();
    app.quit();
  });

registerWillQuit(async () => {
  await removeDirectory(profile);
});
