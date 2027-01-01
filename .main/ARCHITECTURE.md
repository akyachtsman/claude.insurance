# Architecture — claude.insurance

## Routes and shell
- `index.html` — app shell; sets `data-theme="harbor"`; loads `js/main.js` (ES module). Its
  `SHEETS` list, the `<noscript>` copy of it, and `MODULES` (every module on the browser graph,
  cache-busted together) are checked by `check-asset-manifest.js`. The stamp is the page's own
  `Last-Modified`, which GitHub Pages sets per deploy: files are kept between visits, and a kept page asks once for a newer deploy.
- `js/update-notice.js` — "A new version is ready", in `#update` above every page: a page left open asks on return to the tab
  (at most every 5 minutes) and every 15 minutes. Reload always
  asks first; a public page fetches the shared dialog on the press, never at the start (S97). Never guess from here what a page holds unsaved.
- `js/main.js` — hash router. It draws the public pages itself, then downloads `js/portal.js`, with everything the
  signed-in half needs, behind the page (at once for a `#/keep` or `#/desk` address). `js/portal.js` holds `dispatchKeep` and
  `dispatchDesk`: a new signed-in route goes there, and its tab title in `js/titles.js`. No public module may import
  `js/keep/`, `js/desk/` or `js/supabase.js` statically; `content.js` (`getRules`) and `summary.js` use `import()`.
  The one exception is `js/keep/card-store.js`: `js/offline-cards.js` offers the saved ID cards when the portal can't be downloaded.
  - Public: `#/`, `#/residential`, `#/commercial`, `#/coverage/:id`, `#/qualify`, `#/summary`.
  - The Keep: `#/keep` (landing/home), `#/keep/login`, `#/keep/list` (My Entities),
    `#/keep/entities` (Relationships map), `#/keep/entity/:id`, `#/keep/asset/:id`, `#/keep/shop/:id` (Shop this asset), `#/keep/changed` (Something changed; `/:event` is one event's questions, `?asset=<id>` starts them on an asset),
    `#/keep/policy/:id`, `#/keep/add-asset`, `#/keep/add-entity`, `#/keep/documents`,
    `#/keep/insurance` (all policies), `#/keep/summary` (the same to print), `#/keep/what-if`, `#/keep/inventory/:id` (what is in a home; `/print`), `#/keep/requests` (My requests), `#/keep/quotes` and `/quotes/:id` (quotes side by side), `#/keep/request/:id` (and
    bare `#/keep/request`, the general enhancement form; `?asset=<id>&cover=<finding id>` prefills it
    from the Coverage review), `#/keep/assets` (all assets),
    `#/keep/grid`, `#/keep/help` (Help desk), `#/keep/review` (Coverage review), `#/keep/updates` (insurance updates), `#/keep/messages` (messages from the broker), `#/keep/account`, `#/keep/security`.
  - `#/keep/login/broker` is the same sign-in with the broker card; `profiles.role`, not the page used,
    decides what opens, and that card signs a client's login straight out again, saying so. `dispatchKeep` answers `login` with an early return above the session check; every other Keep
    route goes through the route guard, which sends an unauthenticated visitor to login.
  - The Broker desk: `#/desk` (coverage board), `/asset/:id`, `/packet/:assetId` (`?cover=&to=<underwriter id>`), `/pipeline`, `/leads`, `/lead/:id`, `/placements`, `/placement/:id`, `/underwriters`,
    `/underwriter/:id` (`/edit`, and `/underwriter/new`), `/finder` (`?asset=<id>` starts it from an asset), `/clients`, `/client/:id` (`/edit`, and `/client/new`),
    `/outreach` (with `/draft?asset=&about=`, `/write`, `/messages`, `/standard`, `/updates`), `/settings`,
    `/policy/new` (add a policy, and its asset and owner when new; `?asset=`, or `?client=`, and `line`, `carrier`, `premium`, `period`, `effective`, `renewal` fill it in),
    `/policy/:id` (correct one), `/cover/:policyId` (record what a policy covers), `/client-list` (the rows clients see). `dispatchDesk` sends a client to `#/keep`; `dispatchKeep` sends staff to
    `#/desk`; `mayOpen` (`js/desk/views/shell.js`) holds which pages each staff role has.
  - Origin-aware back via a router nav stack (`js/nav.js`). Toggles `body.in-keep` / `body.in-desk` to swap site chrome.

## Public site
- `js/views/` — `landing.js`, `section.js`, `coverage.js`, `qualify.js`, `summary.js`.
- `js/components/` — `ui.js` (marketing blocks), `progress.js`, `glossary.js`. Public path only:
  nothing under `js/keep/` imports from here; the Keep's widgets live in `js/keep/views/shell.js`.
- `js/store.js` — in-memory questionnaire answer store (why a deep link to `#/summary` shows the
  empty state, S7).
- `js/content.js` — fetches and caches `content/*.json`; `findTopic` lookup.
- `js/rules.js` — pure needs/gap engine; tests `js/rules.test.mjs` (`node --test js/rules.test.mjs`).
- `js/lead.js` — pure: the questionnaire's result as one `public.leads` row (the only columns `anon`
  may insert) and the contact length limits; `js/lead.test.mjs` reads both from the migration.
