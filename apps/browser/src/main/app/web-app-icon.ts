import { nativeImage, type NativeImage, type Session, type WebContents } from 'electron';
import { listOf, objectOf } from '../../shared/untyped.js';
import { boundedBody } from './bounded-body.js';

const ICON_WORLD_ID = 1090;
const MAX_ICON_BYTES = 2 * 1024 * 1024;
// An icon inside the address counts too, and base64 makes it a third longer.
const MAX_ADDRESS_LENGTH = MAX_ICON_BYTES * 1.4;
const MAX_TRIES = 4;
const DOWNLOAD_TIMEOUT_MS = 5000;
const TOTAL_TIMEOUT_MS = 12_000;
const ICON_LINKS_SCRIPT = `[...document.querySelectorAll('link[rel~="icon" i], link[rel^="apple-touch-icon" i]')]
  .slice(0, 50)
  .map((link) => ({ url: link.href, sizes: link.sizes.value || (/^apple/i.test(link.rel) ? '180x180' : '') }))`;

// The page's own process decodes the picture, so formats that nativeImage does not read (SVG, ICO, WebP) work too.
const decodeScript = (data: string) => `(async () => {
  const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (char) => char.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes])).catch(async () => {
    const svg = new Image();
    svg.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(data)};
    await svg.decode();
    return svg;
  });
  const width = image.width || 512, height = image.height || 512;
  const scale = 512 / Math.max(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, (512 - width * scale) / 2, (512 - height * scale) / 2, width * scale, height * scale);
  return canvas.toDataURL('image/png');
})()`;

function declaredSize(sizes: unknown): number {
  if (typeof sizes !== 'string') return 0;
  return /\bany\b/i.test(sizes) ? 512 : Math.max(0, ...[...sizes.matchAll(/(\d+)x\d+/gi)].map(([, size]) => +size));
}

/** The addresses of the icons that the manifest and the page name, the largest first. */
export function iconAddresses(manifestIcons: unknown, links: unknown, pageUrl: string): string[] {
  const { origin } = new URL(pageUrl);
  const icons = [...listOf(manifestIcons), ...listOf(links)]
    .map(objectOf)
    .map(({ url, sizes }) => ({ url, size: declaredSize(sizes) }))
    .sort((a, b) => b.size - a.size);
  const addresses = [...icons.map(({ url }) => url), `${origin}/favicon.ico`].filter(
    (url): url is string =>
      typeof url === 'string' &&
      url.length <= MAX_ADDRESS_LENGTH &&
      URL.canParse(url) &&
      (new URL(url).origin === origin || ['https:', 'data:'].includes(new URL(url).protocol)),
  );
  return [...new Set(addresses)].slice(0, MAX_TRIES);
}

// Chromium's fetch refuses data addresses.
function inlineData(url: string): Buffer {
  const comma = url.indexOf(',');
  const text = decodeURIComponent(url.slice(comma + 1));
  return Buffer.from(text, /;base64$/i.test(url.slice(0, comma)) ? 'base64' : 'utf8');
}

async function download(browsing: Session, url: string): Promise<Buffer> {
  const response = await browsing.fetch(url, {
    credentials: 'omit',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The icon answered ${response.status}`);
  return boundedBody(response, MAX_ICON_BYTES, 'The icon is too large');
}

async function findIcon(
  contents: WebContents,
  manifestIcons: unknown,
  current: () => boolean,
): Promise<NativeImage | null> {
  const run = (code: string): Promise<unknown> => contents.executeJavaScriptInIsolatedWorld(ICON_WORLD_ID, [{ code }]);
  const pageUrl = contents.getURL();
  const links = await run(ICON_LINKS_SCRIPT);
  for (const url of iconAddresses(manifestIcons, links, pageUrl)) {
    if (!current()) return null;
    try {
      const data = url.startsWith('data:') ? inlineData(url) : await download(contents.session, url);
      const decoded = await run(decodeScript(data.toString('base64')));
      const image = typeof decoded === 'string' ? nativeImage.createFromDataURL(decoded) : null;
      if (image && !image.isEmpty()) return image;
    } catch {}
  }
  return null;
}

/** The site's icon at 512 pixels, or null when the page has none that can be read in time. */
export async function siteIcon(
  contents: WebContents,
  manifestIcons: unknown,
  current: () => boolean,
): Promise<NativeImage | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, TOTAL_TIMEOUT_MS, null);
  });
  try {
    return await Promise.race([findIcon(contents, manifestIcons, current).catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
