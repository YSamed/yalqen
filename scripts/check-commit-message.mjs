#!/usr/bin/env node
// Checks a commit message against the Conventional Commits rules (same results as the commitlint setup it replaced).
import fs from "node:fs";
import { pathToFileURL } from "node:url";

export const TYPES = [
  "build",
  "chore",
  "ci",
  "docs",
  "feat",
  "fix",
  "perf",
  "refactor",
  "revert",
  "style",
  "test",
];
const MAX_LENGTH = 100;
const HEADER = /^(\w+)(?:\(([^()\r\n]+)\))?!?: (.*)$/;
const IGNORED = [
  /^((Merge pull request)|(Merge (.*?) into (.*?)|(Merge branch (.*?))))(?:\r?\n|$)/,
  /^(Merge tag (.*?))(?:\r?\n|$)/,
  /^(R|r)evert (.*)/,
  /^(R|r)eapply (.*)/,
  /^(amend|fixup|squash)!/,
  /^(Merged (.*?)(in|into) (.*)|Merged PR (.*): (.*))/,
  /^Merge remote-tracking branch(\s*)(.*)/,
  /^Automatic merge(.*)/,
  /^Auto-merged (.*?) into (.*)/,
  /^v?\d+\.\d+\.\d+(?:[-+][\w.-]+)?\s*$/,
];
// Long lines are fine when they hold a link or a trailer with an email address.
const URL = /\bhttps?:\/\/\S+/;
const TRAILER_EMAIL = /^[\w-]+:\s.*<[^<>\s@]+@[^<>\s@]+>\s*$/;

export function cleanMessage(raw) {
  const scissors = raw.search(/^# -+ >8 -+$/m);
  return (scissors === -1 ? raw : raw.slice(0, scissors))
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("#"))
    .join("\n")
    .replace(/^(?:[ \t]*\n)+/, "")
    .trimEnd();
}

function startsUpperCase(subject) {
  if (!/^[\p{Ll}\p{Lu}\p{Lt}]/u.test(subject.trimStart())) return false;
  // Quoted text may hold proper names, so it does not count.
  const text = subject
    .replace(
      /`.*?`|".*?"|(?<![\p{L}\p{M}\p{N}])'.*?'(?![\p{L}\p{M}\p{N}])/gu,
      "",
    )
    .trim();
  if (text === "" || /^\d/.test(text)) return true;
  return text[0] !== text[0].toLowerCase();
}

export function commitMessageProblems(raw) {
  const message = cleanMessage(raw);
  if (message === "") return ["the message is empty"];
  if (IGNORED.some((pattern) => pattern.test(message))) return [];
  const [header, ...rest] = message.split("\n");
  const problems = [];
  if (/^BREAKING[ -]CHANGE:/.test(header)) {
    problems.push(
      "mark a breaking change with ! after the type or a BREAKING CHANGE footer, not in the header",
    );
  }
  if (header.length > MAX_LENGTH)
    problems.push(`the header is longer than ${MAX_LENGTH} characters`);
  if (header !== header.trim())
    problems.push("the header starts or ends with spaces");
  const match = HEADER.exec(header);
  if (!match) {
    problems.push(
      `the header must look like "type: summary" or "type(scope): summary" (types: ${TYPES.join(", ")})`,
    );
    return problems;
  }
  const [, type, , subject] = match;
  if (!TYPES.includes(type))
    problems.push(`"${type}" is not one of ${TYPES.join(", ")}`);
  if (subject.trim() === "") problems.push("the summary is empty");
  else {
    if (subject.endsWith(".")) problems.push("the summary ends with a period");
    if (startsUpperCase(subject))
      problems.push("the summary starts with a capital letter");
  }
  const long = rest.find(
    (line) =>
      line.length > MAX_LENGTH && !URL.test(line) && !TRAILER_EMAIL.test(line),
  );
  if (long !== undefined)
    problems.push(`a line of the body is longer than ${MAX_LENGTH} characters`);
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const file = process.argv[2];
  if (!file) {
    console.error("usage: check-commit-message.mjs <commit message file>");
    process.exit(2);
  }
  const problems = commitMessageProblems(fs.readFileSync(file, "utf8"));
  for (const problem of problems) console.error(`✖ ${problem}`);
  process.exit(problems.length > 0 ? 1 : 0);
}