- `js/test-settings.mjs` — test-only fixture reading `content/rule-defaults.json` so unit tests use
  the real seed values; never in `index.html`.

## The Keep (v2, live)
Invite-only portal: entities (`Me` default + businesses/trusts/persons) → assets → policies →
coverage analysis. Reads and writes live Supabase under RLS through `js/supabase.js`; real Supabase
Auth login gate. Reachable by URL, unlinked from the public nav. A demo ribbon marks the seeded
demo logins, and no other. Styles: `css/keep.css` (`k-` prefixed); pages built on the house components place them in `css/keep-features.css`.
- `js/keep/views/` (rendering):
  - `keep.js` — entry: login, landing/home (`logic/attention.js` decides "Needs your attention", and what the bell says of renewals), documents,
    account, security, add-entity.
  - `entities.js` — My Entities list/cards/map, entity detail, card drag-reorder.
  - `assets.js` — assets table, asset detail, add-asset.
  - `policies-view.js` — policy detail, request form, My requests.
  - `shop-view.js` — Shop this asset: underwriting answers saved to `assets.attrs.uw`, then a request.
  - `changed-view.js` — Something changed: one button carries out the steps `logic/life-events` planned, then sends the request. Nothing is kept to finish later: every press reads the records again (one tab at a time) and `planFor` leaves out what is on file, so telling it again after a cut-off adds nothing twice, and `alreadySent` skips a request that arrived.
  - `shell.js` — shared chrome: app frame, header menus, search, back-nav, doc download,
    formatters, `KEEP_NAV`, `originRoute()`, `BACK_ELIGIBLE`.
  - `relmap-view.js` — Relationships-map SVG engine. `help-view.js` — the Help desk page.
  - `browse.js` — filters above the Policies and Assets tables (choices live in the address, through
    `replaceRoute`) and the 12-month renewals chart. `schedule.js` — the summary of insurance (print, CSV).
  - `owners.js` — the ownership editor (Add entity, and the "Edit owners" dialog on an entity and the map).
  - `co-owner.js` — "Owned with spouse" on the two asset forms, and the question a married client in California is asked on an
    asset's page (`logic/co-owner`).
  - `what-if-view.js` — "What if this happened?" (`logic/what-if`): who pays for a loss, from the limits on file.
  - `inventory.js` — the home inventory (`logic/inventory`): things by room with photos and receipts, their total against the
    policy's contents and special limits, and a print page and spreadsheet for a claim. `photo.js` redraws a picked photo as a
    smaller JPEG, which drops its hidden location.
  - `coverage-details.js` — the "Coverage possibilities" drop-down in the box that names every kind of asset (of "other", only land; `logic/coverage-details`): every parameter
    of the asset's own state that the brokerage shows clients, and what the broker recorded or the policies' text says.
    A row that is not in place links to a request about it (`#/keep/request?asset=&row=`).
  - `install.js` — "On your phone" on the Account page; `manifest.webmanifest` and `icons/` make the site installable. Only the saved ID cards work offline (next line).
  - `saved-cards.js` — "ID cards on this device" on the Documents page, off until turned on: the files go in IndexedDB
    (`js/keep/card-store.js`), and `sw.js` (registered only then, gone at sign-out) opens `id-cards.html` when a page can't
    load. It stores no app file; keep it that way, or a deploy can be held back. Whatever `id-cards.html` loads must be in its list.
  - `dialogs.js` — edit and delete dialogs for entities and assets, on `window.House`.
  - `outreach-view.js` — Coverage review, insurance updates, and the home page's latest update
    (clients only). On the review a client can keep a gap as it is; it stays in the counts.
  - `messages-view.js` — messages the broker starts, the home notice about new ones, and the switches on the
    Account page for which kinds the client gets.
  - `access.js` — password reset by email and "Choose your password"; both render before the guard.
    `supabase.js` takes an emailed link's tokens out of the hash before `main.js` reads a route and signs in with them.
  - `second-step.js` — two-step sign-in: the code page the guard (and "Choose your password") shows first, and the card on the Security page.
  - `sharing.js` — read-only access a client gives: "People who can view" on the Account page, "Shared with you"
    (`#/keep/shared`), and the pages shown when records are locked or no longer shared. `openRecords(owner)` in
    `supabase.js` picks whose records are open; while they are someone else's, `viewing()` is set, `loadTree` reads the
    `shared_*` views, `portal.js` opens only the routes `logic/sharing.js` lists, and `page()` takes out links to the rest.
    **A button that writes must check `viewing()` itself**; S86 allow-lists the buttons a viewer sees.
  - `conversation.js` — a request as messages, files and steps; the claim and proof-of-insurance dialogs.
  - `quotes-view.js` — the quotes for one cover side by side, and the client's choice.
