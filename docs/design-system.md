# Design system

Yalqen's interface takes every size, corner, shadow, layer and duration from one scale, and builds repeated parts from shared components. A new part should need no numbers of its own.

## Where things live

| Layer | File | What it holds |
| --- | --- | --- |
| Tokens | `apps/browser/src/renderer/public/tokens.css` | Colors and the scale below. Loaded by every window and injected into internal pages (history, bookmarks, downloads…). |
| Themes | `apps/browser/src/renderer/app.css` | Surface colors for light, dark, glass, private and high contrast. Older names (`--radius`, `--font-size`, `--transition`, `--chrome-control-size`) point at the scale. |
| Control classes | `apps/browser/src/renderer/public/controls.css` | `.btn`, `.icon-btn`, fields. Shared by Svelte and the plain HTML pages. |
| Components | `apps/browser/src/renderer/ui/` | Svelte components built on the tokens. |

## Scale

**Type** — `--text-2xs` 10 · `--text-xs` 11 · `--text-sm` 12 · `--text-md` 13 (body) · `--text-lg` 14 · `--text-xl` 15 · `--text-2xl` 17 · `--text-3xl` 18 · `--text-display` 30. Weights `--weight-regular|medium|semibold` (400/500/600). Line heights `--leading-tight` 1.25, `--leading-normal` 1.35, `--leading-relaxed` 1.5. Fonts `--font`, `--font-mono`.

**Corners** — `--radius-xs` 4 · `--radius-sm` 6 · `--radius-md` 8 (buttons, fields) · `--radius-lg` 10 (rows, tiles) · `--radius-xl` 12 (cards, small popovers) · `--radius-2xl` 16 (menus, dialogs) · `--radius-pill` · `--radius-round`. A corner nested inside another is the outer radius minus the space between them (a 16px popover with 6px padding holds 10px rows).

**Spacing (2px grid)** — `--space-1` 2 · `-2` 4 · `-3` 6 · `-4` 8 · `-5` 10 · `-6` 12 · `-7` 14 · `-8` 16 · `-10` 20 · `-12` 24 · `-16` 32 · `-20` 40 · `-24` 48 · `-32` 64 · `-40` 80. The step number is the value in 2px units.

**Heights** — controls `--control-sm|md|lg` 22/28/34, rows `--row-sm|md|lg` 32/36/48, fields `--field-md|lg` 40/52, icons `--icon-sm|md|lg` 12/16/20.

**Layout** — internal pages are `--page-width` 780 wide (`--page-width-wide` 880) with `--page-gutter` 24; side panels use `--panel-gutter` 16; popovers pad `--popover-padding` 6 and come in `--popover-sm|md|lg` 300/334/640. The one compact breakpoint is `max-width: 560px` (media queries can't read variables). There is no column grid: lists use the row layout (icon, title, trailing) and tile grids use `repeat(auto-fill, minmax(…, 1fr))`.

**Layers** — `--z-raised` 2 · `--z-sticky` 5 · `--z-overlay` 10 · `--z-top`.

**Motion** — `--duration-fast` 120ms · `--duration-base` 160ms · `--duration-slow` 280ms, easings `--ease-out` and `--ease-spring`. `--transition` is the default for hover color changes and is 0 when the system asks for reduced motion.

**Floating surfaces** — `--popover-surface`, `--popover-hover`, `--popover-line`, `--shadow-popover` for menus, the command bar, prompts, dialogs and the find bar.

**Focus** — a `--focus-ring-width` 2px outline in `--focus`, `--focus-ring-offset` 2px outside free-standing controls and inside rows.

## Shared parts

| Part | Class / component | Use for |
| --- | --- | --- |
| Popover surface | `.popover-surface` (+ `.tinted` with `--menu-tint`) in `controls.css` | Any floating menu, card, prompt or bar. Sets surface, edge, shadow, 16px corner; set your own width, padding and corner if smaller. |
| Menu row | `.menu-item` in `controls.css` | A row inside a popover: icon, label, trailing hint. Highlight with `var(--menu-hover)`. |
| Buttons | `Button`, `IconButton` (`.btn`, `.icon-btn`) | Every clickable control; sizes `sm`/`md`/`lg` match `--control-*`. |
| Fields | `TextField`, `SearchField`, `Select`, `Switch`, `SegmentedControl` | Form controls. |

## Rules

- Use a token for font sizes, corners, shadows, z-index and durations. `test/renderer/design-scale.test.mjs` fails when a file gains raw values; `node apps/browser/scripts/design-scale.mjs --write` updates its baseline when a raw value is truly needed (say why in the PR).
- Prefer the components in `ui/` over raw `<button>` and `<input>`.
- Colors come from the theme tokens so light, dark, glass, private and high contrast all work.
