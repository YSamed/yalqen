import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session, webContents } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-media-frame-')));
app.setPath('userData', path.join(profile, 'profile'));
const deadline = setTimeout(() => app.exit(1), 30_000);

const PLAYER = `<!doctype html><title>Player</title><audio></audio><script>
  const rate = 8000;
  const samples = new Uint8Array(rate * 60).fill(128);
  const header = new DataView(new ArrayBuffer(44));
  const text = (at, value) => [...value].forEach((letter, i) => header.setUint8(at + i, letter.charCodeAt(0)));
  text(0, 'RIFF');
  header.setUint32(4, 36 + samples.length, true);
  text(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate, true);
  header.setUint16(32, 1, true);
  header.setUint16(34, 8, true);
  text(36, 'data');
  header.setUint32(40, samples.length, true);
  const audio = document.querySelector('audio');
  audio.src = URL.createObjectURL(new Blob([header, samples], { type: 'audio/wav' }));
</script>`;

const server = http.createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  if (request.url === '/player') response.end(PLAYER);
  else
    response.end(`<!doctype html><title>Episode 3</title><video muted></video>
      <iframe src="http://localhost:${server.address().port}/player" allow="autoplay"></iframe>
      <iframe sandbox srcdoc="No scripts here"></iframe>`);
});

let tabManager;
let changes = 0;
async function eventually(predicate, label) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 5000) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, resolve));
    const url = `http://127.0.0.1:${server.address().port}/`;
    tabManager = new tabs.TabManager({
      window: new BaseWindow({ show: false, width: 1200, height: 800 }),
      session: session.fromPartition('media-frame'),
      privateSession: session.fromPartition('private-media-frame'),
      closed: [],
      isBookmarked: () => false,
      hasCertificateException: () => false,
      agentScope: () => false,
      upgradeHttp: () => null,
      onChange: () => changes++,
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => false,
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
    });
    tabManager.setPageLayout({ x: 0, y: 0, width: 1000, height: 700 }, 0);
    const id = tabManager.open(url);
    await eventually(() => tabManager.snapshotFor(id)?.title === 'Episode 3', 'the page opens');
    await eventually(() => !tabManager.snapshotFor(id).loading, 'the page loads');
    const contents = webContents.getAllWebContents().find((item) => item.getURL() === url);
    const frame = contents.mainFrame.frames.find((item) => item.url.endsWith('/player'));
    const paused = () => frame.executeJavaScript('audio.paused');

    await frame.executeJavaScript('audio.play()', true);
    contents.emit('audio-state-changed', { audible: true });
    await eventually(() => tabManager.mediaState()?.duration === 60, 'the player finds the media in the inner frame');
    assert.equal(tabManager.mediaState().playing, true);
    assert.equal(tabManager.mediaState().title, 'Episode 3');
    assert.equal(tabManager.mediaState().site, '127.0.0.1');

    tabManager.toggleMedia(id);
    await eventually(paused, 'the button pauses the media');
    await eventually(() => tabManager.mediaState()?.playing === false, 'the player shows the pause');

    tabManager.seekMedia(id, 30);
    await eventually(() => tabManager.mediaState()?.position >= 30, 'the player moves the media');

    tabManager.toggleMedia(id);
    await eventually(async () => !(await paused()), 'the button plays the media again');
    await eventually(() => tabManager.mediaState()?.playing === true, 'the player shows the media playing');

    await frame.executeJavaScript('audio.currentTime = 10');
    await eventually(
      () => Math.floor(tabManager.mediaState()?.position) === 10,
      'the player follows a seek in the page',
    );
    await frame.executeJavaScript('audio.playbackRate = 2');
    await eventually(() => tabManager.mediaState()?.rate === 2, 'the player follows the speed of the page');
    await frame.executeJavaScript('audio.pause()');
    await eventually(() => tabManager.mediaState()?.playing === false, 'the player follows a pause in the page');
    assert.equal(tabManager.mediaState().position, await frame.executeJavaScript('audio.currentTime'));
    await frame.executeJavaScript('audio.play()', true);
    await eventually(() => tabManager.mediaState()?.playing === true, 'the player follows a play in the page');

    contents.emit('audio-state-changed', { audible: true });
    assert.equal(tabManager.mediaState().duration, 60, 'the timeline stays while the media is read again');

    const direct = tabManager.open(`${url}player`);
    await eventually(() => tabManager.snapshotFor(direct)?.title === 'Player', 'the direct page opens');
    await eventually(() => !tabManager.snapshotFor(direct).loading, 'the direct page loads');
    const page = webContents.getAllWebContents().find((item) => item.getURL() === `${url}player`);
    await page.executeJavaScript('audio.play()', true);
    page.emit('audio-state-changed', { audible: true });
    await eventually(() => tabManager.mediaState()?.tabId === direct, 'the player moves to the direct page');
    await eventually(() => tabManager.mediaState()?.duration === 60, 'the player finds the media in the page itself');
    await page.executeJavaScript('audio.currentTime = 20');
    await eventually(() => Math.floor(tabManager.mediaState()?.position) === 20, 'the player follows a direct seek');
    changes = 0;
    for (let i = 0; i < 100; i++) {
      await page.executeJavaScript(`audio.playbackRate = ${1 + (i % 2) / 10}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await page.executeJavaScript('audio.playbackRate = 2');
    await eventually(() => tabManager.mediaState()?.rate === 2, 'the player follows the last direct speed');
    assert.ok(changes < 50, `100 speed changes caused ${changes} updates`);
    await page.executeJavaScript('audio.pause()');
    await eventually(() => tabManager.mediaState()?.playing === false, 'the player follows a direct pause');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  tabManager?.destroyAll();
  server.closeAllConnections();
  server.close();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
