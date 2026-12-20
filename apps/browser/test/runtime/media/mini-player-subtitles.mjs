import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session, webContents } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';
import media from '../../../dist/main/tabs/media.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-mini-player-')));
app.setPath('userData', path.join(profile, 'profile'));
const deadline = setTimeout(() => app.exit(1), 40000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const PLAYER = `<!doctype html><title>Player</title>
<div><video loop></video><div class="vjs-text-track-display"></div></div>
<script>
  const video = document.querySelector('video');
  const caption = document.querySelector('.vjs-text-track-display');
  if (location.pathname === '/off') {
    video.parentElement.className = 'html5-video-player';
    caption.className = 'ytp-caption-window-container';
    caption.insertAdjacentHTML('afterend', '<button class="ytp-subtitles-button" aria-pressed="false"></button>');
  }
  async function record(color) {
    const canvas = new OffscreenCanvas(320, 180);
    const context = canvas.getContext('2d');
    context.fillStyle = color;
    context.fillRect(0, 0, 320, 180);
    // A canvas stream stops while the page is hidden, frames written by hand do not.
    const picture = new MediaStreamTrackGenerator({ kind: 'video' });
    const writer = picture.writable.getWriter();
    const paint = setInterval(() => {
      void writer.write(new VideoFrame(canvas, { timestamp: performance.now() * 1000 }));
    }, 30);
    const audio = new AudioContext();
    const sound = audio.createMediaStreamDestination();
    const silence = audio.createConstantSource();
    silence.offset.value = 0;
    silence.connect(sound);
    silence.start();
    const tracks = [picture, ...sound.stream.getTracks()];
    const recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: 'video/webm' });
    const chunks = [];
    let size = 0;
    // The recorder writes only a file header until both tracks deliver data.
    await new Promise((resolve) => {
      recorder.ondataavailable = ({ data }) => {
        chunks.push(data);
        size += data.size;
        if (size > 2000) resolve();
      };
      recorder.start(100);
    });
    await new Promise((resolve) => ((recorder.onstop = resolve), recorder.stop()));
    clearInterval(paint);
    void audio.close();
    return URL.createObjectURL(new Blob(chunks));
  }
  async function play(color) {
    video.src = await record(color);
    await video.play();
  }
</script>`;
const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; media-src blob:");
  res.end(PLAYER);
});

