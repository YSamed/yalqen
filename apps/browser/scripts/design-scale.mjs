// Finds sizes, corners, layers and durations written as raw numbers in the renderer's styles,
// where the design scale in src/renderer/public/tokens.css should be used instead.
// `node scripts/design-scale.mjs --write` records today's count per file as the baseline;
// test/renderer/design-scale.test.mjs fails when a file gains new raw values.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const rendererDir = path.join(appDir, 'src/renderer');
export const baselineFile = path.join(appDir, 'test/renderer/design-scale-baseline.json');

// The file that defines the scale may write numbers.
const SCALE_FILES = new Set(['public/tokens.css']);

const CHECKED = {
  'font-size': /\d(?:px|rem|em)\b/,
  'border-radius': /\d(?:px|rem|em)\b/,
  'z-index': /^-?\d+$/,
  transition: /\d(?:ms|s)\b/,
  animation: /\d(?:ms|s)\b/,
  'animation-duration': /\d(?:ms|s)\b/,
  'transition-duration': /\d(?:ms|s)\b/,
};

function styleText(file, text) {
  if (file.endsWith('.css')) return text;
  return [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join('\n');
}

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listFiles(full);
    return /\.(svelte|css|html)$/.test(entry.name) ? [full] : [];
  });
}

/** Raw values per file, as { 'window/TabPanel.svelte': { 'font-size: 13px': 2, ... } }. */
export function rawValues() {
  const found = {};
  for (const file of listFiles(rendererDir).sort()) {
    const rel = path.relative(rendererDir, file).split(path.sep).join('/');
    if (SCALE_FILES.has(rel)) continue;
    const css = styleText(file, fs.readFileSync(file, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of css.matchAll(/(?<![\w-])([a-z-]+)\s*:\s*([^;{}]+);/g)) {
      const [, property, rawValue] = match;
      const pattern = CHECKED[property];
      const value = rawValue.replace(/\s+/g, ' ').trim();
      // Custom properties are where a component names its own value; the scale check is about uses.
      if (!pattern || !pattern.test(value)) continue;
      const key = `${property}: ${value}`;
      found[rel] ??= {};
      found[rel][key] = (found[rel][key] ?? 0) + 1;
    }
  }
  return found;
}

if (process.argv.includes('--write')) {
  fs.writeFileSync(baselineFile, `${JSON.stringify(rawValues(), null, 2)}\n`);
  console.log(`Wrote ${path.relative(appDir, baselineFile)}`);
}
