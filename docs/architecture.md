# Architecture

Yalqen is an Electron app in `apps/browser`. This page maps the source tree so a change can start in the right module.

## Repository layout

Run the desktop app from `apps/browser/`. Its `package.json` owns build, test and packaging commands. The root package installs Git hooks from `.husky/` and uses `scripts/` for commit checks. CI and release workflows live in `.github/workflows/`. The [packaging directory](../packaging/) holds Linux distribution recipes.

Inside the app, `native/` holds the macOS modules (full screen title bar, scroll gestures and system passkeys) and `vendor/` holds the node-gyp compatibility shim. Keep compiled files in `dist/` and packaged releases in `build/release/`. The rest of `build/` contains versioned inputs.

## Where to start

Paths in the last column are relative to `apps/browser/src`, except `test/`.

| To change                               | Start in                                                                                                                   | Then look at                                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Startup or sessions                     | [main.ts](../apps/browser/src/main/main.ts)                                                                                | `main/app/`: launch, sessions, profiles and updates                                             |
| How tabs behave                         | [tabs.ts](../apps/browser/src/main/tabs/tabs.ts)                                                                           | `main/tabs/` for events, saving, memory and media; `renderer/window/` for the tab rows          |
| The window or the sidebar               | [window.ts](../apps/browser/src/main/window/window.ts), [App.svelte](../apps/browser/src/renderer/window/App.svelte)       | `renderer/window/TabPanel.svelte`, `Toolbar.svelte` and `main/window/`                          |
| A setting                               | [settings-types.ts](../apps/browser/src/shared/settings-types.ts), [settings.ts](../apps/browser/src/main/app/settings.ts) | `main/app/settings-ipc.ts`, `renderer/settings/`, `shared/locales/` and `test/main/app/`        |
| The address bar or search               | [main/address-bar/](../apps/browser/src/main/address-bar)                                                                  | `renderer/command-bar/` and `preload/command-preload.ts`                                        |
| History, bookmarks, downloads or spaces | [main/library/](../apps/browser/src/main/library)                                                                          | `main/pages/` and `renderer/public/` for the internal pages, `main/storage/` for the JSON files |
| Permissions, passwords or blocking      | [main/privacy/](../apps/browser/src/main/privacy)                                                                          | `preload/password-fields.ts`, `renderer/autofill-picker/` and `renderer/prompt/`                |
| Extensions                              | [main/extensions/](../apps/browser/src/main/extensions)                                                                    | `preload/extension-apis/` and `test/runtime/extensions/`                                        |
| The AI panel, terminal or agent tools   | [main/agent-bridge/](../apps/browser/src/main/agent-bridge)                                                                | `renderer/agent/`, `shared/agent.ts` and `main/window/agent-panel-ipc.ts`                       |
| Colors, controls or translations        | [tokens.css](../apps/browser/src/renderer/public/tokens.css), [i18n.ts](../apps/browser/src/shared/i18n.ts)                | [Design system](design-system.md), `renderer/ui/` and `shared/locales/`                         |

The [Turkish project map](project-structure.tr.md) lists the modules inside the tab, window, extension and chat code one by one.

## Processes

| Process          | Code                                                                                                                 | Role                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Main             | `src/main`                                                                                                           | Windows, tabs, sessions, stores, internal `yalqen://` pages, IPC and network policy                                                   |
| Window interface | `src/renderer/window`                                                                                                | Svelte tab panel and toolbar, one per window, drawn behind the page views                                                             |
| Sidebar pet      | `src/renderer/pet`                                                                                                   | Behavior, pixel art and drawing of the optional tortoise under the tab list                                                           |
| Overlays         | `src/renderer/command-bar`, `find-bar`, `confirm`, `prompt`, `autofill-picker`, `import-screen`, `peek`, `whats-new` | Cards drawn above the page in their own `WebContentsView`. The ones from `app/window-overlays.ts` are shared and move between windows |
| Settings         | `src/renderer/settings`                                                                                              | Svelte page served at `yalqen://settings`, opened in its own window by `window/settings-window.ts`                                    |
| Internal pages   | `src/main/pages`, `src/renderer/public`                                                                              | New tab, history, bookmarks, downloads and error pages, built by the main process                                                     |
| Web pages        | `src/preload/page-preload.ts`                                                                                        | Sandboxed preload for every tab: gestures, password autofill, settings and web store bridges                                          |
| Page scripts     | `src/page-scripts`                                                                                                   | Injected into a page only when needed: component inspector, link letters, reader, dark mode and mini player                           |