- `js/keep/logic/` (pure, unit-tested, no DOM): `analysis` (asset → coverage analysis, reuses
  `rules.js`; an in-force policy proves a cover, `assets.held` only fills in where the policies are
  silent, and pass `entityPolicies(entity)` so an umbrella filed elsewhere counts), `standards` (the
  minimum standard, limits and dates included; broker overrides in
  `rule_settings.settings.standards`), `briefings` (which updates concern a client), `depreciation` (per-asset-type straight-line ACV to a per-type salvage floor;
  property/land/valuables do not depreciate; shown as an Assets-table column and a "Value &
  depreciation" schedule on asset detail), `ownership`, `policies` (presentation facts),
  `analysis`'s `markReplaced` runs as records load, so "in force" is one answer; `co-owner` (`attrs.coOwner`: who owns an asset with the client, linked as
  records load, and which policies in force name only one of them; a finding on the Coverage review, a note on the desk, never an outreach line); `days` (calendar days on the reader's own calendar: a timestamp is UTC, never slice its date out), `format` (dollars and days as text), `requests` (lifecycle), `entity-display`, `entity-types`, `relmap` (layout math), `search`,
  `docfile` (the kinds of policy document, which files may be added, the name one is saved under), `underwriting` (questions per asset type and the client's answers; the Broker desk's finder reads both),
  `life-events` (what each event asks, what it changes in the records, the request it sends),
  `help` (question validation, suggestion chips, answer shaping), `help-model` (model
  tiers and prices; one of three copies of the allow-list, [HELP-DESK.md](HELP-DESK.md)),
  `filters`, `renewals` (months and the calendar file), `schedule` (the summary's rows and CSV), `entity-mark` (the map's gap and renewal marks),
  `sharing` (whose records open, the routes a viewer may open, what the "Add a person" form accepts),
  `record-edit` (what an edit saves; a record with a policy under it is never client-deletable), `on-file` (whether a row already says what a save sent),
  `auth-link` (what an emailed link put in the hash; auth refusals in plain words),
  `asset-meta` (`ASSET_META`: asset-type icon/colour/label; the only one on the render path).
- `js/keep/fixtures/sample.mjs` — the offline test fixture, Node-only and deliberately outside
  `logic/`. `check-asset-manifest.js` asserts no `.mjs` is reachable from `js/main.js`, so ~13KB of
  sample data can never again load on every page.

## Address and weather
- An asset's address is `attrs.uw.place` (`js/keep/logic/place.js` says the shape and answers the flood question from
  it). Views given to people a client shares with drop `uw`, so they see no address and no warnings.
- `js/keep/views/place.js` asks for it (`pickPlace`, for any form); `js/weather.js` asks FEMA and the National Weather
  Service. Warnings are asked for by state, for up to five minutes at a time, and matched in the browser
  (`js/keep/logic/alerts.js`): by the drawn area where there is one, else by forecast, county or fire zone.
- No answer is said to be no answer, never "no warnings". Nothing is watched while no page is open, and nothing is emailed.

