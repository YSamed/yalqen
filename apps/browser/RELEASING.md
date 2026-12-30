# Releasing

Yalqen release packages are distributed on GitHub Releases as a DMG/ZIP on macOS, an NSIS installer on Windows, and experimental x64 and arm64 AppImages on Linux.

Releases are automated with [release-please](https://github.com/googleapis/release-please):

1. Every push to `main` updates an open "chore(main): release x.y.z" pull request. It bumps the version in `package.json` and adds the Conventional Commits since the last release to `CHANGELOG.md`. Every release bumps the patch version (`0.2.0` → `0.2.1` → `0.2.2`), whatever the commit types are. To release a minor or major version instead, add a `Release-As: x.y.z` footer to a commit on `main` (for example `Release-As: 0.3.0`).
2. Merging that pull request tags `vx.y.z` and creates a draft GitHub release with the changelog.
3. `.github/workflows/release.yml` runs the macOS, Windows and Linux release workflows. The macOS job signs and notarizes the app and uploads the DMG, ZIP, blockmaps and `latest-mac.yml`. The Windows job uploads the unsigned NSIS installer, blockmap and `latest-win.yml` when the tag includes Windows packaging. The Linux job runs once on an x64 and once on an arm64 Ubuntu 24.04 runner, checks each packaged Chromium sandbox, and uploads the AppImage with `latest-linux.yml` (x64) or `latest-linux-arm64.yml` (arm64) when the tag includes Linux packaging. The arm64 provenance file is `yalqen-x.y.z-linux-arm64.intoto.jsonl`. Each job attaches its own build provenance file.
4. When all three platforms have uploaded their files, the publish job adds the notes from `build/release-notes.md` and publishes the draft. If a platform fails, the release stays a draft; fix the cause and rerun the failed jobs.
5. The publish job then starts the update of the [Homebrew cask](https://github.com/YSamed/homebrew-yalqen). If that call fails, the run shows a warning, the release still succeeds and the tap updates itself on its schedule. The workflow also publishes `yalqen-bin` to the AUR when the `AUR_SSH_PRIVATE_KEY` secret is set (see `packaging/README.md`).

CI runs on the release pull request like on any other one, because release-please opens it with the `AUTO_MERGE_TOKEN` personal access token. Auto-merge leaves it alone; merge it by hand when the checks pass. Its required `electron` check runs the unit tests on Linux, because every other pull request already ran the macOS tests on the same code. Pushes to `main` skip that check for the same reason.

GitHub sometimes has no macOS machine free and drops the job after 15 minutes. `.github/workflows/rerun-no-runner.yml` then reruns it, up to three times. After that, use **Re-run failed jobs** on the run.

### Rebuilding a release

Run Release from the Actions tab with an existing tag to rebuild every platform. It publishes the release at its end, even one that was a draft. Release (macOS), Release (Windows) and Release (Linux) rebuild one platform, replace its files and leave a draft unpublished. All of them need an existing release for the tag.

## What’s New card

The first launch after an update shows a card with the features listed for that exact version in `src/shared/whats-new.ts`. Every feature that users can see gets its place on that card, in the same pull request as the feature:

1. Put the next patch version first in the list, or add to it when it is already there.
2. Add the title and a text of at most two lines to every file in `src/shared/locales/`. Say where to turn the feature on when it is off by default.
3. Draw it in `src/renderer/whats-new/WhatsNewArt.svelte`.

`test/main/app/whats-new.test.mjs` fails the release pull request when its version has a Features section in `CHANGELOG.md` but no card; add the card on `main` and release-please updates the pull request. The test cannot tell whether every single feature is on the card, so compare the two lists before you merge. If the release gets a different number than planned, change it in the list too.

## Announcing a release

```bash
node scripts/release-announcement.mjs          # newest release in CHANGELOG.md
node scripts/release-announcement.mjs 0.2.11   # a given version
```

It prints a short post for X and Bluesky (at most 300 characters) and a longer post for GitHub Discussions, built from the Features, Bug Fixes and Performance entries of that release. Review the text before posting; entries come straight from commit messages.

## Updates

Packaged builds check the GitHub releases with [electron-updater](https://www.electron.build/auto-update) 30 seconds after launch and every 6 hours, unless **Settings › About › Check for updates automatically** turns automatic checks off. A new version downloads in the background (only the changed blocks, using the blockmap) and installs when Yalqen quits, or right away with **Restart** on the update card or in **Settings › About**, which restores every tab.

The check reads platform-specific metadata from the newest release (`latest-mac.yml`, `latest-win.yml`, `latest-linux.yml` or `latest-linux-arm64.yml`). Linux builds that do not run as an AppImage, such as the AUR and Flatpak packages, leave updates to their package manager and say so in Settings › About. On Linux, [a separate workflow](#verifying-linux-updates) checks installing from the settings page; installing on an ordinary quit is not yet verified. Until the publish job publishes the draft, the newest release is still the previous one.

### Verifying Linux updates

Run **Verify Linux updates** from the Actions tab with an older release tag and the latest release tag. Both releases must have an x64 AppImage and Linux build provenance. The arm64 AppImage update path is not covered by this workflow yet. The workflow verifies the downloaded images' attestations and runs the unmodified older package against the real GitHub update feed on Ubuntu 24.04 under Xvfb, using both FUSE and extract-and-run.

To test an upcoming fix before releasing it, enable **candidate**. This builds the current source with the older tag's version so it can discover the latest published update. The older test image is then a locally built candidate, not that official release; the newer image still comes from the official release and its attestation is verified. No candidate is published.

The test uses fresh temporary profiles and copies of the AppImage. It waits for the normal startup check and background download, installs through the settings page, and checks the installed file against the newer release's SHA-256. It also checks automatic relaunch, the running version, preserved settings, renderer sandboxing (`NoNewPrivs=1`, `Seccomp=2`), and rejection of `--no-sandbox` after the update. It repeats with the original filename, after moving the image to a directory containing spaces, and after renaming it to a custom filename containing spaces. Logs and JSON results are attached to the workflow run.

To run it locally on Linux with Node.js 24, the runtime dependencies listed in the workflow, a display and an unlocked keyring:

```bash
node scripts/test-linux-update.mjs /path/to/Yalqen-OLD-x64.AppImage /path/to/Yalqen-NEW-x64.AppImage
```

Set `YALQEN_UPDATE_EXTRACT=1` to use extract-and-run instead of FUSE. Use the official versioned filenames. The newer image must match the latest published release because the packages use their production update feed; a new release published during a run requires fresh inputs. This test does not redirect the feed or exercise a Wayland desktop session.

The published 0.5.12 → 0.5.13 update can install successfully but fail to reopen automatically: the inherited `CHROME_DESKTOP` selector crashes the relaunched Chromium zygote. Reopen the updated AppImage manually in that case. The source fix temporarily clears that selector when invoking the AppImage installer, so the outgoing app must contain the fix to test automatic relaunch successfully.

### Verifying Windows updates

Run **Verify Windows updates** from the Actions tab with an older tag, `v0.5.28` or newer, and a newer one. It checks the attestations of both official installers, installs the older version, updates it with the newer one the way electron-updater does, and checks that Yalqen stays registered as a browser during the update and that uninstalling removes the registration. It does this once for the current user and once for all users. It does not start the app or read the update feed.

### macOS signatures

Squirrel.Mac only installs an update signed by the same Developer ID as the running app, so ad-hoc signed builds cannot update themselves.

## Signing and notarization

The app is signed with a Developer ID and notarized, so it opens on any Mac without a Gatekeeper warning. Nothing is submitted to the App Store.

`scripts/sign-mac.mjs` is electron-builder's signing hook: it adds the VMP signature for Widevine first, because the code signature has to cover it, and then signs the app.

Signing certificate:

| Secret                       | Value                                                                     |
| ---------------------------- | ------------------------------------------------------------------------- |
| `MAC_CERTIFICATE_P12_BASE64` | "Developer ID Application" certificate exported as `.p12`, base64-encoded |
| `MAC_CERTIFICATE_PASSWORD`   | Password of that `.p12`                                                   |

Notarization, with either an Apple ID:

| Secret                        | Value                                              |
| ----------------------------- | -------------------------------------------------- |
| `APPLE_ID`                    | Apple ID email of the developer account            |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password created at appleid.apple.com |
| `APPLE_TEAM_ID`               | Team ID shown in the developer account             |

or with an API key (created under App Store Connect > Users and Access > Integrations; only used for notarization):

| Secret             | Value                         |
| ------------------ | ----------------------------- |
| `APPLE_API_KEY_P8` | Contents of `AuthKey_XXXX.p8` |
| `APPLE_API_KEY_ID` | Key ID                        |
| `APPLE_API_ISSUER` | Issuer ID                     |

Developer ID signing uses hardened runtime with `build/entitlements.mac.plist` (JIT, camera, microphone, location, and disabled library validation so the Google-signed Widevine CDM can load).

Touch ID passkeys need a provisioning profile that grants the keychain group in `build/entitlements.main.mac.plist`:

| Secret                            | Value                                                                      |
| --------------------------------- | -------------------------------------------------------------------------- |
| `MAC_PROVISIONING_PROFILE_BASE64` | Developer ID provisioning profile for `com.yalqen.browser`, base64-encoded |

With it, the build embeds the profile and signs with those entitlements. Without it, the app works but cannot use Touch ID passkeys. Passkeys from iCloud Keychain, password managers and phones need one more entitlement from Apple, which releases do not carry yet; until then `src/main/privacy/system-passkeys.ts` stays off ([issue 745](https://github.com/YSamed/yalqen/issues/745)).

Widevine needs a production VMP signature. `scripts/sign-mac.mjs` and `scripts/sign-win.mjs` run `castlabs_evs.vmp sign-pkg` when `EVS_ACCOUNT_NAME` is set; without it the hook only logs a warning, and the packaged app has no valid VMP signature because flipping the fuses invalidates castLabs' development one. CI signs in with the `EVS_ACCOUNT_NAME` and `EVS_PASSWD` secrets. Create the account once with `python3 -m castlabs_evs.account signup`.

The remaining secrets are for automation, not for signing:

| Secret                | Used for                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------- |
| `AUTO_MERGE_TOKEN`    | Personal access token for release-please, auto-merge and branch updates, so that their changes start workflows |
| `TAP_DISPATCH_TOKEN`  | Starts the update in the Homebrew tap; optional, because the tap also checks every hour                        |
| `AUR_SSH_PRIVATE_KEY` | Publishes `yalqen-bin` to the AUR; not set yet, so the package is not on the AUR                               |

## Without the signing secrets

A fork without these secrets still builds: the app is ad-hoc signed, so on another Mac the first launch is blocked until the user clicks **Open Anyway** under System Settings › Privacy & Security. Such builds cannot update themselves, and camera and microphone permissions may be asked again after each manual update, because an ad-hoc signature changes with every build.

## Local package

```bash
npm run package:mac
```

This signs with a Developer ID certificate from the login keychain when one exists, otherwise it produces an ad-hoc signed build for local use.

## Hardening

The packaged binary has these Electron fuses flipped: `runAsNode`, `NODE_OPTIONS` and `--inspect` are disabled, cookies are encrypted on disk, and the app only loads from an integrity-checked `app.asar`. Code that needs a separate Node process must use a utility process. castLabs signs only [this exact set of fuses](https://github.com/castlabs/electron-releases/wiki/FAQ#can-i-use-electronfuses-with-the-free-version-of-ecs-and-evs); any other combination fails the release with `Binary signature denied`. `grantFileProtocolExtraPrivileges` therefore stays on, and `privacy/local-files.ts` stops `file://` pages from reading other local files.