The main process pushes a complete `BrowserState` to each window interface as a JSON string, which crosses the context bridge without the deep copy an object would need. `src/shared/browser-state.ts` keeps unchanged tabs and arrays stable on arrival, and `App.svelte` splits the state into one signal per field, so a title or download update only re-renders what changed. The agent chat sends its transcript the same way, and `src/shared/chat-snapshot.ts` keeps the unchanged messages, so a streamed reply re-renders only its own text.

`YalqenWindow` starts loading the window interface before it creates the native window, and the interface reports its layout before it renders the tab rows. The window is shown once the interface has drawn that layout: a page in a hidden window does not draw, so background throttling is off for the interface until then.

## Sessions

`app/sessions.ts` decides what a tab shares with other tabs:

| Session                      | Partition            | Extensions | Ad blocker | Third-party cookies | Data                                                                                                                    |
| ---------------------------- | -------------------- | ---------- | ---------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Regular windows              | `persist:daily`      | Yes        | Yes        | As in Settings      | Saved                                                                                                                   |
| A space with its own profile | `persist:space-<id>` | No         | Yes        | As in Settings      | Saved apart, with its own history, bookmarks, reading list, passwords, autofill and permissions; deleted with the space |
| Private tabs                 | `private`            | No         | Yes        | As in Settings      | In memory; cleared when the last private tab or window closes                                                           |
| Developer tabs               | `developer`          | No         | No         | Allowed             | In memory; cleared when the last developer tab or window closes                                                         |
| The interface                | default session      | No         | No         | —                   | Serves `yalqen://interface`; no web page uses it                                                                        |

The phishing and download protection covers every session that loads web pages. A persistent profile is not a session: it runs as a separate copy of the app with its own data folder (`app/profiles.ts`). Local HTML, XHTML and SVG files open through `yalqen-local:`, which gives each document its own origin (`pages/local-pages.ts`). Files that stay on `file:` cannot run script (`privacy/local-files.ts`).

## Main process

`src/main/main.ts` creates the stores and sessions, then wires them together. Everything else lives in a domain folder:

| Folder          | Contents                                                                                                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/`          | Application wiring: launch, sessions, persistent profiles, settings store and IPC, menu, paths, default browser, updater, sync wiring, crash log                                       |
| `window/`       | `YalqenWindow`, its menus, page capture, import dialogs, find bar, navigation hint, wallpaper and glass                                                                                |
| `tabs/`         | `TabManager` and its parts: tab records, freezing, auto reload, translation, page placement, persistence                                                                               |
| `address-bar/`  | Command bar view, input resolution, search engines, suggestions and preconnect                                                                                                         |
| `pages/`        | `yalqen://` router, one module per internal page, error pages and internal navigation commands                                                                                         |
| `library/`      | History, bookmarks, reading list, downloads, favorites, spaces, live folders, boosts, easels, web apps, browser import, folder sync, iPhone link and data clearing                     |
| `privacy/`      | Ad blocking, phishing and download protection, HTTPS-only, secure DNS, proxy, certificate exceptions, third-party cookies, permissions, site storage, passwords, autofill and passkeys |
| `extensions/`   | Unpacked and Chrome Web Store extensions, their popup, IPC, ZIP extraction and the proxy a VPN extension sets                                                                          |
| `agent-bridge/` | Agent connections, projects, conversations, terminal sessions, floating chat and page inspection tools                                                                                 |
| `devtools/`     | Developer commands, device emulation, page overrides through the DevTools protocol and request rules                                                                                   |
| `storage/`      | Debounced, atomic JSON files with a backup copy, used by most stores. History (`history.db`) and the list of persistent profiles (`browser-profiles.sqlite`) are SQLite databases      |
| `bench/`        | Instrumentation enabled only by the benchmark harness, and never in a packaged app                                                                                                     |

Modules depend on interfaces they are handed rather than on `main.ts`, for example `SettingsIpcHost` or `AppMenuHost`. Files that need the compiled preloads or renderer pages resolve them through `app/paths.ts`.

Work that would stop the windows, such as parsing filter lists, unpacking an extension or compressing a screenshot, runs in a worker thread through `app/worker-job.ts`. Each `*-worker.ts` file sits next to the module whose function it runs.

