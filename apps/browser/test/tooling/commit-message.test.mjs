import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commitMessageProblems } from '../../../../scripts/check-commit-message.mjs';

const passes = (message) => assert.deepEqual(commitMessageProblems(message), [], message);
const fails = (message) => assert.notDeepEqual(commitMessageProblems(message), [], message);

test('conventional commit headers pass', () => {
  passes('fix(packaging): ship zod so the ACP SDK loads in the packaged app');
  passes('feat!: drop the old API');
  passes('refactor: format sizes with one function\n\nBody text.\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
  passes('fix: `Foo` bar');
  passes('fix: 3 things');
  passes(`fix: x\n\nsee https://example.com/${'a'.repeat(120)}`);
  passes('chore(main): release 0.5.26 (#653)');
});

test('merges, reverts, fixups and version tags are not checked', () => {
  passes('Merge branch main into topic');
  passes("Merge remote-tracking branch 'origin/main' into perf/adblock-worker");
  passes('Revert "fix: x"');
  passes('fixup! fix: x');
  passes('1.2.3');
});

test('git comments and the scissors line are left out', () => {
  passes(
    'fix: x\n# Please enter the commit message\n# ------------------------ >8 ------------------------\nFix: diff',
  );
});

test('headers that break the rules fail', () => {
  fails('Fix bug');
  fails('fix: Fix bug');
  fails('fix: bug.');
  fails('nope: x');
  fails('FIX: x');
  fails('fix:no space');
  fails(' fix: x');
  fails('fix(scope): ');
  fails('fix: Start "quoted"');
  passes('fix: "Quoted" start');
  fails('BREAKING CHANGE: x');
  fails(`fix: ${'a'.repeat(100)}`);
  fails(`fix: x\n\n${'a'.repeat(101)}`);
  fails('');
});
