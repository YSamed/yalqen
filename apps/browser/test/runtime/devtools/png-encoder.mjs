import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { app, nativeImage } from 'electron';
import { registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import encoder from '../../../dist/main/devtools/png-encoder.js';

const { encodePng, pngOf } = encoder;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-png-encoder-'));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30_000);
const DISPLAY_P3 = { primaries: 'p3', transfer: 'srgb', matrix: 'rgb', range: 'full' };
const width = 320;
const height = 240;

// A smooth band, a band of repeated rows and a band of near-black dots: each suits another row filter.
function pixelsWithAlpha(alphaAt) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = alphaAt(x);
      const color = [
        [(x + y * 5) % 256, (x + y * 9) % 256, (x + y * 13) % 256],
        [(x * 89) % 256, (x * 151) % 256, (x * 211) % 256],
        [((x * 7 + y * 3) % 5) * 9, ((x * 3 + y * 11) % 7) * 6, ((x + y) % 2) * 8],
      ][Math.floor(y / 80)];
      pixels.set([...color.map((value) => Math.round((value * alpha) / 255)), alpha], (y * width + x) * 4);
    }
  }
  return pixels;
}

const read = (file, options) => nativeImage.createFromBuffer(file).toBitmap(options);
const profileIn = (file) => file.subarray(33, file.indexOf('IDAT') - 4);

app
  .whenReady()
  .then(async () => {
    const opaque = pixelsWithAlpha(() => 255);
    const seeThrough = pixelsWithAlpha((x) => [0, 1, 37, 128, 254, 255][x % 6]);
    const pictures = { opaque, seeThrough };
    const picture = { pixels: opaque, width, height };
    const plain = encodePng({ ...picture, profile: Buffer.alloc(0) });
    // A file marked with a color space stands in for a page captured on such a screen.
    const capturedIn = (primaries) => {
      const mark = Buffer.alloc(16);
      mark.writeUInt32BE(4, 0);
      mark.write('cICP', 4);
      mark.set([primaries, 13, 0, 1], 8);
      mark.writeUInt32BE(zlib.crc32(mark.subarray(4, 12)), 12);
      const image = nativeImage.createFromBuffer(encodePng({ ...picture, profile: mark }));
      const profile = profileIn(image.crop({ x: 0, y: 0, width, height }).toPNG());
      assert.ok(profile.length > 0, 'Chromium wrote no profile');
      return { image, profile };
    };
    const displayP3 = capturedIn(12);
    const rec2020 = capturedIn(9);

    zlib.deflateSync = () => assert.fail('the picture was compressed on the main thread');
    for (const [name, pixels] of Object.entries(pictures)) {
      const image = nativeImage.createFromBitmap(pixels, { width, height });
      const toPNG = image.toPNG();
      image.toPNG = () => assert.fail('the worker did not run');
      const file = await pngOf(image);
      assert.deepEqual(nativeImage.createFromBuffer(file).getSize(), { width, height });
      assert.ok(read(file).equals(read(toPNG)), `${name}: the colors differ from Chromium's own file`);
      assert.equal(file.includes('iCCP'), false);
    }

    displayP3.image.toPNG = () => assert.fail('the worker did not run');
    const wide = await pngOf(displayP3.image);
    assert.ok(profileIn(wide).equals(displayP3.profile), 'the profile changed');
    assert.ok(read(wide, { colorSpace: DISPLAY_P3 }).equals(opaque), 'the Display P3 colors changed');
    const chromiumFile = Buffer.from('written by Chromium');
    rec2020.image.toPNG = () => chromiumFile;
    assert.equal(await pngOf(rec2020.image), chromiumFile, 'only Chromium can keep the colors of another profile');

    const data = plain.indexOf('IDAT');
    const rows = zlib.inflateSync(plain.subarray(data + 4, data + 4 + plain.readUInt32BE(data - 4)));
    const filters = Array.from({ length: height }, (_, y) => rows[y * (width * 3 + 1)]);
    assert.deepEqual([...new Set(filters)].sort(), [0, 1, 2], 'the picture uses every row filter');

    const scaled = nativeImage.createFromBitmap(opaque, { width, height, scaleFactor: 2 });
    assert.notEqual(scaled.getSize().width, width);
    assert.ok(read(await pngOf(scaled)).equals(opaque), 'a picture with a scale factor lost pixels');
    assert.equal((await pngOf(nativeImage.createEmpty())).length, 0);
    console.log('PASS: pictures become PNG files in a worker with the colors and profile Chromium gives them');
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    clearTimeout(deadline);
    app.quit();
  });

registerWillQuit(() => removeDirectory(profile));
