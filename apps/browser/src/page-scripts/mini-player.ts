import { captionLines } from '../shared/caption-lines.js';
import { MediaSessionEvent } from '../shared/sidebar-widgets.js';

interface CapturableVideo extends HTMLVideoElement {
  captureStream(): MediaStream;
}
interface Pipe<Stream> {
  new (options: { track: MediaStreamTrack; maxBufferSize: number } | { kind: 'video' }): Stream;
}
declare const MediaStreamTrackProcessor: Pipe<{ readable: ReadableStream<VideoFrame> }>;
declare const MediaStreamTrackGenerator: Pipe<MediaStreamTrack & { writable: WritableStream<VideoFrame> }>;

const CAPTION_CONTAINERS = [
  '.ytp-caption-window-container',
  '.vjs-text-track-display',
  '.jw-captions',
  '.plyr__captions',
  '.shaka-text-container',
].join(',');
const MAX_WIDTH = 1280;
const CAPTION_READ_MS = 100;
const FIRST_FRAME_MS = 1500;
const CLOSE_PAUSE_MS = 200;

let turn = 0;

export function cancel(): void {
  turn++;
}

export async function open(video: HTMLVideoElement): Promise<boolean> {
  const mine = ++turn;
  const wanted = () => mine === turn;
  const enabled = hasCaptions(video);
  if (enabled && (await openWithCaptions(video as CapturableVideo, wanted).catch(() => false))) return true;
  if (!wanted()) return false;
  try {
    await video.requestPictureInPicture();
  } catch {
    return false;
  }
  if (!enabled && !video.mediaKeys && wanted()) {
    // Chromium allows replacing the current PiP video while the window is open.
    const watch = setInterval(() => {
      if (!wanted() || document.pictureInPictureElement !== video) return clearInterval(watch);
      if (!hasCaptions(video)) return;
      clearInterval(watch);
      void openWithCaptions(video as CapturableVideo, wanted, true).catch(() => {});
    }, 250);
    video.addEventListener('leavepictureinpicture', () => clearInterval(watch), { once: true });
  }
  return stayOpen(wanted);
}

async function stayOpen(wanted: () => boolean): Promise<boolean> {
  if (wanted()) return true;
  await document.exitPictureInPicture().catch(() => {});
  return false;
}

function captionContainer(video: HTMLVideoElement): HTMLElement | null {
  for (let node = video.parentElement; node; node = node.parentElement) {
    if (node.querySelectorAll('video').length > 1) return null;
    const container = node.querySelector<HTMLElement>(CAPTION_CONTAINERS);
    if (container) return container;
  }
  return null;
}

function showingTracks(video: HTMLVideoElement): TextTrack[] {
  return [...video.textTracks].filter(
    (track) => track.mode === 'showing' && (track.kind === 'subtitles' || track.kind === 'captions'),
  );
}

function enabledContainer(video: HTMLVideoElement): HTMLElement | null {
  const container = captionContainer(video);
  if (!container) return null;
  // YouTube keeps an empty container while its captions are off.
  const toggle = container.closest('.html5-video-player')?.querySelector('.ytp-subtitles-button');
  return toggle?.getAttribute('aria-pressed') === 'false' ? null : container;
}

function hasCaptions(video: HTMLVideoElement): boolean {
  return showingTracks(video).length > 0 || !!enabledContainer(video);
}

function captionText(video: HTMLVideoElement): string {
  const container = enabledContainer(video);
  if (container?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
    const drawn = container.innerText.trim();
    if (drawn) return drawn;
  }
  return showingTracks(video)
    .flatMap((track) => [...(track.activeCues ?? [])])
    .map((cue) => (cue instanceof VTTCue ? (cue.getCueAsHTML().textContent ?? '') : ''))
    .join('\n');
}

