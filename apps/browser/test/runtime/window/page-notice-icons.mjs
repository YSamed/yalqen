import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, nativeImage } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import notices from '../../../dist/main/window/page-notice.js';
const { PageNotice } = notices;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-notice-icons-'));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30_000);
let window;
let notice;
let server;

async function eventually(check, label) {
  for (let tries = 0; tries < 100; tries++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${label}`);
}

app
  .whenReady()
  .then(async () => {
    const icon = nativeImage.createFromBitmap(Buffer.alloc(16 * 16 * 4, 0xff), { width: 16, height: 16 }).toPNG();
    server = http.createServer((request, response) => {
      if (request.url === '/favicon.png') response.writeHead(200, { 'content-type': 'image/png' }).end(icon);
      else response.writeHead(404).end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;

    window = new BaseWindow({ show: false, width: 800, height: 400 });
    notice = new PageNotice({ window, area: () => ({ x: 0, y: 0, width: 800, height: 400 }) });
    notice.show([
      '1 folder created',
      { text: 'Roma otel', icons: [`${origin}/favicon.png`, `${origin}/missing.png`, 'javascript:alert(1)'] },
    ]);
    const page = () => notice.overlay.view.webContents;
    const icons = () => page().executeJavaScript(`[...document.querySelectorAll('.stack img')].map((img) => img.src)`);

    await eventually(async () => (await icons()).length === 1, 'the broken icon to drop out');
    assert.deepEqual(await icons(), [`${origin}/favicon.png`]);
    assert.equal(await page().executeJavaScript(`document.querySelector('.stack img').naturalWidth`), 16);
    assert.equal(
      await page().executeJavaScript(`document.querySelector('.line.iconed span:last-child').textContent`),
      'Roma otel',
    );
    console.log('PASS: the notice loads site icons from the web, drops broken ones and refuses script addresses');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  notice?.destroy();
  window?.destroy();
  server?.closeAllConnections();
  server?.close();
});
registerWillQuit(() => removeDirectory(profile));
