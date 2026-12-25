# Testing — claude.insurance

## UI Test Configuration
Read by `ui-tester` and the Playwright kit at runtime.
| Key | Value |
|---|---|
| App URL | `https://akyachtsman.github.io/claude.insurance/` |
| Public path | Anonymous — no login (the marketing site + questionnaire) |
| Keep credential (valid) | `user` / `keep-demo-2026` (client view, prefilled) · `broker` / `keep-demo-2026` (broker view) · `underwriter` / `keep-demo-2026`. Bare username → `<name>@example.com`. |
| Keep credential (invalid) | any other password → `.k-error` on the login form |
| Primary nav button | `Find what coverage I need` |
| Primary content selector | `.coverage-card` |
| Nav cards | `['Residential','Commercial']` (hub coverage sections) |
| Playwright test directory | `.github/scripts/ui-tests` |
| Key selectors | home `.hero h1` · choice steps `.choices .choice` · contact `#contact-name` (built as `contact-${f.id}` from `content/questionnaire.json`) · summary `.need`, `.disclaimer` · error `.error` · Keep: `.k-authcard` (login card), `.k-error` (login failure), `.k-welcome__h` (signed-in home heading; not `.k-h1`, which is on inner pages only) · help desk: `.k-help__input`, `.k-help__a`, `.k-help__notice`, `.k-help__ai` (in both states; on an answer it names the model) · app bar: `.k-nav` (only above 1129px), `.k-pop--nav` (at or below; trigger `.k-pop--nav button`, panel `.k-pop--nav .k-menu`, open `.k-pop--nav.is-open`) · model tier: `.k-tier` (absent for a client), `.k-tier__opt` (three), `.k-tier__opt.is-on` (none while unread), `.k-tier__status` |

- `readCredentialFromClaude()` in `app.spec.js` reads the valid-credential row above (from
  `.main/TESTING.md`, falling back to `CLAUDE.md`), taking the second token of the pair, because the
  login ships the username prefilled.
- Dead selectors: `.legacy-card` (renamed from `.card`) and `.card` (the house card, no screen uses
  it yet) match nothing; `.app-header` does not exist; `.k-help__tier` no longer exists.
- `.k-nav` matches nothing on the `tablet`, `mobile-chrome` and `iphone` projects; only `desktop`
  is above the breakpoint.
- Target a tier option by its `<b>` label: `hasText: 'Opus'` matches two buttons (Sonnet's blurb
  says "Half the cost of Opus"), which surfaces as a click timeout.
- Verify selectors against the rendered page, not the stylesheet.
- `TEST_AUTH_EMAIL` stays unset: the login ships both fields prefilled and the identifier ladder
  would overwrite the "Username" field.
- Auth-gate readiness: `qa.yml` passes the repository **variables** `TEST_AUTH_READY_SELECTOR`,
  `TEST_AUTH_READY_REQUEST`, `TEST_AUTH_SUCCESS_SELECTOR`. Unset today, so the gate answer is
  `windowed`. To get a decided answer set `TEST_AUTH_READY_SELECTOR` to
  `.k-authcard, .k-welcome__h` (either outcome; never `.k-h1`: a configured condition that never
  resolves fails the run by design, so a wrong selector turns `qa-live` red); `TEST_AUTH_SUCCESS_SELECTOR`, if
  set, `.k-welcome__h`. Setting `TEST_AUTH_READY_REQUEST` arms a known kit defect ([OPEN.md](OPEN.md)).