## The Broker desk
The staff portal: its own frame, menu and pages, sharing no screen with the Keep. Built on the house
components (`styles/components.css`, `window.House`); `css/desk.css` only places them (`d-` prefixed).
- `js/desk/views/`: `shell.js` (frame, `DESK_NAV`, `mayOpen`, one back control, remembered filters, table and
  field helpers), `coverage.js` (board, asset file, clients), `pipeline.js`, `request.js` (one request, with the
  Keep's `messageThread`), `leads.js` (the website's questionnaires, and one of them), `packet.js` (the submission packet for one asset: print, copy, write the email), `placements.js` (every placement, one with its
  underwriters side by side, and the parts the asset page, finder and pipeline show), `underwriters.js` (list, profile, market finder), `underwriter-form.js` (add,
  change or remove an entry), `outreach.js` (who to contact, the draft, message library, minimum standard,
  insurance updates), `outreach-write.js` (one message to many clients), `settings.js` (profile, two-step sign-in,
  Help desk model tier), `cover-entry.js` (one answer for each coverage row of a policy), `policy-read.js` (on that form: fill it from a PDF, and the dates and premium), `policy-form.js` (add a policy, correct one, or file its next term), `renewals.js` (each policy's newest term against the one before), `client-form.js` (add a client, or correct one), `documents.js` (the files kept under an
  asset's policies: add, download, remove), `file-box.js` (the one upload box), `client-list.js` (the
  brokerage's checklist of the rows clients see, a panel for each state), `storms.js` (Storm watch: who is inside a
  weather warning, and the line about it on the board).
- `js/desk/logic/` (pure, unit-tested): `coverage` (asset rows, urgency, counts that are filters),
  `pipeline` (stage columns, who may move what), `leads` (a stranger's row in the questionnaire's own words), `packet` (what an underwriter is told: only what it names leaves the brokerage), `placements` (a line's stages,
  what each one asks for, the furthest stage, the best price), `markets` (network status, matching with reasons),
  `territory` (the states with a panel), `directory` (the saved list: rows ↔ the shape `markets` reads, and checking what was typed),
  `outreach` (one line per thing to raise with a client, from the Keep's `standards`), `messages` (fills a
  message, lists the blanks left, and picks who a message to many goes to), `cover-entry` (the form's rows, what a typed amount becomes, what is
  saved), `policy-form` and `client-form` (what those forms offer, check and send), `policy-read` (what a read PDF does to the cover form), `client-list` (ticks as exceptions to the starting list). `js/keep/logic/decisions.js` says
  how a gap was settled, for both sides.
- Each renewal is a `policies` row of its own, and `renews` names the term before it. `foldTerms` (`js/keep/logic/terms.js`)
  runs as the tree loads, so `asset.policies` holds one row for each policy: the newest term in force. The others hang behind it
  (`past`, `next`, and `previous` on every term), `findPolicy` finds any of them. A renewal that was called off stays in `past`, beside the one filed in its place, and nothing in the database rolls over on a date.
- What a broker records sits in `policies.terms`, one `{ has, value }` for each parameter key; a key that is not there
  was never recorded. It outranks the policy's typed text everywhere: `withRecorded` (`logic/coverage-details.js`)
  puts the core covers into `policy.coverages` as the tree loads, and `policy.typed` keeps what was typed. Both
  saves go through a database function that takes the stamp the page read, so a second broker is never overwritten.
- Storm watch and its message share the Keep's `alerts` and `place` logic (below, *Address and weather*); the message goes
  out as the library's `special` update, handed to `outreach-write.js` in memory (`?storm=1`).
- A message goes into the client's account (`outreach_messages`) only when a broker presses Send and confirms;
  nothing is emailed. The database, not the page, refuses one the client has opted out of.
- The board reads the same tree as the Keep (`getEntities`) plus `loadClients()`, under RLS: a broker reads their own
  brokerage's clients. Where the views are missing it says "not shared with the desk yet" rather than showing zeros.
- The underwriter list is the brokerage's own (`desk_companies`, `desk_underwriters`, through
  `loadDirectory()`). `content/markets.json` is an invented sample (`sample: true` shows the banner), shown while
  the list is empty. Never put a real
  insurer or underwriter in it: the repo is public.
- A placement is one cover being shopped for one asset (`placements`), with a line for each underwriter approached
  (`placement_lines`): stage, dates, premium, limits, deductible, what it leaves out. Broker only, except the quotes a broker shows the client. A line keeps the
  underwriter's name as sent, so it outlives a change to the list. A bound line opens `/policy/new` filled in
  (`policyHref`). Once somebody is approached, the board shows the
  placement's furthest stage. `loadPlacements()` answers `shared: false` on a database without the tables, and the
  desk then shows no sign of placements.