## Renderer

| Folder             | Contents                                                                               |
| ------------------ | -------------------------------------------------------------------------------------- |
| `ui/`              | Primitives shared by every page: buttons, fields, selects, switches and icons          |
| `chrome/`          | State subscription and root theme shared by the window interface and the floating chat |
| `window/`          | The window interface: `App`, `TabPanel`, `Toolbar` and device controls                 |
| `agent/`           | Chat, terminal, project controls and the floating panel                                |
| `settings/`        | The settings shell, one component per pane, `SettingRow` and `SettingToggle`           |
| `command-bar/`     | Address bar overlay                                                                    |
| `find-bar/`        | Find-in-page overlay                                                                   |
| `import-screen/`   | Overlay that imports another browser’s data                                            |
| `whats-new/`       | Card that shows a new version’s features once after an update                          |
| `autofill-picker/` | Autofill suggestions shown over a form field                                           |
| `confirm/`         | In-app confirmation dialog                                                             |
| `peek/`            | Peek Link preview of a link without leaving the page                                   |
| `prompt/`          | Site permission prompts and card menus shown over a page                               |
| `public/`          | Templates and scripts for the internal pages served by the main process                |

Keep HTML entries at the root of `src/renderer/` so their public URLs stay stable. Each loads `main.ts` from its component folder. Most folders match the HTML name. The exceptions are `index → window`, `chat → agent`, `command → command-bar`, `find → find-bar` and `import → import-screen`.

Vite builds eleven renderer entry points: `index.html`, `settings.html`, `command.html`, `chat.html`, `find.html`, `confirm.html`, `prompt.html`, `autofill-picker.html`, `import.html`, `peek.html` and `whats-new.html`. The main process serves them, except the settings page, from `yalqen://interface` on the default session, which no web page uses. Docked and floating chat views share each conversation’s in-memory draft through the main process.

## Tests and benchmarks

Tests in `apps/browser/test` mirror the source tree (`test/main/library/history.test.mjs` covers `src/main/library/history.ts`) and import the compiled modules from `dist/`, so `npm test` builds the main process and preloads first. `test/renderer/pet` imports its TypeScript source directly, which needs Node 22.18 or later. `npm run test:runtime` runs each scenario in its own Electron process. Group scenarios in `test/runtime/<domain>/` and keep the shared `openInterface` scenarios at the runtime root. The runner descends into subdirectories and skips `fixtures/` at every level.

`test/helpers/interface-harness.mjs` opens the built window interface in a hidden window with a fixed state, answers its IPC requests, records the actions it sends and drives it with real mouse and keyboard events. Its `openTabs` puts the interface over a real `TabManager`. A unit test that needs files takes a folder from `tempFolder` in `test/helpers/temp-folder.mjs`, which removes it after the last delayed save; the runtime runner gives every test its own temporary folder. Benchmarks in `apps/browser/scripts` read their page list from `apps/browser/bench/pages.txt`, write results to the ignored `bench/results/`, and accept `--module-dir` or `--renderer-dir` to compare a preserved baseline build; `scripts/main-module.mjs` also resolves builds from before the domain folders existed.

## Shared styles

`src/renderer/public/tokens.css` holds the colors shared by the window interface, the settings page, the internal `yalqen://` pages and error pages, with `light-dark()` choosing the light or dark value. `app.css` imports it, the main process inlines it with `controls.css` into internal pages through the `__YALQEN_STYLES_SLOT__` marker (their CSP allows only inline styles), and error pages receive it as their `theme`. A page keeps a local value only where it differs on purpose, such as the stronger dark border on the history, bookmarks and downloads pages, or the new tab's glass palette. The glass window uses 22% opacity in light mode and 32% in dark mode for its standard chrome background.

After a styling change, `node scripts/capture-ui.mjs --out <dir>` records the computed colors, borders and shadows of every element on each surface in light and dark, and `--compare <before> <after>` lists what changed.

## Packaging resources

| Folder                    | Contents                                                                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/browser/build/`     | electron-builder inputs that are not shipped as files: `icon.icns`, entitlements, `*.lproj`, the Windows installer script and the install notes for each release |
| `apps/browser/resources/` | Files the main process reads at runtime; `icon-512.png` is copied to `Contents/Resources/brand`                                                                  |
| `assets/`                 | README images and website screenshots, not part of the app                                                                                                       |