## Project-Specific Test Scenarios
Coverage beyond the generic S1–S4 suite; one `app.spec.js` scenario per row. "Offline harness"
scenarios run locally: a seeded `localStorage` session (the guard reads it with no network call)
(key `sb-${hostname.split(".")[0]}-auth-token`, read off the vendored client; `/auth/v1/user` is never
requested) plus `page.route` on `/rest/v1/*` and `/functions/v1/help-ask`; the app's modules are unmodified,
the REST fixture is keyed on the bearer's `sub`, and the corpus is the real file.
| # | Feature | What to verify | Failure indicator |
|---|---|---|---|
| S5 | Residential qualification flow | From the hub, "Find what coverage I need" → "For my household" → "Your list so far" (`.sofar`) gains Homeowners after "I own it" → the summary lists ≥1 `.need` and "not a quote" with no contact details asked and nothing sent → "Change my answers" keeps them → the optional form sends exactly one lead POST in the table's own columns and `.submit-ok` shows. The POST is answered by the test on every target, so a live run leaves no lead | Flow stalls, contact details asked or sent before the result, a list that does not grow, no needs, disclaimer missing, or the lead is refused |
| S6 | Commercial qualification flow | As S5 with "For my business"; industry first; contact by phone only; the first POST is refused → `.error`, what was typed is kept, and **Try again** saves one lead | Branch stalls, no needs, disclaimer missing, or a failed send has no way to retry |
| S7 | Summary empty state | Deep-link `#/summary` with no answers → a "No summary yet" empty state | Blank page, crash, or JS error |
| S8 | Contact validation | On the summary, "Send to a broker" with no name → `.error`; name without email/phone → "email or phone" error; nothing is sent until valid | A lead accepted without a name or contact method |
| S9 | Keep auth gate | Signed-out `#/keep` → `.k-authcard`; the prefilled credential (asserted prefilled, read back before overwriting) reaches `.k-welcome__h` "Welcome back, …"; a wrong password shows `.k-error`; sign-out returns to login | Dashboard without a session, valid login fails, or invalid login proceeds |
| S10 | Help desk page (live) | Settle longer than the function's 60s ceiling. Signed in, `#/keep/help`: `.k-h1` "Help", `.k-help__ai` before any ask, chips `.k-chiptog`, `.k-help__input`. A blank question shows `.k-error` and sends nothing. A real question yields `.k-help__a` or `.k-help__notice`, never blank, label present; exactly one request per ask. WebKit only, and only when the notice rendered, one exact `pageerror` string built from the observed request (`/${host}${path} due to access control checks.`) is consumed once | Label missing, blank question sent, empty region, or any other uncaught error |
| S11 | Help desk ANSWER branch (offline) | Label present before, while held open (a gate the test releases; a non-retrying snapshot), and after; question echoed; `.k-help__src` credits by corpus title with the record line; `.k-help__broker` on `reason: answered` linking `#/keep/insurance`; one `.k-help__ai` | Label dropped in any state, broker gated on `reason`, credit shows its id, record line missing |
| S12 | Help desk NOTICE branch (offline) | A 404 gives one `.k-help__notice`, label present, no `.k-help__a`, no `.k-help__broker`; a blank question reaches the endpoint zero times | Notice without label, answer beside failure, broker under outage, blank question sent |
| S13 | Back flow and two-identity isolation (offline) | From `#/keep/list`, Help's back row points there; a credited destination's own back control points at `#/keep/help` and restores the answer; a reload shows no back row; after a real sign-out and sign-in as a second client nothing of the first ask remains and the page works; right after sign-in `.k-backrow` count is 0; `#/keep/requests` stays a valid origin | Hardcoded or missing back control, a row on a fresh load, answer lost on return, or the previous ask survives a sign-out |
| S14 | Sign-out race, owner check (offline) | A asks (held), signs out; B signs in and asks nothing; release: nothing of A's renders or is cached under B (re-checked after leaving and returning) | The previous client's answer reaches the next client |
| S15 | Busy gate survives a rerender (offline) | Ask, leave, return before it settles: controls disabled, and re-enabling them and calling `form.requestSubmit()` raises the request count by nothing; the answer reaches the on-screen render; a fresh ask afterwards is sent | A second paid call, answer never on screen, or a leaked gate |
| S16 | A second client asks mid-flight (offline) | A asks (held), signs out; B signs in and asks (reaches the endpoint); A's answer lands first: not rendered, B's controls stay disabled; B's answer survives a leave-and-return | B locked out, B's form enabled mid-call, or A's answer displaces B's |
| S17 | A stale render must not mount (offline) | Hold `content/help-guide.json`, start Help, go to `#/keep/list`, release: Entities stays, the URL does not move, Help works later | Help replaces the page the hash names |
| S18 | An older render must not mount over a newer one (offline) | One gate per corpus request; render 1, away and back (render 2); release render 2 first, type, release render 1: the typed value survives | A blank form replaces the newer render, or two Help views mount |
| S19 | Sign-out ends the desk, same account (offline) | Ask and answer, sign out, sign back in with the same prefilled credential: no `.k-help__a`, `.k-help__src`, `.k-help__q`, empty ask box | An answer survives a same-account sign-out |
| S19b | In-flight answer after a same-account sign-out (offline) | As S19 with the response held across the sign-out/in, then released: not rendered, not cached; the desk still works | The previous session's answer lands in the next person's page or cache |
| S20 | Cross-tab auth change (offline) | Two tabs, one context: tab 1 asks (held); tab 2 signs out and back into the same account; release: tab 1 neither renders nor caches | Another tab's auth change does not end this tab's session |
| S21 | An already-rendered answer is cleared (offline) | Tab 1 asks and receives; tab 2 signs out; tab 1's answer, credits and question leave on the broadcast alone | The previous person's answer stays on screen |
| S22 | A dispatch outlives its session (offline) | Cold `#/keep/list` parked in `ensureData()` (first `/rest/v1/entities` held via `gateOwner`, keyed on the bearer's `sub`, `held()` asserted non-zero); the app's exported `signOut()` in the same page; login card shows; on release no `route error:` is logged | A Keep page mounts with no session, or the superseded dispatch runs |
| S23 | A data load outlives its login (offline) | Same park; a different client signs in via `#/keep/login`; release: the first tree never reaches `cache` (checked through the app's own `getUser()` and "Welcome back, Other", never "Demo") | The previous client's data is served to the next person |
| S24 | A settling ask releases only its own gate, shared account (offline) | A asks (held), signs out; the next person signs in with the same credential and asks; A's response releases first: their controls stay disabled and `requestSubmit()` sends nothing; their answer then unlocks the desk | A departed person's ask re-enables the next person's form mid-call |
| S25 | A render parked on the corpus when the session ends (offline) | Hold the corpus, start Help, `signOut()` in the same page, release: login card survives, no `.k-help__input` or `.k-help__ai`, no `route error:` logged | An authenticated form mounts over the login card |
| S26 | Model tier broker control (offline) | Client: no `.k-tier`, Security otherwise unchanged. Broker, on `#/desk/settings`: three options, status names the stored (non-default Sonnet) tier; clicking Haiku sends a PATCH with keys exactly `['model']`; a denied write reverts; a denied read shows "Could not read the current tier", nothing selected, all disabled | Client sees the control, an unread tier is reported, a refused write leaves a false selection, or the write carries an extra column |
| S27 | The answer names the model to everyone who can ask (offline) | One `.k-help__ai` reading "AI-generated by Anthropic (Haiku)" that still carries FR-10's tail ("check anything important with your broker"); an unknown id shown verbatim; no `model` → plain sentence, no empty parenthesis | Model missing, FR-10 wording lost, an unknown id rounded, or "Anthropic ()" |
| S28 | A cancelled policy is never shown as active (offline) | Four policies (in force; cancelled with a FUTURE renewal date from `dayOffset()`, precondition asserted; no status; `pending`, shown verbatim and neutral). On `#/keep/insurance` the cancelled `.k-exp` reads "Cancelled", no-status reads "Status not on file", in force reads "Active · renews", the Active tile counts 1; also policy detail (`.k-pg dt:text-is("Status") + dd`, `.k-phead .k-exp`), the asset page's `.k-pcard`, the landing "Active policies" and "Lapsed" tiles, and no dated policy called "undated" | Any reader shows a cancelled or status-less policy as active, or a count includes policies not in force |
| S29 | Primary nav at every width, no overflow (offline) | 1280px: `.k-nav` visible, `.k-pop--nav` hidden. Resizing through 320, 360, 382, 386, 390, 414, 480, 481, 500, 520, 560, 561, 600, 760, 761, 810, 900, 1024, 1129 (1129/1130 as a pair): the inverse, `scrollWidth <= clientWidth`, logo at natural width, no 44px control shrunk, wordmark never truncated. Menu interaction at 360, 481, 810, 1129: opens, on-screen, hrefs equal as a set to the strip's, Escape closes, `aria-expanded` tracks; a link navigates; no app-bar `<use href>` resolves to nothing | Both navs or neither, sideways scroll, ellipsised wordmark, crushed logo or target, drifted destinations, or a missing sprite symbol |
| S30 | Brand sacrifice is app-bar only; panels respect their real top (offline) | In a fresh signed-out context the login card keeps `.k-abrand .k-tag` at 390, 481, 810, 1129, 1280. At 740×320 with chrome at 2x the open panel stays in the viewport and strands nothing; at chrome 40/38 and 48/46 (precondition: 0 < room < 120) the bound never exceeds the measured room; a menu opened at 740×900 and resized to 740×300 is re-measured and stays open; crossing the breakpoint while open closes it and clears `aria-expanded`. Poll for settled states, never sleep | Badge lost, a panel past the viewport, a stale bound, or a hidden popover left open |
| S31 | Home command box list fits the iPhone (offline) | Type into `.k-cmd__in` on `#/keep`: `.k-cmd__panel` opens with ≥3 rows and `fitProblems()` (`tests/lib/fit.js`, upstream verbatim, 10s cap) returns nothing at the project size and at 320px tall, and an unfinished check fails (`FIT_INCOMPLETE`); field font ≥16px | List cut off, past the screen, unscrollable by finger, or the field zooms |
| S32 | App bar search list fits the iPhone (offline) | As S31 for `.k-search__in` → `.k-search__panel` on `#/keep/list`; the list is placed by `House.fit` 8px inside the visible screen, height bounded to `visualViewport`; mounting it inside `.k-bar` again fails this | Results start or end off screen, or the field is under 16px |
| S33 | Relationships map does not trap a finger (offline) | On `#/keep/entities`, `touch-action` of `.k-relmap` and every ancestor includes `pan-y` and `pinch-zoom`. On WebKit only, one exact `pageerror` is allowed: `ResizeObserver loop completed with undelivered notifications.` | A `touch-action` on the chain leaves either out |
| S34 | Every app-bar pop-over fits the iPhone (offline) | Each visible `.k-bar .k-pop > button` opens a `.k-menu` that passes `fitProblems()` and closes on Escape, at the project size and 320px tall; a floor on the count. Upstream gives this to DISMISS, not carried here. Deleting the JS bound survives S34 (the CSS `dvh` fallback holds at these sizes); S30 covers `boundMenu` | A menu past the screen, unscrollable, or Escape stops closing it |
| S35 | App bar search is the house type-ahead (offline) | On `#/keep/list`: `.k-search__in` is a `combobox` whose `aria-controls` names `.k-search__panel` (`listbox`); rows are `.list-option`, `role=option`, no Tab stop; list 8px below (or above) the field; first option active on open; ↓ second; ↑ from first wraps to last; Esc closes, focus stays; ↓ reopens; Enter goes to the active `href` and clears the field; Ctrl/Cmd-click leaves the tab in place; a tap goes to the `href` | Roles lost, a key does nothing, a pick does not navigate, a modified click moves the tab, or the list floats away |
| S36 | Broker login (offline) | "Broker login" is in the footer at every size and in the header above 620px; it opens the login card tagged "Broker desk" with nothing prefilled and no demo account named; the Client / Broker switch moves between the two cards, marks the current one, and does nothing while a sign-in is running; from 600 to 1000px the header never scrolls the page sideways, hides or wraps the link | No visible broker way in, the wrong card, a staff credential handed to the public, a switch mid sign-in, or a header that overflows |
| S39 | Insurance updates (offline) | A client with only a car sees Vehicle and Everyone items; the rest open under "more about other assets"; sources are https links; a failed load says so | Items about assets not held, or a failed load shown as no updates |
| S40 | The Keep on a phone (offline) | At 390px with a request in progress and four policies, on home, entities, assets, policies, an asset, a policy and requests: no sideways scroll; every visible `svg.icon` has no fill, a stroke, and is not squeezed. The Policies table is cards: `thead` hidden, `.k-exp` on screen, `.k-tsort` re-sorts; at 1280px it is a table again | A page scrolls sideways, an icon draws as a black shape or not at all, or a phone loses the renewal or the sort |
| S37 | Password reset by email (offline) | "Forgot your password?" on the login card opens the reset form; a malformed address and a demo login send nothing; a real one sends exactly one `/recover` whose `redirect_to` is this page, and the reply is the same whether or not the account exists; Back to log in returns | No way to reset, a request for a demo login, or a reply that reveals who has an account |
| S38 | Invite and reset links (offline) | `#access_token=…&type=invite` opens "Choose your password" for that email, the tokens leave the address, and a reload keeps the form; under 8 characters sends nothing; a refusal shows plain words, never server text; a good password lands on "Welcome back"; the form stays shut without a link even when signed in; `#error_code=otp_expired` says the link expired and offers a new one | An emailed link opens the home page, tokens stay in the address, or an unattended signed-in tab can change the password |
| S41 | Staff get the desk, clients the Keep (offline) | A broker opening any `#/keep` route lands on `#/desk`; an underwriter gets only Pipeline and Settings, with Approve and no Start work; a client opening any `#/desk` route lands on `#/keep`; a failed profile read opens neither and the next visit recovers | Either side sees the other's portal |
| S42 | Coverage board (offline) | Three assets, most urgent first, each with client, missing cover, insurer, renewal and stage; an asset marked covered whose only policy was cancelled reads "Not insured"; each count filters to exactly its number; Back restores the search and never bounces between two detail pages; a failed read says so with Try again; with no client records readable it says "not shared with the desk yet" and shows no counts | A wrong or misleading row, or zeros shown for unread data |
| S43 | Pipeline moves (offline) | Start work sends exactly `{status}`, filtered on the stage shown; a move on a request someone else has already decided changes nothing and redraws; the underwriter's step has no broker button; Decline asks first and Cancel sends nothing; a refused move shows an alert and gives the button back | An extra column sent, an unconfirmed decline, or a silent failure |
| S44 | Underwriters and finder (offline) | The sample banner shows; the network filter holds; the profile answers "In network?"; from an asset the finder carries its value, ranks in network first, never shows another form's answers, and names why someone was ruled out | A ranking that ignores the network, or no reason given |
| S45 | Home and business in one visit (offline) | "Both my household and my business" asks both sets of questions under their own heading, gives one list with needs from each, and sends one lead (`domain: commercial`, `profile.domains` naming both); the liquor liability guide opens from its card | Half the answers lost, or a lead the table refuses |
| S47 | Coverage review (offline) | Fixture where `held` says flood is in place and its only policy has ended. Home lists the ended flood policy and the low liability limit, gaps tile 2, and its heading opens the review; on `#/keep/review` flood is Missing cover, a $100,000 liability limit is Needs fixing, the car meets the standard; "How we check" toggles `aria-expanded`; no sideways scroll; "Ask my broker" prefills the form and POSTs `asset_id`, `entity_id`, `policy_id`; the row then reads "Asked" | An ended policy counts as cover, counts disagree, the request is blank or untied, or a second request is invited |
| S49 | Desk fits every screen (offline) | Every desk page: no sideways scroll, targets 44px, one back control on detail pages and none on menu pages; below 1024px the Menu button opens a list that passes `fitProblems()` | Overflow, a small target, two ways back, or an unreachable menu |
| S57 | Edit and delete own records (offline, `routeTables` applies the writes) | Asset: a blank name is refused in the dialog and sends nothing; Save sends one PATCH and the values survive a reload; entity: Cancel saves nothing, Save updates name and industry; an asset with a policy on file, or one that gained a policy since the page opened, is not deleted; otherwise "Delete permanently" (focus starts on Cancel) deletes and leaves the page; the dialog passes `fitProblems()`; signing out in another tab closes an open dialog | A client's record left on screen after sign-out, an edit that is lost, a delete that takes a broker's policy with it, or a page left on a deleted record |
| S58 | Filters and the year of renewals (offline) | Policies filter by entity, carrier and status, the choice is in the address, and Back from a policy or asset returns to the filtered list; no match says so, Clear filters restores all; a month in the renewals chart narrows the table; the calendar file has one event per policy in force; `#/keep/assets?cover=no` shows only assets with no policy | A filter lost on Back, a lapsed policy in the year ahead, or a wrong date in the calendar |
| S59 | Summary of insurance (offline) | Every policy with its status, per entity; only policies in force are added up; one entity, no premiums, spreadsheet and print all agree, and survive a reload | A cancelled policy counted in a total, or a premium shown to someone it was hidden from |
| S60 | Edit owners, map marks (offline) | From an entity: over 100% is refused and sends nothing, a changed stake sends one PATCH and a new owner one POST, and nothing the entity owns is offered as its owner; from the map: pick the entity, removing an owner deletes one record; "Mark" shows gaps or the next renewal on each box and in its accessible name | An ownership loop, an owner lost when a save fails, or a mark a screen reader never hears |
| S62 | What if this happened? (offline) | From an asset: a fire leaves only the deductible; a flood with a lapsed flood policy pays nothing and says so; a lawsuit past the limit leaves the rest, and the arrow keys on the slider move it; "Ask your broker" opens the request with the message written, and Back keeps the choice | A policy no longer in force shown as paying, or parts that don't add up to the loss |
| S55 | Help desk conversation (offline) | "Explain this policy" fills in the question without sending it; a follow-up sends the earlier turn; earlier questions fold below; the broker link opens a request with the question written; Back keeps the talk and Start over clears it | A question sent, and paid for, without the client asking it, or an old turn sent after Start over |
| S61 | Put the Keep on a phone (offline) | The manifest opens at the Keep, every icon it names loads at its stated size, and Account → "On your phone" turns the browser's install offer into a button that works once | A missing icon, or a button that stays after the offer is used |
| S56 | Cover while adding an asset (offline) | A home shows three covers to arrange; a value over the umbrella threshold adds one; an owner with an umbrella in force shows it in place; the asset saves with its value and owner | Cover advice that ignores the value typed, or tells someone to buy what they have |
| S48 | Outreach (offline) | Broker with two clients: each count filters to exactly that many rows; an uninsured boat is one row; the draft opens filled in, names any blank left, copies, and says so when copying is refused; Back keeps the picked client; library, standard and updates open; no write or function call is made | A count that disagrees with its rows, a `{blank}` in a message, or anything sent |
| S51 | Home, asset and policy pages lead with what is wrong (offline) | Home: the first `.k-att` is the cancelled policy, then the one expiring, then the missing cover; a policy in good order is absent; the list sits above `.k-stats`, and every total links to its list; a client with only a vacant lot is told it has no standard to check against. Asset: `.k-notice` sits above the policies and "Request this cover" links to `#/keep/request?asset=…&cover=…`. Policy: an ended one opens with "no longer in force", one in force has no notice. | Totals or records placed first again; a cancelled policy missing from the list. |
| S52 | Entities, My requests and Add asset (offline) | Cards: the view switch is three links (Rows, Cards, Map) with `aria-current`, and no `.k-etile__name` is cut. Requests: an approved request has four done steps and no current one. Add asset: Business opens and closes, the search looks inside it, a search with no match leaves "Other asset", and a found type goes to step 2. | A name cut with "…"; the approved step drawn as in progress; Business open from the start. |

## Running the suite locally
- Webkit and firefox run here after one `playwright install --with-deps webkit` (firefox:
  `install`); decide with `.github/scripts/browser-ladder.js`, never by listing a directory. The
  ladder grades browser startup only.
- S5–S8 and every scenario from S11 up run locally on all four projects (S5 and S6 fall back to the bundled rules).
  S9 needs live Supabase Auth, which the sandbox browser cannot reach; S10 self-skips off `LIVE_TARGET` (it runs only in `qa-live`).
- Re-check this record if the sandbox gains browser egress, the proxy changes, or the ladder stops reporting LAUNCHES.
- "curl 200 + browser failure" proves nothing about the environment, and neither does failure
  duration: read the log and name the assertion.
- `playwright.config.js` sets a 30s per-test timeout; a long wait inside a test cannot exceed it.
- After rewriting a spec, run `npx playwright test --list` and check the count.

## Persistence matrix (`test.md`)
- Every Keep write (add-asset, add-entity, card drag-reorder, enhancement requests, Account reminder
  prefs, the broker tier switch) is auth-gated and backend-backed, so its grid runs against the
  deployed app after the merge and is posted on the merged PR; the PR body marks it pending live
  verification. Never pre-classify a cell as an expected failure.
- If a cell goes red, first test whether a Keep read failed during that checkpoint (a failed read
  caches an empty Keep, [OPEN.md](OPEN.md)).

## Writing assertions
- An assertion that cannot fail is not a check. After a navigation, wait for the destination's own
  heading: `list`/`grid` "Entities", `assets` "Assets", `insurance` "Policies", `requests` "My
  requests", `request` "Request a policy enhancement", `account` "Account", `documents`
  "Documents", `help` "Help", `review` "Coverage review", `updates` "Insurance updates". Policy detail uses `.k-phead__t h1`, asset detail `.k-ahero h1`.
- A transient state cannot be checked with a retrying assertion: hold the response with a gate and
  take one snapshot.
- `page.goto` to the same URL and hash does not reload: a menu left open stays open and listeners
  stack. Use a fresh context or a reload, close menus explicitly, assert a known-closed start.
- Gate requests by identity (the bearer's `sub`), never by count: WebKit retries held requests.
- Prefer removing scaffolding (a second tab) over raising timeouts when it is not the claim.
- Gate on `browserName`, not the project name.
- When a guard is layered on another, mutate each separately; a green DOM can be held by a
  different guard.
- Scope a source assertion to the smallest unit that owns the property, and prove the scope (no
  other statement between heading and call).
- A fake that cannot fail cannot test a failure.
- A seed must make the mutant answer differ (e.g. the hourly owner-scoping test puts the other
  client's rows newer than the caller's).

## Mutation testing
- Commit the baseline before **every** run; the harness ends with `git checkout -- .`, which also
  destroys uncommitted edits anywhere in the tree. Refuse to run on a dirty tree.
- Prove each mutation applied (non-empty diff that changes code, not only a comment) before grading it;
  for an ordering mutation re-grep both line numbers and check they swapped.
- A mutation must describe a reachable state (e.g. a later file in `proposed/`, not a future-dated
  file in `migrations/`). Explain every survivor before accepting it.
- Mutate the occurrence that carries the claim, not the first match in the file.
- Survivors kept on purpose are labelled as survivors in the code.