- **Show quotes to client** moves the ticked lines to `offered`, which is what puts them in the client's view
  `client_quotes`; the client presses **Choose this quote** (`choose_quote`), and the desk says "Client chose". The broker
  still binds. `quote_choices` keeps the terms chosen, so a quote changed since is asked again. One that is
  taken back after it was chosen comes as stage `withdrawn` for 30 days, with the terms chosen (`quoteSets` puts it in `pick`). On a database without
  them, `loadQuotes()` and `canShow` leave every sign of this out.
- The list shows approved, through a partner and not approved as separate parts (`byApproval`); all three are the
  company's `network` answer.
- A page that differs by state passes `deskPage({ states: (code) => content })` and gets the California / Florida switch
  and one panel at a time (`js/desk/logic/territory.js`: `TERRITORY`, the panel in `?state=` and in `localStorage`
  `desk.state`). A page about one asset has no switch and follows the asset's own state. Approval is held
  for each state (`by_state`, read through `approvalIn`). On a database without that column the form asks once for all
  states (`loadDirectory().perState`).

## Shared modules
- `js/supabase.js` — live data client, `@supabase/supabase-js` vendored at
  `js/vendor/supabase-js.js` (see that directory's README). A session-less public client for
  anonymous lead capture and rule settings; an authenticated client for the Keep. Adapts DB rows to
  the nested shape the views use (it renames columns on the way, e.g. `type`, `number`); imports
  `ASSET_META` and nothing from the fixture. Exports `authEpoch()` ([CODING.md](CODING.md)).
  A stubbed `supabase.js` exists only as a scratchpad overlay for the offline harness, never committed.
- `js/live.js` — keeps an open signed-in page up to date with what others save (CODING.md, *A page left open updates itself*).
- `js/dom.js` — `textContent`-only DOM helpers, and `labelled(text, control)` for a form field.
- Formatters: `js/keep/logic/format.js` (dollars and days, for the Keep and the desk), `js/keep/views/shell.js`
  (`money`, `dateFromDays` (takes days, not an ISO string), `expiryBadge`) and `js/keep/logic/policies.js`
  (`formatPremium`). The public views have no money formatter.
- `js/icons.js`, `js/svg.js`, `js/motion.js` — sprite icons, SVG element helper, reveal/count-up observers.

## Content
- `content/coverage.json` (hub topics), `questionnaire.json` (branched schema + glossary),
  `rule-defaults.json` (seed thresholds mirroring `rule_settings`).
- `content/briefings.json` — the insurance updates; a new issue is a new entry in `issues`, and every
  item needs a source.
- `content/outreach-messages.json` — the broker's message library; a blank is `{name}` and must be in
  `EXAMPLE` (`js/desk/logic/messages.js`). A message with `"to": "everyone"` is offered on `/outreach/write`.
  Adding or renaming one also needs a row in the live `outreach_campaigns` table (a unit test compares them).
- `content/coverage-parameters.json` — what each listed kind of asset can be insured for: key, our plain `name`, the `official` name
  policies use (`unconfirmed` where no published policy or state source was checked: the page then says "Commonly called"), what it
  pays for, and the policy labels that count as it (whole labels only; `words` reads a choice, stacked or not, inside another cover's label). A key never changes once used. `content/coverage-panels/<type>-<state>.json`
  — one complete list per state: which parameters, their order and band, that state's notes. The `company` band, on business vehicles and commercial
  property, holds what covers the business and not that asset (staff driving other cars, workers' compensation). The specialized band
  starts hidden from clients; the brokerage's checklist (`coverage_checklists`) says otherwise row by row. `ask` is why hiding
  a row needs a second look; `fact` in the definitions marks a row that is not a cover, so it is never "not covered". A figure in a note needs a `source`; no private insurer is named.
  A business and commercial property share the `business` definitions (`listOf`), and the checklist keeps the second one's
  ticks as `property.*` (`tickKey`). `part`, `detail` and `apart` say which of a company's policies a row is read from.
- `content/help-guide.json` — the Help desk's corpus, read by both halves: the browser
  (suggestion chips, credited-source titles) and `help-ask` (the prompt, fetched from the served
  Pages copy at `${APP_URL}/content/help-guide.json`). Every topic's `route` must resolve to a real
  `case` in `dispatchKeep`.

## Styles
- `styles/` — the house files: `tokens.css` (this palette's values for every house token name,
  plus the project's own tokens), `components.css` (house, verbatim), `components.js` (house page
  script, `window.House`, verbatim; imported by `shell.js`), and the project's `legacy.css`
  (deleted at house-style step 3) ([DESIGN.md](DESIGN.md)).
- `css/` — project sheets: `fonts.css` (six `@font-face` rules beside `css/fonts/` so relative URLs
  resolve), `base.css`, `components.css`, `forms.css`, `views.css`, `motion.css` (public), `keep.css`,
  `keep-features.css` (one block per feature added since).
- **Load order is load-bearing:** `styles/tokens.css`, `css/fonts.css`, `styles/components.css`,
  `styles/legacy.css`, then `css/*` — the house file before the project's sheets so the project's
  rules win where they overlap.

## Backend layout
- `supabase/migrations/` — applied schema, matching `list_migrations` version for version.
  Tables: `leads` + `rule_settings` (public/anon side); `profiles` (+ `reminder_email`,
  `reminder_schedule`), `entities` (kinds `personal`/`business`/`trust`/`person`),
  `entity_relationships` (directed owner/trustee links), `assets`, `policies`,
  `enhancement_requests` (the Keep, auth-keyed); `help_queries` (Help desk throttle log, server-only);
  `outreach_campaigns`, `outreach_messages`, `outreach_decisions` (broker messages and settled gaps);
  `placements`, `placement_lines` (what was sent to underwriters, and their quotes), `quote_choices` (what a client chose;
  clients read quotes from the view `client_quotes`);
  `brokerages` (its Help desk model too); `enhancement_notifications` and `renewal_reminders` (server-only claim tables).
  RLS on every table, default-deny. Grants and policies: [SECURITY.md](SECURITY.md).
- `supabase/proposed/` — migrations written, not applied, awaiting owner approval (see its README).
- `supabase/seed/` — the demo seed in run order: `base_demo.sql` → `entity_relationships_demo.sql`
  → `assets_held_demo.sql` → `demo_florida_policies.sql` (the sample policies as Florida would allow them)
  → `demo_policy_history.sql` (their earlier terms, and one renewal filed early)
  → `demo_renewal_dates.sql` (flood moved a year on).
- `supabase/functions/find-address/` (`index.ts`, `handler.ts`); `supabase/functions/help-ask/` and `supabase/functions/policy-read/` (each `index.ts`, `handler.ts`, `prompt.ts`),
  `supabase/functions/notify-enhancement/`, `supabase/functions/notify-lead/` and `supabase/functions/notify-renewal/`
  ([EDGE-FUNCTIONS.md](EDGE-FUNCTIONS.md)).
- `supabase/templates/invite.html` — the rewritten Auth invite email.
- `supabase/config.toml` — pins `verify_jwt` for each function.

## Other
- `.github/workflows/` — `qa.yml` and `qa-live.yml` (callers of claude.directives' shared workflows,
  `@v1`) and the project's `functions-deploy.yml`, `renewal-reminders.yml` (daily) and `evals.yml` (paid tests of the
  Help desk and PDF reading, started only by a change to `evals/request.json` on a `claude/evals-*` branch). No `.github/actions/`; the shared workflows read
  the `ui-suite`, `secret-scan` and `web-guards` composites from claude.directives. The watcher
  workflows are retired: a failed Pages build is not retried automatically and nothing sets a
  `codex-flagged` label.
- `evals/` — made-up questions and policy PDFs, the runners and the graders for `evals.yml` (its README).
- `.github/scripts/` — project guards (`check-asset-manifest.js`, `check-undefined-calls.js`,
  `check-keep-back-routes.mjs`), `check-contrast.js`, `browser-ladder.js`, `package.json`, `ui-tests/`.
- `docs/data-model.md` — the canonical label/field reference ([CODING.md](CODING.md), Where labels and formats live).
- `specs/` — frozen SDD records (001, 003-help-desk), not current architecture; `specs/README.md`
  lists known divergences.
- `DESIGN-GAPS.md` — screens not yet moved to the house style.
- `scripts/setup-playwright.sh` — local browser setup. `learnings.jsonl` — append-only `/learn` log.
