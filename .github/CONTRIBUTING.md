# Contributing to Yalqen

Thanks for your interest in improving Yalqen.

## Before you start

- For bugs, search [existing issues](https://github.com/YSamed/yalqen/issues) first, then open one using the bug report template.
- For questions and ideas, use [Discussions](https://github.com/YSamed/yalqen/discussions).
- For larger changes or new features, open an issue to discuss the idea before writing code.
- Never report security vulnerabilities in public issues; follow [SECURITY.md](SECURITY.md).
- To find your way around the code, read the [architecture overview](../docs/architecture.md); it has a table of where to start for each kind of change.

## Development setup

Requires Node.js 24 and Git on macOS, Linux or Windows. Linux support is experimental; initial testing covers Ubuntu with GNOME Wayland. Windows support is in preview for x64 Windows 10 or later; see [Testing Windows](#testing-windows).

```bash
npm install
cd apps/browser
npm ci
npm start
```

Running `npm install` at the repository root sets up Git hooks: commit messages are checked against Conventional Commits by `scripts/check-commit-message.mjs`, staged files are linted and formatted with ESLint and Prettier, and typecheck and tests run before each push.

## Running tests

From `apps/browser`, use `npm run test:macos`, `npm run test:windows`, or `npm run test:linux` to run the shared unit tests and the selected platform's tests in `test/platform/`. Platform unit tests use controlled dependencies, so you can also run another platform's cases locally. Use `npm test` for all three suites; its macOS quarantine test calls the real `/usr/bin/xattr`, so `npm test` and `npm run check`, which includes it, pass only on macOS. The pre-push hook runs the shared tests and your system's suite.

Run `npm run test:runtime` on the target operating system to build the app and exercise Electron. CI reuses the main process and preloads from the unit tests, builds the renderer once, and runs `node scripts/test-runtime.mjs`. Linux CI runs it under Xvfb. The runner starts up to four test files at once and retries a failed file alone; set `RUNTIME_TEST_JOBS=1` to run them one at a time.

After `npm run build`, you can rerun a single test while editing its assertions, for example `node --test test/main/tabs/tab-lifecycle.test.mjs` or `npm exec electron -- test/runtime/app/persistent-profiles.mjs`. Rebuild when the application source changes.

## Testing Linux

In `apps/browser`, run `npm run check:static` and `npm run test:linux` for the standard checks, and `npm run package:linux -- --publish never` to build an AppImage in `build/release/`. Test the packaged app as well as the development build. Chromium sandboxing requires working unprivileged user namespaces; Yalqen refuses to start with `--no-sandbox`.

When reporting a Linux issue, include your distribution and version, CPU architecture, desktop environment, display server (Wayland or X11), Yalqen version or commit, and steps to reproduce. Do not include credentials or private browsing data in logs.

Share platform test results in the [Linux preview discussion](https://github.com/YSamed/yalqen/discussions/280). Contributions for additional distributions and desktop environments are welcome.

## Testing Windows

Install Node.js 24 and [Git for Windows](https://git-scm.com/download/win). Yalqen runs terminal commands and coding agents through the Git Bash that Git for Windows installs; the WSL `bash.exe` in `System32` is not used. Run the setup commands above in PowerShell or Git Bash.

In `apps/browser`, run `npm run check:static` for lint, format and types, `npm run test:windows` for the unit tests and `npm run test:runtime` for the Electron tests. `npm run package:win -- --publish never` builds an unsigned installer in `build/release/`, which the Windows CI job also uploads. See the [known limitations](../docs/README.md#windows-preview) before you report an issue.

When reporting a Windows issue, include your Windows version and build, CPU architecture, Yalqen commit, and steps to reproduce. Do not include credentials or private browsing data in logs.

## Making changes

1. Fork the repository and create a branch from `main`.
2. Keep each pull request focused on a single change.
3. Add or update tests in `apps/browser/test` for behavior changes. Add a feature that users can see to the [What’s New card](../apps/browser/RELEASING.md#whats-new-card) of the next version.
4. In `apps/browser`, run `npm run format`, then `npm run check:static` (lint, format and types) and your system's tests: `npm run test:macos`, `npm run test:windows` or `npm run test:linux`. On macOS, `npm run check` runs all of it at once.
5. Open a pull request and fill in the template. Pull requests are squashed into one commit on `main`. It takes your commit's title when there is only one commit, and the pull request's title otherwise, so write both by the [commit message rules](#commit-messages). Type-specific templates are available for [bug fixes](PULL_REQUEST_TEMPLATE/bugfix.md), [features](PULL_REQUEST_TEMPLATE/feature.md) and [refactors](PULL_REQUEST_TEMPLATE/refactor.md); append `?template=feature.md` to the pull request URL to use one.

## Measuring performance

Run `npm run bench` in `apps/browser` to measure startup, page loads, the command bar and idle cost from fresh temporary profiles; `npm run bench -- --help` lists the options. Records are appended to `bench/results/` as JSONL and a median summary is printed. Compare against a run on `main` before and after a performance change.

## Releasing

Releases are cut by release-please from the commit history; [RELEASING.md](../apps/browser/RELEASING.md) covers signing, notarization and publishing.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>: <imperative summary>
```

`type` is one of `feat`, `fix`, `chore`, `refactor`, `docs`, `test`, `perf`, `style`, `build` or `ci`. A scope is optional: `feat(passkeys): …`. Start the summary with a lowercase letter and leave out the trailing period, for example `fix: restore pinned tabs after crash`. Keep the first line, and each line of the body without a link, within 100 characters.

`feat`, `fix` and `perf` entries appear in the release notes, so write them for the people who use Yalqen.

## Code style

- ESLint, Prettier and TypeScript settings in the repository are the source of truth.
- Prefer clear names and small functions over explanatory comments; comment only when the reason is not obvious from the code.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](../LICENSE).