function drawCaption(context: OffscreenCanvasRenderingContext2D, text: string): void {
  if (!text) return;
  const { width, height } = context.canvas;
  const size = Math.round(height * 0.065);
  const lineHeight = Math.round(size * 1.35);
  context.font = `500 ${size}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.direction = /[\u0590-\u08ff]/.test(text) ? 'rtl' : 'ltr';
  const measure = (line: string) => context.measureText(line).width;
  const lines = captionLines(text, width * 0.9, measure);
  lines.forEach((line, index) => {
    const middle = height * 0.94 - lineHeight * (lines.length - index - 0.5);
    const boxWidth = measure(line) + size * 0.6;
    context.fillStyle = 'rgb(8 8 8 / 0.75)';
    context.fillRect((width - boxWidth) / 2, middle - lineHeight / 2, boxWidth, lineHeight);
    context.fillStyle = '#fff';
    context.fillText(line, width / 2, middle, width * 0.9);
  });
}

function pageMediaActions(): string[] {
  let actions = '';
  const answer = (event: Event) => (actions = String((event as CustomEvent).detail));
  window.addEventListener(MediaSessionEvent.actions, answer);
  window.dispatchEvent(new CustomEvent(MediaSessionEvent.query));
  window.removeEventListener(MediaSessionEvent.actions, answer);
  return actions.split(',');
}

// A window that shows a media stream has a play button only when the page handles these actions.
function handlePlayback(video: HTMLVideoElement): () => void {
  const handlers = { play: () => void video.play().catch(() => {}), pause: () => video.pause() };
  const set = (on: boolean) => {
    const fromPage = pageMediaActions();
    for (const action of ['play', 'pause'] as const)
      if (!fromPage.includes(action)) navigator.mediaSession.setActionHandler(action, on ? handlers[action] : null);
  };
  set(true);
  return () => set(false);
}

async function openWithCaptions(video: CapturableVideo, wanted: () => boolean, replacing = false): Promise<boolean> {
  if (video.mediaKeys) return false;
  const generator = new MediaStreamTrackGenerator({ kind: 'video' });
  const writer = generator.writable.getWriter();
  const context = new OffscreenCanvas(1, 1).getContext('2d', { alpha: false });
  if (!context) return false;
  const source = video.captureStream();
  const { canvas } = context;
  const output = document.createElement('video');
  const ending = new AbortController();
  const { signal } = ending;
  let caption = '';
  let captionReadAt = -Infinity;

  const draw = async (frame: VideoFrame | HTMLVideoElement) => {
    const w = frame instanceof VideoFrame ? frame.displayWidth : frame.videoWidth;
    const h = frame instanceof VideoFrame ? frame.displayHeight : frame.videoHeight;
    const scale = Math.min(1, MAX_WIDTH / w);
    const width = Math.round(w * scale);
    const height = Math.round(h * scale);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    context.drawImage(frame, 0, 0, width, height);
    if (performance.now() - captionReadAt > CAPTION_READ_MS) {
      caption = captionText(video);
      captionReadAt = performance.now();
    }
    drawCaption(context, caption);
    await writer.write(new VideoFrame(canvas, { timestamp: Math.round(performance.now() * 1000) }));
  };
  const follow = async (track: MediaStreamTrack) => {
    if (track.kind !== 'video') return track.stop();
    const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
    signal.addEventListener('abort', () => {
      void reader.cancel().catch(() => {});
      track.stop();
    });
    for (let next = await reader.read(); !next.done && !signal.aborted; next = await reader.read()) {
      try {
        await draw(next.value);
      } finally {
        next.value.close();
      }
    }
  };
  const close = () => {
    if (signal.aborted) return;
    ending.abort();
    output.pause();
    output.srcObject = null;
    generator.stop();
  };
  const leave = () => {
    if (document.pictureInPictureElement === output) void document.exitPictureInPicture().catch(() => {});
    else close();
  };
  const start = (track: MediaStreamTrack) => void follow(track).catch(leave);

  try {
    // The stream gets new tracks when the player loads its next video.
    source.addEventListener('addtrack', ({ track }) => start(track), { signal });
    source.getTracks().forEach(start);
    output.muted = true;
    output.srcObject = new MediaStream([generator]);
    // The generator may drop a still sent before the stream has a consumer.
    const prime = setInterval(() => {
      if (video.paused && video.readyState >= 2) void draw(video).catch(close);
    }, CAPTION_READ_MS);
    const started = await Promise.race([
      output.play().then(() => true),
      new Promise<boolean>((resolve) => setTimeout(resolve, FIRST_FRAME_MS, false)),
    ]).finally(() => clearInterval(prime));
    if (!started || !wanted()) throw new Error('The mini player did not start');
    if (replacing && document.pictureInPictureElement !== video) throw new Error('The mini player closed');
    await output.requestPictureInPicture();
  } catch (error) {
    close();
    throw error;
  }

  const releasePlayback = handlePlayback(video);
  signal.addEventListener('abort', releasePlayback);
  video.addEventListener('play', () => void output.play().catch(() => {}), { signal });
  video.addEventListener('pause', () => output.pause(), { signal });
  // Hidden tabs can suspend video frame callbacks. Send the still twice to
  // restart the stream, then pause the copy independently of the compositor.
  if (video.paused) output.pause();
  let refreshing = false;
  const refresh = setInterval(() => {
    if (!video.paused || video.readyState < 2) {
      refreshing = false;
      return;
    }
    if (captionText(video) !== caption) {
      captionReadAt = -Infinity;
      refreshing = true;
      void output.play().catch(() => {});
    } else if (refreshing) {
      refreshing = false;
    } else {
      if (!output.paused) output.pause();
      return;
    }
    void draw(video).catch(leave);
  }, CAPTION_READ_MS);
  signal.addEventListener('abort', () => clearInterval(refresh));
  const connected = setInterval(() => !video.isConnected && leave(), 1000);
  signal.addEventListener('abort', () => clearInterval(connected));
  output.addEventListener(
    'leavepictureinpicture',
    () =>
      // Closing the window pauses only the copy it shows, and the pause can arrive after this event.
      setTimeout(() => {
        if (output.paused && !video.paused) video.pause();
        close();
      }, CLOSE_PAUSE_MS),
    { once: true },
  );
  return stayOpen(wanted);
}
