# Design — claude.insurance

## House style and palette
- On the house style (`design.md`). `.claude/directive-sync.json` carries `"house_style": true`, so
  `/refresh-repo` keeps `styles/components.css` and `styles/components.js` verbatim and checks
  `styles/tokens.css` by token name.
- Palette: the owner's Direction C ruling ([RULINGS.md](RULINGS.md)). `styles/tokens.css` declares
  every house token name with this palette's values, never the house's; a refresh never resets them.
- Where the palette had no value for a new house name (the success, warning and expired status
  pairs) the house value is used. The old `--color-ok/-warn/-gap` are gone (2026-12-25): they failed
  4.5:1 as pill text.
- One meaning per colour (owner, 2026-12-25): blue is pressable, red a problem, amber a deadline,
  green protected or done. Icons, figures and kinds of thing are neutral. Only the Relationships map
  colours entity types.
- Text links use `--color-info`, never `--color-accent`, which is 4.26:1 on the canvas; accent is
  for fills. Field edges use `--color-border-input`.
- Passed cover reads "Lapsed" on every screen, never "Expired".
- Theme `harbor`, set by `data-theme="harbor"` on root `<html>`. Self-hosted OFL fonts in
  `css/fonts/`, declared in `css/fonts.css`. The marketing site and the Keep share one identity.

## The house-style move (`/design-intake` 1c, three steps)
1. Done (2026-10-29, no visible change): house files installed; the 7 colliding classes renamed
   `legacy-*`; every screen still on its own look under `.legacy-screen`; `DESIGN-GAPS.md` lists them.
2. Move screens one PR at a time.
3. Delete `styles/legacy.css` (two pins holding the house page base back on unmoved screens,
   scoped under `.legacy-screen`).

## Compact everywhere (owner, 2026-12-27 and 2026-12-28)
- "I like tight designs", "Buttons are way too big", then "the whole app is too loose, too big ... You don't
  have to take up the whole landscape." Both scales are in `styles/tokens.css`: `:root` is the public site's,
  `body.in-keep` / `body.in-desk` a tighter one with the same names.
- Width: the Keep and the public site stop at 960px, centred; a reading page's content at 680px; the desk
  at 1040px beside a 184px menu. Never widen a page to fill the monitor.
- Buttons and fields are 30px with a mouse or trackpad, 44 and 48px under a finger
  (`--size-target-min`, `--size-input-min`; [GLOBAL_INDEX.md](GLOBAL_INDEX.md), *Exceptions*). Never write the number in
  a rule: use the token. Tests read the right one through `minTarget()`.
- Text in a field is `--font-input-min`, never `--font-base`: 14px with a mouse, 16px under a finger, where
  less makes an iPhone zoom.

## Text, frame and buttons in the Keep (owner, 2026-12-25)
- Five text sizes, by token: `--font-xs` 12, `--font-sm` 13, `--font-base` 14 (15 under a finger),
  `--font-xl` 16, `--font-3xl` 20. Reading text is weight 400; names, figures and labels 700. Small
  caps only in table headers.
- One frame and one left edge: `.k-wrap`. `page(…, { read: true })` caps a reading page's content at
  680px without moving its left edge.
- One Back per page (`.link-action`, "← Parent"), no breadcrumb. A policy and an asset name their
  owner as links in the header instead. Switching between app-bar tabs draws no Back.