let tabManager;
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
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const window = new BaseWindow({ show: false, width: 1200, height: 800 });
    tabManager = new tabs.TabManager({
      window,
      session: session.fromPartition('mini-player'),
      privateSession: session.fromPartition('private-mini-player'),
      closed: [],
      isBookmarked: () => false,
      hasCertificateException: () => false,
      agentScope: () => false,
      upgradeHttp: () => null,
      onChange() {},
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => false,
      pictureInPicture: () => true,
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
    });
    tabManager.setPageLayout({ x: 0, y: 0, width: 1000, height: 700 }, 0);
    const opened = async (url) => {
      const id = tabManager.open(url);
      await eventually(() => tabManager.snapshotFor(id)?.url === url && !tabManager.snapshotFor(id).loading, url);
      return { id, contents: webContents.getAllWebContents().find((item) => item.getURL() === url) };
    };
    const other = await opened(`${origin}/other`);
    const player = await opened(`${origin}/player`);
    const inPage = (code) => player.contents.executeJavaScript(code, true);
    const inPlayer = (code, contents = player.contents) =>
      contents.executeJavaScriptInIsolatedWorld(media.MEDIA_WORLD_ID, [{ code }]);
    const shown = (contents = player.contents) =>
      inPlayer(
        `(() => {
        const shown = document.pictureInPictureElement;
        if (!shown) return null;
        const context = new OffscreenCanvas(320, 180).getContext('2d');
        context.drawImage(shown, 0, 0, 320, 180);
        const { data } = context.getImageData(0, 90, 320, 90);
        let white = 0;
        for (let i = 0; i < data.length; i += 4) if (Math.min(data[i], data[i + 1], data[i + 2]) > 200) white++;
        return { page: shown.isConnected, paused: shown.paused, white, corner: [...data.slice(0, 3)] };
      })()`,
        contents,
      );

    await inPage(`play('#00c000')`);
    await inPage(`caption.textContent = 'Subtitles drawn by the page'`);
    tabManager.activate(other.id);
    await eventually(async () => (await shown())?.white > 50, 'the mini player shows the caption');
    assert.equal((await shown()).page, false);

    await inPage(`caption.textContent = ''`);
    await eventually(async () => (await shown()).white === 0, 'the caption goes away');
    await inPage(`{
      const track = video.addTextTrack('subtitles');
      track.mode = 'showing';
      track.addCue(new VTTCue(0, 1000, '<i>Subtitles from a track</i>'));
    }`);
    await eventually(async () => (await shown()).white > 50, 'the mini player shows the track');

    await inPage('video.pause()');
    await eventually(async () => (await shown()).paused, 'the mini player pauses with the page');
    await inPage("video.textTracks[0].mode = 'disabled'");
    await eventually(async () => {
      const frame = await shown();
      return frame.paused && frame.white === 0;
    }, 'disabling subtitles clears the paused frame');
    assert.equal(await inPage('video.paused'), true);
    await inPage("video.textTracks[0].mode = 'showing'");
    await eventually(async () => {
      const frame = await shown();
      return frame.paused && frame.white > 50;
    }, 'enabling subtitles updates the paused frame');
    await inPage('void video.play()');
    await eventually(async () => !(await shown()).paused, 'the mini player plays with the page');

    await inPage(`play('#c00000')`);
    await eventually(async () => {
      const [red, green] = (await shown()).corner;
      return red > 120 && green < 80;
    }, 'the mini player follows the next video');

    tabManager.activate(player.id);
    await eventually(async () => (await shown()) === null, 'the mini player closes on return');
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(await inPage('video.paused'), false);

    tabManager.activate(other.id);
    await eventually(async () => (await shown())?.white > 50, 'the mini player opens again');
    await inPlayer('document.pictureInPictureElement.pause(); void document.exitPictureInPicture()');
    await eventually(() => inPage('video.paused'), 'closing the window pauses the page');

    const off = await opened(`${origin}/off`);
    await off.contents.executeJavaScript(`play('#00c000')`, true);
    tabManager.activate(other.id);
    await eventually(
      () => inPlayer('document.pictureInPictureElement?.isConnected ?? false', off.contents),
      'a video with its captions off uses the standard window',
    );
    await off.contents.executeJavaScript(`
      document.querySelector('button').setAttribute('aria-pressed', 'true');
      caption.textContent = 'Enabled after opening';
    `);
    await eventually(async () => (await shown(off.contents))?.white > 50, 'captions appear without reopening');
    await off.contents.executeJavaScript('video.pause()');
    await eventually(async () => (await shown(off.contents)).paused, 'pause the second video');
    await off.contents.executeJavaScript("document.querySelector('button').setAttribute('aria-pressed', 'false')");
    await eventually(async () => {
      const frame = await shown(off.contents);
      return frame.paused && frame.white === 0;
    }, 'the paused player respects the page subtitle toggle');
    tabManager.activate(off.id);
    await eventually(async () => !(await shown(off.contents)), 'return to the second video');
    await off.contents.executeJavaScript('video.play()', true);
    tabManager.activate(other.id);
    await eventually(async () => (await shown(off.contents))?.page, 'reopen with captions off');
    await off.contents.executeJavaScript(`{
      video.pause();
      const track = video.addTextTrack('captions');
      track.mode = 'showing';
      track.addCue(new VTTCue(0, 1000, 'Enabled while paused'));
    }`);
    await eventually(async () => {
      const frame = await shown(off.contents);
      return frame?.paused && frame.white > 50;
    }, 'enable a track for the first time while paused');
    assert.equal(await off.contents.executeJavaScript('video.paused'), true);
    console.log('PASS: mini player caption changes during playback and pause, controls and video transitions');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  tabManager?.destroyAll();
  server.close();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
