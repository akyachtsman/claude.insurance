# Coding — claude.insurance

## Standards (every new feature or button)
- A control that expands content carries a rotating chevron or a back arrow.
- **Origin-aware back.** Any back, return or cancel control returns to the page the user actually
  came from (the router's previous route), falling back to the hierarchical parent only when there
  is no prior in-app page (deep link, fresh load). Never assume a fixed parent.
- **Where labels and formats live:** `js/keep/logic/entity-display.js` for entities; `ASSET_META`,
  `money`, `formatPremium` and `js/keep/logic/format.js` for the rest. Each derives from one
  canonical record field (`docs/data-model.md`).
- **Every press answers at once** (claude.directives `design.md` section 4). The handler's first step, before anything it
  waits for, is `setButtonBusy(btn, "Saving…")` or `whileBusy(btn, words, act)` (`js/keep/views/shell.js`, the desk's too);
  after a save that is followed by a redraw it stays busy until the redraw. `emptyState` and `failedBox` do it for their own
  button: `onClick` returns its promise. A switch moves first, and back with the reason. A page needs nothing: the router
  shows "Loading…" after 80 ms (below). S191.
- **No answer comes:** one limit for the app, 30 seconds, in `js/wait.js`; `setButtonBusy`, `whileBusy`, `formDialog` and the router
  apply it, so a new button needs nothing. Never call `House.busy` itself (`wait.test.mjs` checks). Only an upload or an AI
  answer passes `{ seconds: SLOW }` (180); set no limit of a button's own.
  A new busy word for an act that must not be done twice goes in `MAY_BE`. Nothing is cancelled at the limit, so what comes
  after the `await` must also hold when the person has pressed again or left: a form that can be edited and sent again asks
  `await done.last(save())`, which only the newest press gets. S192.
- **The same press again:** after a lost answer it says "done", never that the thing exists or that someone else changed it.
  A save that names what it replaces asks what is on file before it says "changed": `saveListed`, `moveOn` and `sending`
  ("The same press again" in `js/supabase.js`, compared by `logic/on-file`); a delete that finds nothing asks `isGone`. What
  this page sent and got no answer to may be saved over; anybody else's value may not. An insert sends an `id` kept
  between presses: the form's own where the row can still be changed (`addOwn`: a record somebody has changed since stays
  as they left it), `addOnce` where it can't (a request, a message, a decision). A new table grants `insert (id)`. A lock
  (`oneTab`) ends at the limit. S199.
- **Edge labels on their own lane** in a diagram, beside the shared connector rule (claude.directives
  `.main/design/LOOK_AND_COLOURS.md`).
- No third-party code on the render path: dependencies are vendored ([SECURITY.md](SECURITY.md)).

## A page left open updates itself
claude.directives `design.md` section 20. One shared way, `js/live.js`; a page never has a timer or a listener of its own.
- **A new page or table needs nothing:** every read through `supabase` goes through `liveFetch`, which is how the page names
  its data. The same reads are made again when Realtime says so, each minute, and on coming back to the tab. Only when an
  answer differs is the route drawn again, from those answers, as a `draft`: `mount()` swaps it in and keeps focus, scroll,
  sorting, searches and what is folded open. S193, S194: add a new page's address to their list.
- **A page's code runs again without a press,** so while `draft` (`js/dom.js`) is set it must not save (`markMessagesRead`,
  `clearRemoved`). The page on screen stays the current one until the draft is in: always mount behind `alive()` or `renderGuard()`.
- **It waits** for a held press, a busy button, an open dialog or menu, selected text, any `form`, and a field that was
  changed. `data-kept` marks fields the page remembers itself (`viewState`, the address); `waitsWhile(test)` says there is
  something unsaved outside a field; `drawsItself(tables, draw)` puts rows in around a message being typed. Access that has
  ended waits for nothing.
- **Before printing, copying, downloading or sending** from what is on screen: `if (!(await stillSo(btn, "nothing was printed"))) return;`
  (`js/keep/views/shell.js`). S197.
- **A save from an older page is refused:** send only what changed, over the value or stamp the page read (`updateAsset(id,
  patch, was)`, `saveListed`, the `p_seen` functions). S198.