- The lit tab is the section the page belongs to: an asset lights Assets, a policy Policies.
- Buttons are the house `.btn`, `.btn-primary`, `.btn-danger`; sort headers are `.th-sort`.
- A focused control has a solid accent outline (`:focus-visible` in `css/base.css`). Never `outline: none` on a control without
  another mark of 3:1 (a text field's border turns accent); `--color-accent-ring` is too pale to be the only one.
- A new route needs its tab title in `js/titles.js`: the kind of page, never a record's name (`titles.test.mjs` checks the routes).

## What needs the client comes first (owner, 2026-12-25)
- Home: "Needs your attention", then requests, then totals, then the latest update. Each total links to its list.
- What is wrong with an asset comes from `reviewEntities()` (`logic/standards.js`) on Home, the asset
  page and the Coverage review alike; never judge it a second way in a view.
- An asset or a policy opens with `noticePanel()`: `out` (no cover in force, red), `gap` (cover is
  short, amber) or `ok`. Records follow in two columns (`.k-two`) from 960px.
- What an asset can be insured for is the "Coverage possibilities" drop-down in the middle of the asset's own box
  (owner, 2026-12-27): a button between the name and "Shop this asset", saying how much is carried, that opens
  the list under that row. Closed at first. Never a second list below it.

## Entities, requests and Add asset (owner, 2026-12-25)
- Rows, Cards and Map are links in a `nav` (each is a route), not tabs. The account holder's type
  reads "You". Names wrap, never "…".
- A request shows its stepper and one sentence, no status pill. Approved ends on a green tick.
- Add asset: a search over every type; a `folded` group (Business) starts closed.

## House page script
- `styles/components.js` (`window.House`) is verbatim; `js/keep/views/shell.js` imports it for its
  side effect, so it is on the module graph and in `index.html`'s `MODULES`. Only `House.typeahead`
  is used; `House.init` binds nothing today (no `aria-disabled`, `.menu-btn`, `.segmented`,
  `[data-icon]` in the app; `sortableTable()` sorts its own `.th-sort` headers, so never call `init` on it).
- The app bar search is `House.typeahead`. Its list hangs from `.k-page`, never inside `.k-bar`:
  the bar's `backdrop-filter` makes it the containing block for the fixed list. The page stops a
  Ctrl/Cmd-click on an option in the capture phase so it does not move the current tab. The list
  closes when nothing matches (design.md §16). The home command box keeps its own list and its
  "No matches" message.

## The Keep app bar
- `KEEP_NAV` in `shell.js` is the single source for the five destinations; the wide `.k-nav` strip
  and the compact `.k-pop--nav` popover (built on the shared `popover()`) both render from it.
- `.k-nav` shows only above **1129px**; `.k-pop--nav` at or below it. They are exact inverses.
- Sacrifice order under width pressure, never touching the logo mark or a 44px touch target:
  1. `.k-bar .k-tag` (the "The Keep" pill) hidden at ≤1129px — scoped to `.k-bar`, because the
     login card's `.k-abrand` renders `.k-tag` too.
  2. The brand wordmark `.k-brand__name` hidden at ≤385px (an ellipsised wordmark is worse than none).
  3. At ≤560px the compact bar: 44px search (200px on focus), `--space-3` gutters, `--space-2` gap;
     `.k-seg` (the Entities view links) wraps.
  The logo's `flex: none` is belt, not load-bearing. The bar fits from 320px up.
- To measure an intrinsic width, neutralise the shrink first (`flex: none; overflow: visible`):
  `scrollWidth` on a flex container whose children shrink reports what it settled for. Verify any
  breakpoint change across the whole band at 1px either side of every boundary; a green
  `scrollWidth` can hide a truncated wordmark or a crushed logo.
- Menu panels (`.k-menu`): `popover()` sets `max-height` from the panel's measured top on each open
  (`Math.max(0, room)`, never a floor), re-measures open panels on `resize` (keeps them open), and
  closes a popover whose wrap the breakpoint hid. The CSS `dvh` declaration is only the pre-open
  fallback. A scroll inside a `.k-menu` does not close it; a window scroll closes every `.k-pop`.
- `.icon` in `css/base.css` carries the stroke. The sprite's own `<g>` is not inherited through
  `<use>`, so a new `<svg>` that uses a symbol needs `.icon` or it draws as a black shape.
- `sortableTable()` rows become cards below 700px: the first labelled column is the title and a
  column with `phone: false` is left out.
- `icon()` renders an empty `<svg>` for a name with no sprite symbol, with no error; check new
  names against `id="icon-…"` in `index.html`.

## Diagrams
- The Relationships map follows claude.directives `.main/design/LOOK_AND_COLOURS.md` (the authority) and the native
  `artifact-diagramming` skill. Verify connector geometry programmatically against the served build.
- `.k-relmap` and its ancestors keep `touch-action` including `pan-y` and `pinch-zoom`.
