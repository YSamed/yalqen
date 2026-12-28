import path from 'node:path';
import zlib from 'node:zlib';
import type { NativeImage } from 'electron';
import { runInWorker } from '../app/worker-job.js';

export interface Picture {
  /** Rows of BGRA with the colors multiplied by their alpha, as `NativeImage.toBitmap` returns them. */
  pixels: Uint8Array;
  width: number;
  height: number;
  /** The iCCP chunk with the color profile of the pixels; empty for sRGB. */
  profile: Uint8Array;
}

const SIGNATURE = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
const DISPLAY_P3 = { primaries: 'p3', transfer: 'srgb', matrix: 'rgb', range: 'full' } as const;
const DISPLAY_P3_NAME = Buffer.from('Display P3 Gamut with sRGB Transfer', 'utf16le').swap16();

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  out.set(data, 8);
  out.writeUInt32BE(zlib.crc32(out.subarray(4, data.length + 8)), data.length + 8);
  return out;
}

function isOpaque(pixels: Uint8Array): boolean {
  for (let at = 3; at < pixels.length; at += 4) if (pixels[at] !== 255) return false;
  return true;
}

// The clamped array rounds, and turns the 0 / 0 of a clear pixel into 0.
function plainColors(pixels: Uint8Array, channels: number): Uint8ClampedArray {
  const colors = new Uint8ClampedArray((pixels.length / 4) * channels);
  for (let from = 0, to = 0; from < pixels.length; from += 4, to += channels) {
    const alpha = pixels[from + 3];
    colors[to] = (pixels[from + 2] * 255) / alpha;
    colors[to + 1] = (pixels[from + 1] * 255) / alpha;
    colors[to + 2] = (pixels[from] * 255) / alpha;
    if (channels === 4) colors[to + 3] = alpha;
  }
  return colors;
}

const distance = (difference: number) => Math.abs((difference << 24) >> 24);

// Stores each row plain or as its difference to the pixel on the left or above, whichever sums up smallest. Without
// this, files of photos are 40% larger.
function filterRows(colors: Uint8ClampedArray, rowBytes: number, channels: number): Buffer {
  const height = colors.length / rowBytes;
  const out = Buffer.allocUnsafe(colors.length + height);
  const shifted = new Uint8ClampedArray(rowBytes);
  let above: Uint8ClampedArray = new Uint8ClampedArray(rowBytes);
  for (let y = 0; y < height; y++) {
    const row = colors.subarray(y * rowBytes, (y + 1) * rowBytes);
    shifted.set(row.subarray(0, -channels), channels);
    let plain = 0;
    let left = 0;
    let up = 0;
    for (let x = 0; x < rowBytes; x++) {
      plain += distance(row[x]);
      left += distance(row[x] - shifted[x]);
      up += distance(row[x] - above[x]);
    }
    const filter = up <= left && up <= plain ? 2 : left <= plain ? 1 : 0;
    const base = filter === 2 ? above : shifted;
    const start = y * (rowBytes + 1);
    out[start] = filter;
    if (filter === 0) out.set(row, start + 1);
    else for (let x = 0; x < rowBytes; x++) out[start + 1 + x] = row[x] - base[x];
    above = row;
  }
  return out;
}

export function encodePng({ pixels, width, height, profile }: Picture): Buffer {
  const channels = isOpaque(pixels) ? 3 : 4;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, channels === 3 ? 2 : 6], 8);
  const rows = filterRows(plainColors(pixels, channels), width * channels, channels);
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    profile,
    chunk('IDAT', zlib.deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function profileOf(png: Buffer): Buffer {
  const type = png.indexOf('iCCP');
  return type < 0 ? Buffer.alloc(0) : png.subarray(type - 4, type + 8 + png.readUInt32BE(type - 4));
}

// The chunk holds a name that ends with a zero, one byte for the method and the compressed profile.
function isDisplayP3(profile: Buffer): boolean {
  return zlib.inflateSync(profile.subarray(profile.indexOf(0, 8) + 2, -4)).includes(DISPLAY_P3_NAME);
}

/** The picture as a PNG file. `toPNG` would freeze every window for about 0.1 s, so a worker compresses it. */
export async function pngOf(image: NativeImage): Promise<Buffer> {
  if (image.isEmpty()) return image.toPNG();
  const { width, height } = image.getSize();
  const profile = profileOf(image.crop({ x: 0, y: 0, width: 1, height: 1 }).toPNG());
  const wide = profile.length > 0;
  // `toBitmap` cannot return the pixels of a screen with its own profile unchanged, so Chromium writes that file.
  if (wide && !isDisplayP3(profile)) return image.toPNG();
  const pixels = image.toBitmap(wide ? { colorSpace: DISPLAY_P3 } : {});
  // A picture with its own scale factor reports its size in points, not in pixels.
  if (pixels.length !== width * height * 4) return image.toPNG();
  const png = await runInWorker<Picture, Uint8Array>(
    path.join(__dirname, 'png-encoder-worker.js'),
    { pixels, width, height, profile },
    () => image.toPNG(),
    [pixels.buffer as ArrayBuffer],
  );
  return Buffer.from(png.buffer, png.byteOffset, png.byteLength);
}

export async function pngDataUrl(image: NativeImage): Promise<string> {
  return `data:image/png;base64,${(await pngOf(image)).toString('base64')}`;
}
