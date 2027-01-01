# Technical details

<p>
  <a href="https://github.com/YSamed/yalqen/actions/workflows/ci.yml"><img src="https://github.com/YSamed/yalqen/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/YSamed/yalqen/actions/workflows/codeql.yml"><img src="https://github.com/YSamed/yalqen/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/YSamed/yalqen"><img src="https://api.scorecard.dev/projects/github.com/YSamed/yalqen/badge" alt="OpenSSF Scorecard"></a>
</p>

[README](../README.md) · English · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md)

How to install, update and remove Yalqen, what it stores and connects to, and how to build it. For features and screenshots, see [yalqen.com](https://yalqen.com).

## Requirements

- **macOS:** macOS 13 Ventura or later on Apple Silicon. Intel Macs are not supported.
- **Linux:** experimental x64 and arm64 AppImages, or build from source with Node.js 24. Initial testing covers Ubuntu with GNOME Wayland; Chromium sandboxing requires working unprivileged user namespaces.
- **Windows:** preview NSIS installer for x64 Windows 10 or later. There is no arm64 package. See [known limitations](#windows-preview).
- **iPhone and iPad:** a separate beta app for iOS 26 or later, [through TestFlight](https://yalqen.com/ios). It connects to Yalqen on your computer over the local network. Its source is not in this repository.

## Install

### macOS

With [Homebrew](https://brew.sh):

```bash
brew install --cask YSamed/yalqen/yalqen
```

Or download the DMG from [Releases](https://github.com/YSamed/yalqen/releases/latest). The app is signed with a Developer ID and notarized, so it opens without a Gatekeeper warning.

### Windows preview

Open the [latest release](https://github.com/YSamed/yalqen/releases/latest), expand **Assets**, and download `Yalqen-<version>-x64.exe`. The installer lets you choose between installing for the current user and for all users.

Known limitations:

- The installer is unsigned, so Windows SmartScreen may show a warning ([#462](https://github.com/YSamed/yalqen/issues/462)).
- CI builds and tests Yalqen on Windows, but the only checks on a real PC come from a volunteer on x64 Windows 11. Windows 10 is untested.
- The translucent glass window is available only on macOS.

### Linux preview

Open the [latest release](https://github.com/YSamed/yalqen/releases/latest) and expand **Assets**. Run `uname -m` if you are not sure which AppImage to choose:

- `x86_64`: download `Yalqen-<version>-x64.AppImage`.
- `aarch64`: download `Yalqen-<version>-arm64.AppImage`.

Make the downloaded AppImage executable with `chmod +x` before opening it.

Or build on Linux with Node.js 24 and Git:

```bash
git clone https://github.com/YSamed/yalqen.git
cd yalqen/apps/browser
npm ci
npm run package:linux -- --publish never
```

The AppImage is written to `apps/browser/build/release/`. Make it executable before opening it. Chromium sandboxing requires working unprivileged user namespaces; Yalqen refuses to run with `--no-sandbox`.

## Updates

On Linux, the AppImage checks for updates, downloads them in the background and installs them when you restart from the update button or quit Yalqen. Restarting to update was tested with the x64 AppImage on Ubuntu 24.04 with X11; the arm64 AppImage, installing on an ordinary quit and Wayland are not yet verified. Versions up to 0.5.13 may not reopen after the update; open the AppImage again in that case. To update manually instead, turn off **Settings › About › Check for updates automatically**, then download the newer AppImage, or update your checkout and rebuild it.

On Windows, Yalqen checks for updates, downloads them in the background and installs them when you restart from the update button or quit. A volunteer confirmed the update prompt and restart for per-user and all-users installs; updating from 0.5.26 to 0.5.27 kept tabs and settings.

On macOS, Yalqen checks for updates in the background and installs them on restart. To update through Homebrew instead:

```bash
brew upgrade --cask yalqen
```

## Uninstall

Removing the app keeps [your data](#your-data), so a later installation finds it again. To remove the data as well, delete its folder.

- **macOS:** run `brew uninstall --cask yalqen`, or quit Yalqen and move it to the Trash. `brew uninstall --zap --cask yalqen` also moves the data to the Trash.
- **Windows:** open Settings › Apps › Installed apps, find Yalqen and choose **Uninstall**.
- **Linux:** delete the AppImage.
- **Sites installed as apps:** remove them first under **Tab › Installed web apps**, which also deletes their launchers. Otherwise delete the launchers yourself: `~/Applications/Yalqen Apps` on macOS, the **Yalqen Apps** folder of the Start menu on Windows, and `yalqen-app-*.desktop` in `~/.local/share/applications` on Linux.

## Your data

Yalqen has no account and no server of its own. It keeps your data in one folder on your computer:

| System  | Folder                                                    |
| ------- | --------------------------------------------------------- |
| macOS   | `~/Library/Application Support/yalqen-electron-prototype` |
| Windows | `%APPDATA%\yalqen-electron-prototype`                     |
| Linux   | `~/.config/yalqen-electron-prototype`                     |

| What                                       | File                                                    | Encrypted                                    |
| ------------------------------------------ | ------------------------------------------------------- | -------------------------------------------- |
| Settings, open tabs, spaces                | `settings.json`, `tabs.json`, `workspaces.json`         | No                                           |
| History                                    | `history.db` (SQLite)                                   | No                                           |
| Bookmarks, reading list, list of downloads | `bookmarks.json`, `reading-list.json`, `downloads.json` | No                                           |
| Site permissions                           | `permissions.json`                                      | No                                           |
| Extensions and their permissions           | `extensions.json`                                       | No                                           |
| Reader view, for each site                 | `reader.json`                                           | No                                           |
| Sites installed as apps                    | `web-apps.json`, `web-app-icons/` (Windows, Linux)      | No                                           |
| What extensions add to right-click menus   | `extension-menus.json`                                  | No                                           |
| Last proxy set by a VPN extension          | `extension-proxy.json`                                  | No                                           |
| Passwords                                  | `passwords.json`                                        | The password; the site and user name are not |
| Saved addresses and cards                  | `autofill.json`                                         | Yes                                          |
| Cookies                                    | in `Partitions/`                                        | Yes                                          |

- **Encryption:** the key is in the macOS Keychain, Windows DPAPI or the Linux keyring. A copy of the folder does not open the encrypted parts on another computer. Without a keyring on Linux, Yalqen does not save passwords.
- **Moving to another computer:** use **Settings › General › Settings file** or **Sync folder**, **Export CSV…** in **Settings › Passwords**, and **Export Bookmarks as HTML…** on the bookmarks page. The CSV file holds readable passwords; delete it after the import.
- **Sync folder:** Yalqen writes spaces, pinned tabs and settings as readable JSON to `Yalqen Sync` in the folder you choose. History, passwords, open tabs, agent access and the proxy stay on the computer.
- **Profiles:** a persistent profile has its own copy of these files in `profiles/`. A space with its own profile keeps its history, bookmarks, reading list, passwords and permissions in `space-data/`; they are deleted with the space.
- **Private and developer windows:** visits are not added to the history. Cookies and site data stay in memory and are gone when the last such tab or window closes.
- **Damaged files:** Yalqen restores settings, tabs, spaces, bookmarks, passwords and autofill data from the `.bak` copy of the last good start, and keeps the damaged file as `.corrupt`.
- **Crashes:** nothing is uploaded. **View › Show Crash Log** shows `crash-log.txt`, which names no sites. The `.dmp` files in `Crashpad/` can contain page content, so do not share them.

## Network connections

Yalqen collects no usage data. Besides the sites you open and what they and your extensions load, it connects to:

| Service                                        | When                                                                                                                                                                                    | How to turn it off                                                                         |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Your search engine, or the site you are typing | A connection opens early, when you open the address bar or type. The search engine gets your text only when you press Enter; suggestions come from your own tabs, bookmarks and history | Choose the search engine in **General**                                                    |
| DNS                                            | For every site name. **Automatic** uses your system's DNS provider, encrypted if it supports that                                                                                       | **Advanced › Secure DNS** (Cloudflare, Google, Quad9 or off)                               |
| `cdn.ghostery.com`, `filters.adtidy.org`       | Ad blocker lists, every day                                                                                                                                                             | **Privacy › Ad blocker**                                                                   |
| `hole.cert.pl`, `raw.githubusercontent.com`    | Lists of phishing sites, every 5 minutes, and of harmful files, every day. Pages and files are checked on your computer                                                                 | **Privacy › Phishing and malicious download protection**                                   |
| GitHub Releases                                | App updates, 30 seconds after launch and every 6 hours. The update library sends a random installation ID, which Yalqen does not use                                                    | **About › Check for updates automatically**                                                |
| `clients2.google.com`                          | Updates of store extensions, 60 seconds after launch and every 6 hours                                                                                                                  | **Extensions › Automatically update store extensions**                                     |
| Google's component server                      | The Widevine module for protected video, on the first launch, and its updates                                                                                                           | Set **Privacy › Default permissions › Protected content (DRM)** to **Block**, then restart |
| Google's download server                       | Spell check dictionaries, once per language. Windows and Linux only                                                                                                                     | —                                                                                          |
| `translate.googleapis.com`                     | The text, when you translate a page or a selection. The connection opens when you right-click a selection                                                                               | **General › Page translation**                                                             |
| `mail.google.com`                              | Unread mail, when you rest the pointer on a Gmail tab or favorite                                                                                                                       | —                                                                                          |
| `api.frankfurter.dev`                          | Exchange rates, when you type a currency conversion in the address bar. The amount is not sent                                                                                          | —                                                                                          |
| The source of each live folder                 | 15 seconds after launch and every 30 minutes                                                                                                                                            | Remove the live folder                                                                     |
| Anthropic, OpenAI or Google                    | When you use the AI panel. See [what is sent](../.github/SECURITY.md#agent-connection)                                                                                                  | Do not use the panel                                                                       |
| Your iPhone                                    | On the local network, after you connect it. See [how it is protected](../.github/SECURITY.md#iphone-link)                                                                               | **General › iPhone › Disconnect**                                                          |

**Advanced › Proxy server** covers pages, extensions and these connections, except the AI panel and the iPhone. While it is off, a [VPN extension](#vpn-extensions) can cover the same.

## Chrome Web Store compatibility

Extensions work in regular windows. They do not run in private or developer windows, or in spaces with their own profile. The connection of a [VPN extension](#vpn-extensions) covers those windows too.

An extension can ask for another permission later, for example for one more site. Yalqen shows what it asks for and changes nothing until you allow it. The extension then restarts within a few seconds. It may ask you to unlock it again, and tabs that were already open need a reload before it works there.

Some extensions add items to the menu of their button, for example to turn them on for a site. Right-click the extension in the sidebar when it is pinned there, or click the three dots beside it in the extensions menu.

These workflows passed in an isolated macOS Apple silicon profile on November 26, 2026, using the Yalqen 0.5.0 app bundle code with castLabs Electron 45.2.1+wvcus (Chromium 156.0.8078.75). The test used the original Chrome Web Store packages and Yalqen’s store installer.

| Extension                                                                                               | Version        | Verified workflow                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Bitwarden Password Manager](https://chromewebstore.google.com/detail/nngceckbapebfimnlniiiahkandclblb) | 2026.11.0      | Opened the extension popup, selected **Fill** for a saved login and verified that both empty form fields received the expected username and password. The encrypted test vault ran on a local HTTPS fixture with dummy credentials.        |
| [uBlock Origin Lite](https://chromewebstore.google.com/detail/ddkjiahejlhfcafbddmgiahcphecmpfh)         | 2026.1124.1811 | With Yalqen’s built-in blocker off, a script served at `ad.doubleclick.net` reached the local test server before installation. With the extension enabled, the browser blocked the same request and the server received no second request. |
| [Dark Reader](https://chromewebstore.google.com/detail/eimadpbcbfnmbkopoojfekhnkhdbieeh)                | 4.9.135        | The extension inserted its stylesheet into a light test page and changed the computed background color from `rgb(255, 255, 255)` to `rgb(24, 26, 27)`.                                                                                     |

The test used the default browser session. This run covered macOS. Windows and Linux were untested.

## VPN extensions

Yalqen has no VPN of its own. A VPN extension from the Chrome Web Store, such as [Proton VPN](https://chromewebstore.google.com/detail/jplgfhpmjnbigmhklmmbgecoobifkmpa), can send Yalqen's traffic through its provider's server. The provider decides whether you need an account.

- **What it covers:** pages in every window of the persistent profile you installed it in, also private and developer windows and spaces with their own profile, and [Yalqen's own connections](#network-connections). The VPN server looks up the site names. The AI panel, the iPhone link and other programs on your computer do not use the VPN.
- **Other persistent profiles:** they run separately, each with its own extensions. Install the extension in every profile that needs the VPN.
- **When the VPN server does not answer:** pages fail instead of using your normal connection. Pick another server in the extension, or disconnect it. Once the extension connects again, those pages load by themselves.
- **After a restart:** Yalqen uses the last server again before the first page loads.
- **Who controls the proxy:** **Settings › Advanced › Proxy server** shows the name of the extension. When you turn that setting on, it replaces the VPN.

Known limitations:

- Calls, downloads and live connections that started before you connected stay outside the VPN. Reload those tabs after you connect, and start the downloads again.
- A tab that was open before you installed the extension can still ask your DNS provider for site names that its page lists in advance. Restart Yalqen once after the installation.
- In calls, sound and picture use the VPN, but your DNS provider sees the name of the call server. Calls do not connect when the service offers no TCP relay.
- Yalqen always keeps calls on the VPN while one is connected, so the extension's own WebRTC switch changes nothing.
- The Widevine module for protected video cannot be downloaded or updated while a VPN is connected that asks for a password, as Proton VPN does.
- The extension can leave out addresses. Proton VPN leaves out its account server and your local network.
- If `extension-proxy.json` is damaged, the first page after a restart can load without the VPN.

On December 28, 2026, Proton VPN 1.3.17 passed these checks in an isolated macOS Apple silicon profile, using a development build with castLabs Electron 45.5.0+wvcus and a Proton account:

| Check                  | Result                                                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Address that sites see | A Proton VPN address in regular and private windows and in a space with its own profile                                                                                     |
| Use for 21 minutes     | 154 requests without an error, while the extension renewed its password twice. Direct connections went only to Proton's servers, and DNS lookups only asked for their names |
| Restart                | The first page loaded through the VPN                                                                                                                                       |

1VPN 4.3.2 and VeePN 6.0.2 also connected, each in a new profile. Windows and Linux were not tested.

## DRM playback

Yalqen uses castLabs Electron 45.5.0+wvcus, which downloads the Widevine CDM (software, L3) on first launch. Releases after 0.5.0 are VMP-signed for production through a castLabs EVS account; 0.5.0 and earlier carry only the castLabs development signature, which production streaming services reject.

On November 26, 2026, a production VMP-signed copy of the 0.5.0 macOS Apple silicon app bundle passed these checks in an isolated profile:

| Check                         | Result                                                                                                                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `castlabs_evs.vmp verify-pkg` | `Signature is valid: streaming, 1330 days left`                                                                                                                                                                                                  |
| Widevine CDM                  | Version 4.10.3112.0 downloaded on first launch. `navigator.requestMediaKeySystemAccess('com.widevine.alpha', …)` resolved.                                                                                                                       |
| Encrypted playback            | Shaka Player 4 played the Widevine-encrypted [Angel One](https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine/dash.mpd) DASH stream with a license from Shaka's test proxy: 12 s of playback, 303 decoded frames, no media error. |
| Spotify                       | A Spotify Free account played a track in the [Spotify web player](https://open.spotify.com/). The `widevine-license/v1/application-certificate` and `widevine-license/v1/audio/license` requests both returned HTTP 200.                         |

Netflix and Disney+ were not tested. Services that reserve HD or 4K for hardware DRM cap the resolution. Windows and Linux were untested. Widevine has no module for Linux on arm64, so protected video does not play there.

## Passkeys on macOS

Yalqen can create passkeys and unlock them with Touch ID (**Settings › Privacy › Touch ID passkeys**). They stay on this Mac. Passkeys from iCloud Keychain, password managers or a phone do not work yet, because Apple has to allow that for each browser ([#745](https://github.com/YSamed/yalqen/issues/745)).

## Development

The app lives in `apps/browser`. Use Node.js 24 on macOS, Linux or Windows; Windows also needs [Git for Windows](../.github/CONTRIBUTING.md#testing-windows).

```bash
cd apps/browser
npm ci
npm start
```

| Command                                               | What it does                                                      |
| ----------------------------------------------------- | ----------------------------------------------------------------- |
| `npm start`                                           | Build and open the app                                            |
| `npm run dev`                                         | Open the app with live reload for the interface in `src/renderer` |
| `npm run check:static`                                | Lint, format check and typecheck                                  |
| `npm run test:macos`, `test:windows`, `test:linux`    | Shared unit tests and the ones for that system                    |
| `npm run check`                                       | `check:static` and all unit tests; passes only on macOS           |
| `npm run test:runtime`                                | Build the app and test it in Electron                             |
| `npm run check:tab-organize`                          | Build the app and test the **Organize tabs** command, end to end  |
| `npm run format`                                      | Format all files                                                  |
| `npm run bench`                                       | Measure startup, page loads, the command bar and idle use         |
| `npm run bench:backend`, `bench:interface`            | Measure only the main process code or only the interface          |
| `npm run package:mac`, `package:win`, `package:linux` | Build a package into `build/release/`; add `-- --publish never`   |

Read [CONTRIBUTING.md](../.github/CONTRIBUTING.md) for Git hooks, commit messages and pull requests.

## Further reading

- [Architecture](architecture.md): processes, windows, sessions, folders and where to start in the code
- [Design system](design-system.md): colors, type, spacing and motion of the interface
- [Contributing](../.github/CONTRIBUTING.md): setup, tests, commits and pull requests
- [Releasing](../apps/browser/RELEASING.md): release steps, signing and update tests
- [Linux packages](../packaging/README.md): AUR and Flathub
- [Security policy](../.github/SECURITY.md): reporting a problem, the agent connection and the iPhone link
- In Turkish: [project map](project-structure.tr.md) and [performance analysis of December 2026](optimization-analysis.md)

## License

- Yalqen is released under the [MIT License](../LICENSE).
- Bundled libraries and downloaded filter lists keep their own licenses, see [THIRD_PARTY_NOTICES.md](../apps/browser/THIRD_PARTY_NOTICES.md).
- The Yalqen name and logo are not covered by the MIT License.
