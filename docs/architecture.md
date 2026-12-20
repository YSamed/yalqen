# Architecture

Yalqen is an Electron app in `apps/browser`. This page maps the source tree so a change can start in the right module.

## Repository layout

Run the desktop app from `apps/browser/`. Its `package.json` owns build, test and packaging commands. The root package installs Git hooks from `.husky/` and uses `scripts/` for commit checks. CI and release workflows live in `.github/workflows/`. The [packaging directory](../packaging/) holds Linux distribution recipes. See the [Turkish project map](project-structure.tr.md) for common changes.

Inside the app, `native/` holds macOS modules and `vendor/` holds the node-gyp compatibility shim. Keep compiled files in `dist/` and packaged releases in `build/release/`. The rest of `build/` contains versioned inputs.

## Processes

| Process          | Code                                                | Role                                                                                         |
| ---------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Main             | `src/main`                                          | Windows, tabs, sessions, stores, internal `yalqen://` pages, IPC and network policy          |
| Window interface | `src/renderer/window`                               | Svelte tab panel and toolbar, one per window, drawn behind the page views                    |
| Overlays         | `src/renderer/command-bar`, `src/renderer/find-bar` | Address bar and find bar, each a shared `WebContentsView` moved between windows              |
| Settings page    | `src/renderer/settings`                             | Svelte page served at `yalqen://settings`                                                    |
| Web pages        | `src/preload/page-preload.ts`                       | Sandboxed preload for every tab: gestures, password autofill, settings and web store bridges |

The main process pushes a complete `BrowserState` to each window interface as a JSON string, which crosses the context bridge without the deep copy an object would need. `src/shared/browser-state.ts` keeps unchanged tabs and arrays stable on arrival, and `App.svelte` splits the state into one signal per field, so a title or download update only re-renders what changed. The agent chat sends its transcript the same way, and `src/shared/chat-snapshot.ts` keeps the unchanged messages, so a streamed reply re-renders only its own text.

`YalqenWindow` starts loading the window interface before it creates the native window, and the interface reports its layout before it renders the tab rows. The window is shown once the interface has drawn that layout: a page in a hidden window does not draw, so background throttling is off for the interface until then.

## Main process

`src/main/main.ts` creates the stores and sessions, then wires them together. Everything else lives in a domain folder:

| Folder          | Contents                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| `app/`          | Application wiring: sessions, settings store and IPC, menu, paths, default browser, updater              |
| `window/`       | `YalqenWindow`, its menus, page capture, import dialogs, find bar, navigation hint, wallpaper and glass  |
| `tabs/`         | `TabManager` and its parts: tab records, freezing, auto reload, translation, page placement, persistence |
| `address-bar/`  | Command bar view, input resolution, search engines, suggestions and preconnect                           |
| `pages/`        | `yalqen://` router, one module per internal page, error pages and internal navigation commands           |
| `library/`      | History, bookmarks, downloads, browser import and data clearing                                          |
| `privacy/`      | Ad blocking, HTTPS-only, certificate exceptions, third-party cookies, permissions and passwords          |
| `extensions/`   | Unpacked and Chrome Web Store extensions, their popup, IPC and ZIP extraction                            |
| `agent-bridge/` | Agent connections, projects, conversations, terminal sessions, floating chat and page inspection tools   |
| `devtools/`     | Developer commands, device emulation, page overrides through the DevTools protocol and request rules     |
| `storage/`      | Debounced, atomic JSON files used by every store                                                         |
| `bench/`        | Instrumentation enabled only by the benchmark harness, and never in a packaged app                       |

Modules depend on interfaces they are handed rather than on `main.ts`, for example `SettingsIpcHost` or `AppMenuHost`. Files that need the compiled preloads or renderer pages resolve them through `app/paths.ts`.

## Renderer

| Folder             | Contents                                                                               |
| ------------------ | -------------------------------------------------------------------------------------- |
| `ui/`              | Primitives shared by every page: buttons, fields, selects, switches and icons          |
| `chrome/`          | State subscription and root theme shared by the window interface and the floating chat |
| `window/`          | The window interface: `App`, `TabPanel`, `Toolbar` and device controls                 |
| `agent/`           | Chat, terminal, project controls and the floating panel                                |
| `settings/`        | The settings shell, one component per pane and `SettingRow`                            |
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

Tests in `apps/browser/test` mirror the source tree (`test/main/library/history.test.mjs` covers `src/main/library/history.ts`) and import the compiled modules from `dist/`, so `npm test` builds the main process and preloads first. `npm run test:runtime` runs each scenario in its own Electron process. Group scenarios in `test/runtime/<domain>/` and keep the shared `openInterface` scenarios at the runtime root. The runner descends into subdirectories and skips `fixtures/` at every level.

`test/helpers/interface-harness.mjs` opens the built window interface in a hidden window with a fixed state, answers its IPC requests, records the actions it sends and drives it with real mouse and keyboard events. Benchmarks in `apps/browser/scripts` read their page list from `apps/browser/bench/pages.txt`, write results to the ignored `bench/results/`, and accept `--module-dir` or `--renderer-dir` to compare a preserved baseline build; `scripts/main-module.mjs` also resolves builds from before the domain folders existed.

## Shared styles

`src/renderer/public/tokens.css` holds the colors shared by the window interface, the settings page, the internal `yalqen://` pages and error pages, with `light-dark()` choosing the light or dark value. `app.css` imports it, the main process inlines it with `controls.css` into internal pages through the `__YALQEN_STYLES_SLOT__` marker (their CSP allows only inline styles), and error pages receive it as their `theme`. A page keeps a local value only where it differs on purpose, such as the stronger dark border on the history, bookmarks and downloads pages, or the new tab's glass palette. The glass window uses 22% opacity in light mode and 32% in dark mode for its standard chrome background.

After a styling change, `node scripts/capture-ui.mjs --out <dir>` records the computed colors, borders and shadows of every element on each surface in light and dark, and `--compare <before> <after>` lists what changed.

## Packaging resources

| Folder                    | Contents                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `apps/browser/build/`     | electron-builder inputs that are not shipped as files: `icon.icns`, entitlements, `*.lproj`     |
| `apps/browser/resources/` | Files the main process reads at runtime; `icon-512.png` is copied to `Contents/Resources/brand` |
| `assets/`                 | README images and website screenshots, not part of the app                                      |