## Back controls
- One predicate, `originRoute()` in `shell.js`, decides every origin; `originHref()` (the `backLink`
  call sites and `kProgress`'s cancel) and `originBackRow()` both go through it.
- It reads an allow-list, `BACK_ELIGIBLE`, keyed on the Keep sub-route.
  Not eligible: `login` and the single-use forms `add-asset`, `changed/:event`, `add-entity`, `request` (matched
  bare, so the general form is covered). `requests` (the list) stays eligible. Forgetting a route
  costs a missing back control, never one pointing at a login card or a submitted form.
- `keepSubRoute()` mirrors `main.js`'s parse (strip query, split, drop empties), so `…/login/` and
  `…/login?x=1` classify as the router reads them.
- `check-keep-back-routes.mjs` asserts `BACK_ELIGIBLE`'s keys equal `dispatchKeep`'s routes (set
  equality, both forms: `case` labels and the pre-switch early returns), fails closed, and fails by
  name on any `sub` mention it cannot read. It is a net, not a proof (open: [OPEN.md](OPEN.md)).
- `KEEP_LABELS` names back targets; single-use forms stay unnamed.
- A lateral app-bar tab switch counts as an origin ("Back to entities" on Policies); kept.
- The add-asset cancel reads a static "Back" (`kProgress`'s label is fixed).

## Auth and session state (the Keep)
The login screen prefills one shared demo credential, so two people on one account is normal:
owner-scoping cannot fence them apart.
- `authEpoch()` (`js/supabase.js`) is a login generation, bumped on `signIn`, `signOut` and a
  login-key change. Any view caching private state across navigations binds to it. It is not
  folded into `invalidate()` (a data write must not drop a cached answer).
- `js/supabase.js` has **exactly one** `onAuthStateChange` subscriber (no scenario covers it;
  check with `grep -c onAuthStateChange js/supabase.js`). It compares the login key
  (user id + `last_sign_in_at`), ignores `TOKEN_REFRESHED` and `INITIAL_SESSION`, treats a
  same-session `SIGNED_IN` (refocus) as no change, stays silent on the first gain of a session and
  announces a gain after a loss. A password change (`updateUser`) does not move the key.
- On a login change: bump the epoch, re-dispatch the route (`portal.js`), and clear view module state
  (`help-view.js`).
- A double bump (same tab plus the broadcast) is normal: only inequality is read.

## Router and data cache
- `route()` shows "Loading…" when a new address has drawn nothing after 80 ms: in `.k-wrap` or `.d-page` where that
  frame stays, else as the page. Never for the address on screen drawn again (`shown`): the pressed button is still
  busy. `replaceRoute(hash, { leaving: true })` when the page on screen is about to go.
- `route()` bumps `dispatchGen` immediately before its `try` (after `nav.track` and the hash
  parse); `dispatchKeep` checks it after every await, `route()`'s `catch` checks it, and so do
  `setActiveNav`/`arrive`. One counter per layer; an auth change supersedes by calling `route()`.
- `ensureData()` stamps each fill with `cacheGen` and refuses to store one whose stamp changed:
  under the same login it reads again, after a login change it returns the tree, and every caller
  discards it. `invalidate()` (a write) moves the stamp and leaves the old records readable until
  the new ones arrive; `forget()` (a login change) also clears them.
- After a write call `rereadData()`, not `ensureData()`: it does not throw. A page that
  says itself when the read failed calls `refreshData()` and looks at `ok`. Code that must see what
  is stored after a write that failed checks its answer (`loadOwners`).
- The generation check after `getSession()` is kept for an expired session, which goes to the network.
- Every client write path clears or refreshes the cache: `addEntity`, `addRelationship`, `addAsset`
  call `invalidate()`; `savePrefs` updates `cache.prefs`. What others write
  is read again by `js/live.js` (above).
- A render that awaits must re-check, before mounting, its own generation, that the hash still
  names its route, and `authEpoch()` (a sign-out changes neither of the first two).

## Policy state
- `policyKind(policy)` (`js/keep/logic/policies.js`) applies the Help desk prompt's precedence:
  `status`, then cover start (`effective_date`), then `renewal_date`. Kinds include `nostatus`,
  `ended` (a documented terminal list, loud), `pending`, and `unknown` (neutral, shown verbatim).
  The terminal list may only move a status from neutral to loud, never make a policy read as in force.
- In force is `renews(policy)`: by the dates on file, a renewal still to come. `inForce` (`js/keep/logic/analysis.js`)
  also counts an automatic renewal nobody has recorded yet, for 30 days. Don't write the kinds out again.
- `renewalCounts` buckets: `undated` means no renewal date only; `unclear` and `pending` are their
  own. `lapsed` (passed or ended cover) overlaps `attention` and feeds the landing page's tile.
  `inForceNote()` builds the subtitle.
- Six readers in three files (`expiryBadge`'s four call sites, the landing page's "Active policies"
  and "Lapsed" counters, the policy detail status) go through these. When changing a shared fact,
  grep for re-implementations (`policies++`, `renewalInDays < 0`), not only for callers.

## Pitfalls
- Take field names from the **tables**, not the nested view shape (`assets.type`, `policies.number`).
- Fixtures must model what the adapter emits (every policy carries `status`).
- `check-undefined-calls.js` reads a regex literal containing `word(` as a call; parse the hash as
  `main.js` does instead of matching a second regex.
- The Help desk view's own invariants: [HELP-DESK.md](HELP-DESK.md).
