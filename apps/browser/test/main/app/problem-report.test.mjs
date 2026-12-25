import assert from 'node:assert/strict';
import { test } from 'node:test';
import report from '../../../dist/main/app/problem-report.js';

const { reportUrl, systemName } = report;

test('the link holds the form, the version and the system, and nothing else', () => {
  const url = new URL(reportUrl('0.5.34', 'macOS 15.2 on Apple Silicon', false));
  assert.equal(url.origin + url.pathname, 'https://github.com/YSamed/yalqen/issues/new');
  assert.equal(url.hash, '');
  assert.deepEqual(
    [...url.searchParams],
    [
      ['template', 'bug_report.yml'],
      ['version', '0.5.34'],
      ['system', 'macOS 15.2 on Apple Silicon'],
    ],
  );
});

test('a report with a screenshot adds only a fixed line that says where to paste it', () => {
  const url = new URL(reportUrl('0.5.34', 'A & B=C#d', true));
  assert.deepEqual([...url.searchParams.keys()], ['template', 'version', 'system', 'extra']);
  assert.equal(url.searchParams.get('system'), 'A & B=C#d');
  assert.equal(url.searchParams.get('extra'), '<!-- Paste the screenshot below this line. -->\n');
});

test('the system is a name, a version and a processor on every platform', () => {
  assert.equal(systemName('darwin', '15.2', 'arm64', 'Darwin Kernel'), 'macOS 15.2 on Apple Silicon');
  assert.equal(systemName('darwin', '14.7', 'x64', 'Darwin Kernel'), 'macOS 14.7 on Intel');
  assert.equal(systemName('win32', '10.0.26100', 'x64', 'Windows 11 Pro'), 'Windows 11 Pro 10.0.26100 x64');
  assert.equal(systemName('win32', '10.0.22631', 'x64', 'Windows 10 Home'), 'Windows 11 Home 10.0.22631 x64');
  assert.equal(systemName('win32', '10.0.19045', 'x64', 'Windows 10 Pro'), 'Windows 10 Pro 10.0.19045 x64');
  const release = 'NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\nHOME_URL="https://www.ubuntu.com/"\n';
  assert.equal(systemName('linux', '6.8.0', 'x64', release), 'Ubuntu 24.04.1 LTS x64');
  assert.equal(systemName('linux', '6.8.0', 'arm64', 'PRETTY_NAME=Arch\n'), 'Arch arm64');
  assert.equal(systemName('linux', '6.8.0', 'x64', '#1 SMP build@host'), 'Linux 6.8.0 x64');
});
