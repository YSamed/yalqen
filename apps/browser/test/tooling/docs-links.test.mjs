import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
// Git says what exists: a folder that is empty or ignored here would hide a link that is dead on GitHub.
const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  cwd: root,
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean);
const paths = new Set(['.']);
for (const file of tracked) for (let entry = file; entry !== '.'; entry = path.posix.dirname(entry)) paths.add(entry);

const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/^```[\s\S]*?^```/gm, '');
// shortcut: close to GitHub's anchors, but without -1 for a repeated heading; use github-slugger if a valid link fails.
const anchors = (file) =>
  [...read(file).matchAll(/^#+ +(.+?)\s*$/gm)].map(([, heading]) =>
    heading
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '')
      .replaceAll(' ', '-'),
  );

function deadLinks(file) {
  const links = read(file).matchAll(/\]\(([^)\s]+)\)|(?:href|src|srcset)="([^"\s]+)"/g);
  return [...links]
    .map(([, markdown, html]) => markdown ?? html)
    .filter((link) => !/^[a-z]+:/i.test(link))
    .filter((link) => {
      const [target, anchor] = decodeURI(link).split('#');
      const to = target ? path.posix.join(path.posix.dirname(file), target).replace(/\/$/, '') : file;
      return !paths.has(to) || (anchor !== undefined && !anchors(to).includes(anchor));
    });
}

test('every relative link in the documentation leads to a file and a heading that exist', () => {
  const documents = tracked.filter((file) => file.endsWith('.md'));
  assert.ok(documents.includes('docs/README.md'));
  assert.deepEqual(
    documents.flatMap((file) => deadLinks(file).map((link) => `${file}: ${link}`)),
    [],
  );
});
