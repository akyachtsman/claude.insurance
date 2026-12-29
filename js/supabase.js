// supabase.js — live data client for both the public site and the Keep.
//
// Public path (anonymous): fetchRules + submitLead, anon/publishable key only.
// Keep path (authenticated): Supabase Auth session + per-user reads/writes for
// entities, assets, policies, relationships and reminder prefs — all guarded by
// RLS (owner = auth.uid()). The service-role key is NEVER used in the browser.

// VENDORED, not fetched. This was `https://esm.sh/@supabase/supabase-js@2` — a
// third party on the critical path of every render, at a floating major, with no
// integrity pinning available to an ES module import. An outage there took the
// app down; a compromised build there would have run in users' browsers holding
// their Keep session. js/vendor/README.md carries the version, the regenerate
// command, the sha256 and the revisit trigger a pinned copy obliges us to keep.
import { createClient } from "./vendor/supabase-js.js";
import { assetMeta } from "./keep/logic/asset-meta.js";
import { getCoverageParameters } from "./content.js";
import { listOf, withRecorded } from "./keep/logic/coverage-details.js";
import { policyPresentation, REMINDER_SCHEDULE } from "./keep/logic/policies.js";
import { isIndividual } from "./keep/logic/entity-display.js";
import { parseAuthLink, authProblem } from "./keep/logic/auth-link.js";
import { storageName } from "./keep/logic/requests.js";
import { OWN, grantProblem, pickOwner } from "./keep/logic/sharing.js";
import { companyFrom, underwriterFrom } from "./desk/logic/directory.js";

const CONFIG = {
  url: "https://bdsegmjcgfmgzuxwiplj.supabase.co",
  // Publishable key — safe in the browser; RLS is the actual guard.
  anonKey: "sb_publishable_38rZb9UyalhHQ8rFyr-77A_2NXk2bht",
};

// An invite, reset or sign-in email opens the app with its tokens in the hash,
// where the router would read them as an unknown route and show the home page.
// They are taken out here, before main.js runs, and out of the history with them.
const emailed = parseAuthLink(location.hash);
if (emailed) history.replaceState(null, "", emailed.kind === "signin" ? "#/keep" : "#/keep/set-password");

// Keep client — carries the signed-in session (persisted) for authenticated
// reads/writes. `detectSessionInUrl` is off because the line above does that job.
export const supabase = createClient(CONFIG.url, CONFIG.anonKey, { auth: { detectSessionInUrl: false } });

// Public client — never carries a session, so the anonymous lead-capture path
// always runs as the `anon` role even if a Keep user is signed in elsewhere.
const publicClient = createClient(CONFIG.url, CONFIG.anonKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

// Demo logins (RLS still scopes every read/write). Two roles for testing:
//   user   → the client view (owns the seeded demo data)
//   broker → the broker view (can approve enhancement requests)
// A bare username is expanded to <name>@example.com by signIn().
export const DEMO_CREDENTIAL = { email: "user", password: "keep-demo-2026" };

// Expand a bare demo username ("user"/"broker") to its email; pass real emails through.
function normalizeLogin(id) {
  const v = (id || "").trim();
  return v.includes("@") ? v : `${v.toLowerCase()}@example.com`;
}

// ── Public lead capture (anonymous) ─────────────────────────────────────────
export async function fetchRules() {
  const { data, error } = await publicClient.from("rule_settings").select("settings").eq("id", 1).maybeSingle();
  if (!error && data && data.settings) return data.settings;
  if (error) console.warn("fetchRules: falling back to bundled defaults —", error.message);
  const res = await fetch("content/rule-defaults.json");
  return res.json();
}

export async function submitLead(lead) {
  const { error } = await publicClient.from("leads").insert(lead);
  if (error) throw new Error(`submitLead failed: ${error.message}`);
  return { ok: true };
}

// ── Auth ────────────────────────────────────────────────────────────────────
// Another tab's sign-out or log in reaches this one by message, which can arrive
// before the browser has shared the stored session. After a sign-out, storage then
// still answers with the old one (measured in Chromium), and the page would draw
// itself signed in again: a login that has ended here never comes back. After a log
// in it has no session yet (seen in WebKit on CI), and the page would stay on the
// login card: a login this tab was told of is waited for, up to two seconds.
export async function getSession() {
  for (let tries = 0; ; tries += 1) {
    const { data } = await supabase.auth.getSession();
    if (data.session && loginKeyOf(data.session) !== endedLogin) return data.session;
    if (!loginKey || tries === 40) return null;
    await new Promise((done) => { setTimeout(done, 50); });
  }
}

// ── Login generation ────────────────────────────────────────────────────────
// Bumped on every signIn and signOut, and on NOTHING else. A view that caches
// something private across navigations binds it to this, so signing out ends it.
//
// ⚠️ NOT FOLDED INTO `invalidate()`, which three data writes also call
// (addEntity, addRelationship, addAsset) — the Help desk's cached answer would
// then vanish whenever the client added an asset.
//
// ⚠️ AND NOT DERIVABLE FROM THE USER ID, which is the whole reason it exists.
// The login screen prefills ONE shared demo credential, so two different people
// signing into the SAME account on a shared machine is the ordinary case here,
// not a contrived one — CLAUDE.md already records exactly this for
// `help_queries`' RLS ("every visitor using that demo authenticates as the SAME
// owner, so `using (owner = auth.uid())` is not a per-person fence there"). An
// owner-scoped guard cannot tell A's session from B's when both are that
// account; only a generation can. Found by Codex on PR #254, against a fix that
// had already been through three rounds on owner-scoping alone.
// ⚠️ The bump in `signOut` is SUBSUMED today, and is kept deliberately. No
// scenario can distinguish it, because the Keep's route guard means nobody can
// reach a cached-answer view while signed out, and the next `signIn` bumps the
// epoch before they could — mutation testing confirms removing it changes
// nothing. It stays because the CONTRACT ("bumped on every signIn and signOut")
// is what makes this primitive safe for the next consumer: one that can render
// while signed out would be relying on it.
let loginEpoch = 0;
export function authEpoch() { return loginEpoch; }

// Called when the LOGIN changes — here or in another tab. The router re-dispatches
// so a cross-tab sign-out leaves the Keep, and views drop anything they cached.
const authListeners = new Set();
export function onAuthChange(fn) { authListeners.add(fn); return () => authListeners.delete(fn); }

// The identity of a LOGIN, not of an account: the user plus WHEN they signed in.
//
// ⚠️ `SIGNED_IN` IS NOT A NEW LOGIN. The vendored client re-establishes the
// session on tab refocus (`_onVisibilityChanged` → `_recoverAndRefresh`) and
// emits `SIGNED_IN` for the SAME session. Bumping on every such event — which is
// what the first version of this listener did — meant that switching tabs while
// an ask was running failed the epoch check and DISCARDED a paid answer, and a
// completed answer stopped restoring after navigation. Found by Codex, round 19,
// against the round-18 fix.
//
// `last_sign_in_at` is what distinguishes two logins to the same account:
// measured against the live project, two sign-ins 1.5s apart on the shared demo
// credential returned `2026-10-09T23:04:48.840374353Z` and
// `...:50.40940621Z`. It does not move on a refresh.
//
// ⚠️ THE FALLBACK IS A VALUE THAT NEVER COMPARES EQUAL, not the user id. If the
// field is ever absent, "cannot tell these logins apart" must resolve as
// CHANGED: the cost is a discarded answer, where the other direction is showing
// one person's records to the next. Deliberately the conservative side.
function loginKeyOf(session) {
  const id = session?.user?.id;
  if (!id) return null;
  const at = session.user.last_sign_in_at;
  //
  // ⚠️ THE `last_sign_in_at` COMPONENT IS BELT TODAY — measured. Reducing the key
  // to the bare user id passes every scenario, because a same-account re-login
  // can only be reached through a sign-out, and the sign-out already clears
  // everything. It is kept because the case it covers is a re-authentication with
  // NO intervening sign-out — a **programmatic re-sign-in**, which is a fresh
  // token grant and does move this column — where the id alone compares equal
  // and the stale state would be retained silently. That is precisely the class
  // of miss that got through three rounds running here — owner, then session,
  // then session-across-tabs — so the stricter key stays even though no test can
  // currently tell the difference.
  //
  // ⚠️ THIS LIST USED TO SAY "a password change, a `USER_UPDATED`" AND THOSE ARE
  // NOT COVERED. Neither moves `last_sign_in_at` (GoTrue writes it on a sign-in;
  // `updateUser` touches `updated_at`), so the key compares EQUAL and the
  // subscriber below is a no-op for them. `setPassword` is the one `updateUser`
  // call, and it changes nothing the cache holds; one that changed the email or
  // the profile would have to call `invalidate()` itself. Found by an independent
  // review of the round-20 commit, which also noted that the listener deleted in
  // that commit was the only thing invalidating on `USER_UPDATED`.
  return at ? `${id}:${at}` : `${id}:unknown:${Date.now()}:${Math.random()}`;
}
let loginKey = null;
let seenLogin = false;
let endedLogin = null; // the key of the last login that ended (getSession)

function announceLogin(key) {
  if (!key && loginKey) endedLogin = loginKey;
  // Whose records are open ends with the person, not with each new login of theirs:
  // entering a code can be one, and it is how a locked client's records open.
  if (!key || key.split(":")[0] !== (loginKey || "").split(":")[0]) viewChoice.clear();
  loginKey = key;
  if (key) seenLogin = true;
  loginEpoch += 1;
  invalidate();
  for (const fn of authListeners) {
    // One listener throwing must not stop the others, or a view's cleanup is
    // skipped by whatever ran before it.
    try { fn(key); } catch (e) { console.warn("auth listener threw —", e && e.message); }
  }
}

// ⚠️ THERE IS EXACTLY ONE `onAuthStateChange` SUBSCRIBER, AND THAT IS THE POINT.
// Round 19 added this keyed one to stop a refocus being read as a login change,
// and LEFT THE ROUND-18 UNCONDITIONAL ONE IN PLACE below it — so every
// `SIGNED_IN`, refocus included, still bumped `loginEpoch` and called
// `invalidate()`, and the fix reported as made was inert. It survived this
// session's own mutation test because the duplicate bumped the epoch WITHOUT
// notifying `authListeners`: no `route()` re-dispatch, so no scenario saw a
// second render, while a held Help answer was still discarded on tab refocus.
// Found by Codex, round 20; duplicate deleted. If a second subscriber is ever
// added here, this invariant is what breaks first.
//
// ⚠️ CROSS-TAB. The explicit calls in `signIn`/`signOut` only run in the tab that
// called them; the client broadcasts auth changes to the others over a
// BroadcastChannel. Without this, signing out and back into the shared account in
// a second tab left the first tab holding a stale epoch AND still displaying the
// previous person's answer. A `TOKEN_REFRESHED` for the same person is skipped;
// for a different one it is compared like the rest, because an emailed link with
// an aged access token signs in through a refresh. A refocus announcing the same
// login is a no-op.
supabase.auth.onAuthStateChange((event, session) => {
  if (event === "TOKEN_REFRESHED" && (!loginKey || (session && loginKey.startsWith(`${session.user.id}:`)))) return;
  const next = loginKeyOf(session);
  if (next === loginKey) return;

  // ⚠️ GAINING A LOGIN FROM NONE IS NOT A CHANGE TO ANNOUNCE, and the invariant
  // is what makes that safe rather than convenient: the clear fires on LOSING or
  // SWITCHING a login, so by the time this tab has no key, anything cached under
  // the previous one has already been dropped. Gaining one therefore cannot
  // expose a previous person's data — there is no previous person in this tab.
  //
  // It is also the only way to be correct on load. `INITIAL_SESSION` arrives with
  // a NULL session, before the client has recovered storage — measured, after a
  // first attempt that tried to baseline from it and did not work — and the
  // `SIGNED_IN` that follows carries the real one. Treating that pair as a change
  // bumped the epoch on every load and re-dispatched the route, which S18 caught
  // as a SECOND corpus fetch on a first Help visit: the very stale-render race
  // that scenario exists for, caused by the fix for a different one.
  // The distinction is "has this tab EVER had a login", not "does it have one
  // now". A first gain is the load baseline and stays silent; a gain AFTER a loss
  // is a real switch, and announcing it lets this tab follow the new session
  // rather than sitting on a stale card — safe, because the loss already cleared
  // everything held under the old one.
  if (loginKey === null && !seenLogin) { loginKey = next; seenLogin = true; return; }

  announceLogin(next);
});

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email: normalizeLogin(email), password });
  if (error) return { ok: false, error: error.message };
  // Announced here rather than left to the event, so `authEpoch()` is already
  // correct when this returns. The event then finds the same key and is a no-op.
  announceLogin(loginKeyOf(data.session));
  return { ok: true, session: data.session };
}

export async function signOut() {
  // scope: 'local' — sign out THIS browser only. supabase-js v2 defaults to
  // 'global', which revokes every refresh token for the identity, so signing
  // out on one device silently ended the session on all the others. It also
  // made the demo account untestable: an automated sign-out would have logged
  // out real visitors and any concurrently running test worker.
  // A dedicated test identity is the proper end state; this removes the hazard.
  await supabase.auth.signOut({ scope: "local" });
  setupFlag.clear();
  announceLogin(null);
}

// ── Password setup and reset ────────────────────────────────────────────────
// Whose password setup is unfinished, kept for this tab only: the tokens leave
// the address at once, so without it a reload would sign the person in with no
// password chosen and no way back to the form.
const SETUP_KEY = "keep.password-setup";
const setupFlag = {
  get() { try { return sessionStorage.getItem(SETUP_KEY); } catch { return null; } },
  set(uid) { try { sessionStorage.setItem(SETUP_KEY, uid); } catch { /* private mode: only a reload is affected */ } },
  clear() { try { sessionStorage.removeItem(SETUP_KEY); } catch { /* private mode */ } },
};

// Signs in with the emailed link's tokens, once per page load. Resolves to the
// link's kind, "expired" when the server refuses it, or null with no link.
const linkOpened = (async () => {
  if (!emailed || !emailed.tokens) return emailed && emailed.kind;
  const { data, error } = await supabase.auth.setSession(emailed.tokens);
  if (error || !data.session) return "expired";
  if (emailed.kind === "password") setupFlag.set(data.session.user.id);
  return emailed.kind;
})().catch(() => "expired");
export function emailedLinkOpened() { return linkOpened; }

// What the "choose a password" page should show. A session alone is not enough:
// only a link may open the form, or an unattended signed-in tab could be used to
// take the account over.
export async function passwordSetup() {
  if (await linkOpened === "expired" && !setupFlag.get()) return { state: "expired" };
  const session = await getSession();
  if (!session || setupFlag.get() !== session.user.id) return { state: "none" };
  return { state: "ready", email: session.user.email || "" };
}

export async function setPassword(password) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { ok: false, error };
  setupFlag.clear();
  return { ok: true };
}

// ── Two-step sign-in ────────────────────────────────────────────────────────
// The authenticator to ask for a code from, or null when this session needs none.
// This only decides what to show: the database is what refuses a session that has
// not entered its code (supabase/migrations/20261226004514_second_step.sql).
export async function secondStepNeeded(session) {
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (!data || data.nextLevel !== "aal2" || data.currentLevel === "aal2") return null;
  return session.user.factors.find((f) => f.status === "verified").id;
}

// Whether the second step is on for this person, asked of the server.
export async function secondStepFactor() {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return { ok: false };
  return { ok: true, factorId: data.totp[0]?.id || null };
}

export async function enterCode(factorId, code) {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  return error ? { ok: false, error: authProblem(error) } : { ok: true };
}

// An attempt that was never finished holds the name, so it is cleared first.
export async function startSecondStep() {
  const { data: have } = await supabase.auth.mfa.listFactors();
  for (const f of have?.all || []) if (f.status === "unverified") await cancelSecondStep(f.id);
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator app", issuer: "Harborline Keep" });
  if (error) return { ok: false, error: authProblem(error) };
  // Encoded here because the client hands back raw SVG, where a "#" ends the address.
  const svg = data.totp.qr_code.replace(/^data:image\/svg\+xml;utf-8,/, "");
  return { ok: true, factorId: data.id, secret: data.totp.secret, qr: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` };
}

export async function cancelSecondStep(factorId) { await supabase.auth.mfa.unenroll({ factorId }); }

export async function removeSecondStep(factorId) {
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) return { ok: false, error: authProblem(error) };
  // The stored session still lists the authenticator until it is renewed.
  await supabase.auth.refreshSession();
  return { ok: true };
}

// The link returns to this same page; Supabase only honours an address on the
// project's redirect list, and uses its Site URL otherwise.
export async function requestPasswordReset(email) {
  const { error } = await publicClient.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  return error ? { ok: false, error } : { ok: true };
}

// ── Shared access: whose records are open ───────────────────────────────────
// A client can name someone who may read their records (the `shared_*` views). While
// that person looks at them the tree below holds the client's records and `viewing`
// says whose. The choice lasts for this tab and this login.
const VIEW_KEY = "keep.viewing";
const viewChoice = {
  get() { try { return sessionStorage.getItem(VIEW_KEY); } catch { return this.kept || null; } },
  set(owner) { this.kept = owner; try { sessionStorage.setItem(VIEW_KEY, owner); } catch { /* private mode: only a reload is affected */ } },
  clear() { this.kept = null; try { sessionStorage.removeItem(VIEW_KEY); } catch { /* private mode */ } },
};
// { owner, name, since, locked } of the client whose records are open, or null for
// the person's own. `locked`: that client uses two-step sign-in and this login has not.
export function viewing() { return cache ? cache.viewing : null; }
export function getShared() { return cache ? cache.shared : []; }
// Whose insurance the open records are, by name.
export function getHolder() { return viewing()?.name || getUser()?.name || ""; }
// `owner` is a client's id, or OWN (logic/sharing.js) for the person's own records.
export function openRecords(owner) { viewChoice.set(owner); invalidate(); }

// ── Keep data: load once, assemble the nested shape the views expect ─────────
let cache = null;
let cachedAt = 0;
// Moves on EVERY invalidation, which is what the fill guard in `ensureData`
// compares — not `loginEpoch`. It covers the login case for free, because
// `announceLogin` invalidates; and it covers the case the login epoch alone
// missed: a data WRITE (addEntity / addRelationship / addAsset below) that
// invalidates while an earlier fill is still in flight, where the pre-write
// snapshot would otherwise be cached straight over the top. One counter rather
// than two, because two invites the "which of these is load-bearing" question
// this PR has now answered wrongly twice.
let cacheGen = 0;
export function invalidate() { cache = null; cacheGen += 1; }

// Optionally pass the already-known signed-in user (the route guard has it) to
// skip a redundant getUser() round-trip.
export async function ensureData(user) {
  // Dates are kept as days from the day they were read, so a tab left open
  // overnight reads them again.
  if (cache && !cache.linksFailed && new Date(cachedAt).toDateString() === new Date().toDateString()) return cache;
  const gen = cacheGen;
  const tree = await loadTree(user);
  // ⚠️ A FILL THAT OUTLIVED ITS LOGIN IS NEVER CACHED. `invalidate()` runs on
  // every login change, but it can only clear what is ALREADY there — a load
  // still in flight lands AFTER it and used to assign straight over the top. So:
  // sign out while a cold Keep navigation is fetching, and this wrote the
  // signed-out client's whole tree into the cache a moment later; the next person
  // to sign in found a non-null cache and every sync accessor below served them
  // the previous client's entities, assets and policies. The router's dispatch
  // generation stops the stale RENDER (js/main.js); this stops the stale FILL,
  // which outlives it. Found by Codex, round 20 — the finding named cache fills
  // explicitly and the first fix only covered the render.
  //
  // The tree is still RETURNED, and the reason given here was WRONG: it said
  // "the only caller awaiting this call is the dispatch that started it".
  // There are three callers — `dispatchKeep` plus `renderKeepAddEntity`
  // (keep/views/keep.js) and the add-asset submit (keep/views/assets.js), both of
  // which invalidate and re-await after a write. The conclusion survives for a
  // different reason: those two DISCARD the return value and then `go(...)`,
  // which re-dispatches through the route guard — so a stale return reaches
  // nobody, and a sign-out mid-write lands on the login card. `dispatchKeep`
  // discards it too and checks its own generation before mounting. Found by an
  // independent review of the round-20 commit; a comment that is right about the
  // conclusion and wrong about the reason is the kind this PR keeps producing.
  if (cacheGen !== gen) return tree;
  cache = tree;
  cachedAt = Date.now();
  return cache;
}

// Load the tree again once it is older than `maxAge`: the desk watches its clients'
// records, and a client's policies change by their broker's hand. A failed reload keeps the rows on screen and says so, and a tree that
// failed to load is never fresh: "Try again" must read it again.
export async function refreshData(maxAge = 60_000) {
  if (!cache || (!cache.failed && Date.now() - cachedAt < maxAge)) return { ok: true };
  const gen = cacheGen;
  let tree;
  try { tree = await loadTree(); } catch { return { ok: false }; }
  if (tree.failed || cacheGen !== gen) return { ok: !tree.failed };
  cache = tree;
  cachedAt = Date.now();
  return { ok: true };
}

// Every row of a query. One response stops at the project's row limit (1,000 by
// default) without saying so, and a brokerage's books are longer than that.
// `query` must build a fresh, fully ordered select each call.
const PAGE = 1000;
async function allRows(query) {
  const data = [];
  for (let from = 0; ; from += PAGE) {
    const res = await query().range(from, from + PAGE - 1);
    if (res.error) return { data: [], error: res.error };
    data.push(...(res.data || []));
    if ((res.data || []).length < PAGE) return { data, error: null };
  }
}

async function loadTree(knownUser) {
  const user = knownUser || (await supabase.auth.getUser()).data.user;
  const uid = user ? user.id : null;

  let [profileRes, entRes, assetRes, polRes, relRes, unreadRes, sharedRes, docRes] = await Promise.all([
    supabase.from("profiles").select("full_name, role, reminder_email, reminder_schedule").eq("id", uid).maybeSingle(),
    allRows(() => supabase.from("entities").select("*").order("created_at").order("id")),
    allRows(() => supabase.from("assets").select("*").order("created_at").order("id")),
    allRows(() => supabase.from("policies").select("*").order("renewal_date").order("id")),
    allRows(() => supabase.from("entity_relationships").select("*").order("created_at").order("id")),
    // A broker reads their clients' messages too, so this names the owner.
    supabase.from("outreach_messages").select("id, subject").eq("owner", uid).is("read_at", null).order("sent_at", { ascending: false }).order("id").limit(50),
    supabase.from("shared_owners").select("*").order("owner_name").order("owner"),
    allRows(() => supabase.from("policy_documents").select("*").is("removed_at", null).order("added_at", { ascending: false }).order("id")),
  ]);

  // Until its migration is applied there is nowhere to keep a document.
  const documents = notShared(docRes.error) ? "off" : docRes.error ? "failed" : "ok";
  // Surface query failures (e.g. an RLS denial) instead of rendering silently empty.
  for (const [label, res] of [["profiles", profileRes], ["policy_documents", documents === "failed" ? docRes : {}], ["entities", entRes], ["assets", assetRes], ["policies", polRes], ["entity_relationships", relRes], ["outreach_messages", unreadRes]]) {
    if (res.error) console.warn(`loadTree: ${label} query failed —`, res.error.message);
  }

  // The role comes from this row and picks the portal, so a failed read must not
  // be guessed as "client" and kept for the whole login. The router shows its
  // could-not-load page, and the next visit reads again.
  if (profileRes.error) throw new Error(`profile could not be read: ${profileRes.error.message}`);
  const profile = profileRes.data || {};
  // Staff read their clients' policies through desk_policies, which leaves out
  // the lender's loan number. Until the migration that creates it is applied
  // (supabase/proposed/), it is simply not there: nothing shared, not a failure.
  if (STAFF.includes(profile.role)) {
    polRes = await allRows(() => supabase.from("desk_policies").select("*").order("renewal_date").order("id"));
    if (notShared(polRes.error)) polRes = { data: [], error: null };
    if (polRes.error) console.warn("loadTree: desk_policies query failed —", polRes.error.message);
  }
  // Until its migration is applied nothing is shared, as with desk_policies. Any other
  // failure costs the person their own records only when it hides whose they had open.
  const hasOwn = Boolean(entRes.error || (entRes.data || []).length), chosen = viewChoice.get();
  if (sharedRes.error && !notShared(sharedRes.error) && !STAFF.includes(profile.role)) {
    if (chosen ? chosen !== OWN : !hasOwn) throw new Error(`shared records could not be read: ${sharedRes.error.message}`);
    console.warn("loadTree: shared_owners query failed —", sharedRes.error.message);
  }
  const shared = STAFF.includes(profile.role) ? [] : (sharedRes.data || []).map((r) => ({ owner: r.owner, name: r.owner_name || "a client", since: r.since, locked: r.locked }));
  const viewed = pickOwner(shared, chosen, hasOwn);
  if (viewed) {
    const theirs = (view, by) => allRows(() => supabase.from(view).select("*").eq("owner", viewed.owner).order(by).order("id"));
    [entRes, assetRes, polRes, relRes] = await Promise.all([
      theirs("shared_entities", "created_at"), theirs("shared_assets", "created_at"), theirs("shared_policies", "renewal_date"), theirs("shared_relationships", "created_at"),
    ]);
    for (const res of [entRes, assetRes, polRes, relRes]) if (res.error) console.warn("loadTree: shared records failed —", res.error.message);
    // What the client sees as "Last opened". Nobody waits for it.
    if (!viewed.locked) supabase.rpc("note_shared_open", { p_owner: viewed.owner }).then(({ error }) => { if (error) console.warn("note_shared_open failed —", error.message); });
  }
  const entityRows = entRes.data || [];
  const assetRows = assetRes.data || [];
  const policyRows = polRes.data || [];
  const relRows = relRes.data || [];

  // Where a broker has recorded cover, every page reads that. The names it needs are
  // fetched only then; without them the policy's own text stands.
  const recorded = policyRows.some((r) => r.terms && Object.keys(r.terms).length);
  const defs = recorded ? await getCoverageParameters().catch(() => ({})) : {};
  const typeOf = new Map(assetRows.map((a) => [a.id, a.type]));

  // Index policies under their asset, assets under their entity.
  const docsByPolicy = groupBy((docRes.data || []).map(adaptDocument), (d) => d.policyId);
  const polByAsset = groupBy(policyRows.map((r) => withRecorded(adaptPolicy(r, docsByPolicy[r.id]), defs[listOf(typeOf.get(r.asset_id))] || [])), (p) => p._assetId);
  const allAssets = assetRows.map((a) => adaptAsset(a, polByAsset[a.id] || []));
  const assetsByEntity = groupBy(allAssets, (a) => a._entityId);
  const entities = entityRows.map((e) => adaptEntity(e, assetsByEntity[e.id] || [], Boolean(viewed)));

  const entityById = new Map(entities.map((e) => [e.id, e]));
  const relationships = relRows.map((r) => ({
    id: r.id, from: r.from_entity, to: r.to_entity, role: r.role, stake: r.stake,
  }));

  const name = profile.full_name || (user && user.email) || "Member";
  return {
    // An empty list from a failed read is not an empty portfolio (recordsFailed).
    failed: Boolean(entRes.error || assetRes.error || polRes.error),
    // "No owners" from a failed read must not be edited: saving would add the real
    // ones again. ensureData reads such a tree again.
    linksFailed: Boolean(relRes.error),
    viewing: viewed,
    documents,
    shared,
    user: {
      name,
      initials: initialsOf(name),
      email: (user && user.email) || "",
      role: profile.role || "client",
      id: uid,
      // False for someone who has a login only to view a client's records.
      isClient: profile.role === "client",
    },
    // Messages from the broker not opened yet. A failed read only hides the notice.
    unread: !viewed && Array.isArray(unreadRes.data) ? unreadRes.data : [],
    entities,
    entityById,
    assets: allAssets,
    relationships,
    prefs: {
      email: profile.reminder_email !== false,
      schedule: Array.isArray(profile.reminder_schedule) ? [...profile.reminder_schedule] : [...REMINDER_SCHEDULE],
    },
  };
}

// ── Row adapters (DB row → the stub's nested shape) ─────────────────────────
function adaptEntity(row, assets, viewed) {
  return {
    id: row.id,
    owner: row.owner,
    kind: row.kind,
    name: row.name,
    // Type label shown on the pill — the specific entity type (e.g. "LLC",
    // "S Corporation", "Revocable Trust", "Estate"). Coloured by `kind`.
    label: row.label,
    subtype: row.subtype || undefined,
    industry: row.industry || undefined,
    meta: row.meta || undefined,
    icon: row.kind === "business" ? "briefcase" : (row.kind === "trust" ? "doc" : undefined),
    initials: row.kind === "personal" && !viewed ? "ME" : initialsOf(row.name),
    viewed, // someone else's records: "You" would name the wrong person
    assets,
  };
}

function adaptAsset(row, policies) {
  return {
    id: row.id,
    _entityId: row.entity_id,
    type: row.type,
    name: row.name,
    meta: row.meta || "",
    value: row.value != null ? Number(row.value) : null,
    facts: row.facts || [],
    attrs: row.attrs || {},
    held: row.held || [],
    policies,
  };
}

function adaptPolicy(row, documents = []) {
  // Card icon + tile colour come from the single policy-line source (keep/
  // policies.js), the same map the Policies table + type label read from.
  const pres = policyPresentation(row.line);
  return {
    id: row.id,
    _assetId: row.asset_id,
    line: row.line,
    form: row.form,
    icon: pres.card,
    cic: pres.color,
    carrier: row.carrier,
    naic: row.naic,
    number: row.number,
    status: row.status,
    autoRenew: row.auto_renew,
    renewalDate: row.renewal_date,
    renewalInDays: daysFromToday(row.renewal_date),
    effectiveDate: row.effective_date,
    effectiveInDays: daysFromToday(row.effective_date),
    namedInsured: row.named_insured,
    agent: row.agent,
    agentContact: row.agent_contact,
    premiumAmount: row.premium_amount != null ? Number(row.premium_amount) : null,
    premiumPeriod: row.premium_period || null,
    paymentPlan: row.payment_plan,
    billingStatus: row.billing_status,
    coverages: row.coverages || [],
    endorsements: row.endorsements || [],
    deductibles: row.deductibles || [],
    discounts: row.discounts || [],
    interests: row.interests || [],
    documents, // files, from policy_documents; the policies.documents column holds names with no file
    details: row.details || [],
    claims: row.claims,
    // What the broker recorded for each coverage parameter, and when.
    terms: row.terms || {},
    termsCheckedAt: row.terms_checked_at || null,
  };
}

// `filed`: the file is there. A broker also sees one whose upload never finished.
function adaptDocument(row) {
  return { id: row.id, policyId: row.policy_id, kind: row.kind, name: row.name, type: row.file_type, path: row.file_path, at: Date.parse(row.added_at), filed: Boolean(row.filed_at) };
}

// ── Accessors over the loaded cache (sync; call ensureData() first) ──────────
export function getUser() { return cache ? cache.user : null; }

// Which portal this login belongs in: the broker desk (#/desk) for brokers and
// underwriters, the Keep for everyone else. Decides what to SHOW; what a staff
// login may read or write is the row policies' decision.
const STAFF = ["broker", "underwriter"];
export function isStaff() { return STAFF.includes(getUser()?.role); }

// A view a staff login reads through that supabase/proposed/ has not created
// yet: nothing is shared, which is not a failure.
const notShared = (error) => Boolean(error) && ["PGRST205", "42P01"].includes(error.code);

// The clients this login may see, by name. The view decides who they are.
export async function loadClients() {
  const { data, error } = await allRows(() => supabase.from("desk_clients").select("id, full_name").order("full_name").order("id"));
  if (notShared(error)) return { ok: true, clients: [] };
  if (error) { console.warn("loadClients failed —", error.message); return { ok: false, clients: [] }; }
  return { ok: true, clients: (data || []).map((c) => ({ id: c.id, name: c.full_name || "Unnamed client", named: Boolean(c.full_name) })) };
}

// The brokerage's own underwriter list. `shared: false` means there is nowhere
// to keep one yet, so the desk shows the sample and offers no editing.
export async function loadDirectory() {
  const [c, u] = await Promise.all(["desk_companies", "desk_underwriters"].map((t) => allRows(() => supabase.from(t).select("*").order("name").order("id"))));
  if (notShared(c.error) || notShared(u.error)) return { ok: true, shared: false, companies: [], underwriters: [] };
  if (c.error || u.error) { console.warn("loadDirectory failed —", (c.error || u.error).message); return { ok: false, shared: false, companies: [], underwriters: [] }; }
  // Whether approval can be kept for each state: a column a database may lack. An
  // empty list cannot show it, so it is asked for.
  const rows = c.data || [];
  const perState = rows.length ? "by_state" in rows[0] : !(await supabase.from("desk_companies").select("by_state").limit(1)).error;
  return { ok: true, shared: true, perState, companies: rows.map(companyFrom), underwriters: (u.data || []).map(underwriterFrom) };
}

// Add an entry, or change the one `entry` was read as. `stale`: someone else has
// changed or removed it since, and nothing was written.
async function saveListed(table, row, entry) {
  const { data, error } = entry
    ? await supabase.from(table).update(row).eq("id", entry.id).eq("updated_at", entry.seen).select("*")
    : await supabase.from(table).insert(row).select("*");
  if (error) { console.warn(`${table} save failed —`, error.message); return { ok: false, taken: error.code === "23505" }; }
  return (data || []).length ? { ok: true, row: data[0] } : { ok: false, stale: true };
}
export const saveCompany = (row, entry) => saveListed("desk_companies", row, entry);
export const saveUnderwriter = (row, entry) => saveListed("desk_underwriters", row, entry);

// ── What a broker records about cover (js/desk/views/cover-entry.js, client-list.js) ──
// Both saves name the version they were made from. `stale`: another broker has saved
// since, and nothing was written.
async function saveSeen(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) { console.warn(`${fn} failed —`, error.message); return { ok: false }; }
  return data ? { ok: true, stamp: data } : { ok: false, stale: true };
}
// `facts`: { effective, renewal, premium, period }, null for each that did not change.
export async function savePolicyRecord(policy, terms, facts) {
  const res = await saveSeen("save_policy_record", {
    p_policy: policy.id, p_seen: policy.termsCheckedAt, p_terms: terms,
    p_effective: facts.effective, p_renewal: facts.renewal, p_premium: facts.premium, p_period: facts.period,
  });
  if (res.ok) invalidate();
  return res;
}
// One policy PDF, as base64, read by Claude for the Record cover form. Nothing is kept.
// → { ok, model, kind, facts, rows } or { ok: false, reason }
export async function readPolicyPdf({ policyId, keys, pdf }) {
  const { data, error } = await supabase.functions.invoke("policy-read", { body: { policyId, keys, pdf } });
  if (error) console.warn("readPolicyPdf failed —", error.message);
  return !error && data && typeof data.ok === "boolean" ? data : { ok: false, reason: "unavailable" };
}
export const saveChecklist = (state, seen, choices) => saveSeen("save_coverage_checklist", { p_state: state, p_seen: seen, p_choices: choices });

// The brokerage's checklist of coverage rows, for its brokers and its clients alike.
// → { ok, of: (state) => ({ choices, seen }) }; a state never saved has no choices.
export async function loadChecklists() {
  const theirs = viewing();
  const { data, error } = await (theirs ? supabase.from("shared_checklists").select("state, choices, updated_at").eq("owner", theirs.owner)
    : supabase.from("coverage_checklists").select("state, choices, updated_at"));
  if (error && !notShared(error)) console.warn("loadChecklists failed —", error.message);
  const rows = new Map((data || []).map((r) => [r.state, { choices: r.choices || {}, seen: r.updated_at }]));
  return { ok: !error || notShared(error), of: (state) => rows.get(state) || { choices: {}, seen: null } };
}

// Take an underwriter off the list, and their company with the last of its people.
export async function removeUnderwriter({ underwriter, company, last }) {
  const { data, error } = await supabase.from("desk_underwriters").delete().eq("id", underwriter.id).select("id");
  if (error || !(data || []).length) {
    if (error) console.warn("removeUnderwriter failed —", error.message);
    return { ok: false };
  }
  // Refused by the database when somebody has been added there since.
  if (last) await supabase.from("desk_companies").delete().eq("id", company.id);
  return { ok: true };
}

// True when the entities, assets or policies could not be read, so a view that
// judges cover can say so instead of reporting everything as missing.
export function recordsFailed() { return Boolean(cache && cache.failed); }

// Every entity in the open records, family members included. A copy, so a caller
// may sort it.
export function getEntities() { return cache ? [...cache.entities] : []; }

export function getEntity(id) { return cache ? cache.entityById.get(id) || null : null; }

// Every asset across all entities, each paired with its owning entity (null when
// the asset points at an entity that didn't load — a true orphan asset).
export function getAllAssets() {
  if (!cache) return [];
  return cache.assets.map((a) => ({ asset: a, entity: cache.entityById.get(a._entityId) || null }));
}

export function findAsset(assetId) {
  if (!cache) return null;
  // Resolve against the authoritative asset list (same source the Assets table
  // is built from), then attach the entity — which may be null for an orphan
  // asset whose entity didn't load. Searching only nested entity.assets would
  // miss those and bounce a valid click away from its detail page.
  const asset = cache.assets.find((a) => a.id === assetId);
  if (!asset) return null;
  return { asset, entity: cache.entityById.get(asset._entityId) || null };
}

export function findPolicy(policyId) {
  if (!cache) return null;
  for (const entity of cache.entities) {
    for (const asset of entity.assets) {
      const policy = (asset.policies || []).find((p) => p.id === policyId);
      if (policy) return { entity, asset, policy };
    }
  }
  return null;
}

// Relationship-map data: every entity referenced by a relationship, plus edges.
export function getMapData() {
  if (!cache) return { nodes: [], edges: [] };
  const ids = new Set();
  // The graph shows every individual — "You" (personal) plus all the people you've
  // added (spouse, partners…), even those with no relationship yet, so no one is
  // missing from the flowchart — plus any entity that appears in a relationship
  // edge. Unlinked people simply sit in the top band with no connectors.
  cache.entities.forEach((e) => { if (isIndividual(e)) ids.add(e.id); });
  cache.relationships.forEach((r) => { ids.add(r.from); ids.add(r.to); });
  const nodes = [...ids].map((id) => {
    const e = cache.entityById.get(id);
    if (!e) return null;
    return {
      id: e.id,
      kind: e.kind,
      viewed: e.viewed,
      subtype: e.subtype || e.label || "",
      name: e.name,
      // Personal shows real initials on the map (e.g. "JM"), consistent with the
      // other individual nodes — not the "ME" marker used in the entity views.
      initials: e.kind === "personal" ? initialsOf(e.name) : e.initials,
      assetNames: (e.assets || []).map((a) => a.name),
      assetIcons: (e.assets || []).map((a) => assetMeta(a.type).icon),
      href: `#/keep/entity/${e.id}`,
    };
  }).filter(Boolean);
  // Only keep edges whose endpoints both survived (a relationship to an entity
  // that didn't load would otherwise crash the map renderer).
  const present = new Set(nodes.map((n) => n.id));
  const edges = cache.relationships
    .filter((r) => present.has(r.from) && present.has(r.to))
    .map((r) => ({ from: r.from, to: r.to, role: r.role, stake: r.stake || "" }));
  return { nodes, edges };
}

// ── Reminder preferences (profiles) ─────────────────────────────────────────
export function getPrefs() {
  return cache ? cache.prefs : { email: true, schedule: [...REMINDER_SCHEDULE] };
}

export async function savePrefs(prefs, epoch) {
  const { data: { user } } = await supabase.auth.getUser();
  if (loginChanged(user, epoch)) return { ok: false };
  const { data, error } = await supabase.from("profiles")
    .update({ reminder_email: prefs.email, reminder_schedule: prefs.schedule })
    .eq("id", user.id).select("id");
  if (error) console.warn("savePrefs failed —", error.message);
  if (error || (data || []).length !== 1) return { ok: false };
  if (cache && authEpoch() === epoch) cache.prefs = prefs;
  return { ok: true };
}

// ── The Help desk's model tier (help_settings) ──────────────────────────────
//
// Broker-only, in the database and not only in the UI: `hs_broker_select` and
// `hs_broker_update` key on the caller's `profiles.role`, so a client's read
// returns zero rows and their write matches none. The role check in the view is
// for what to RENDER; this is where the boundary actually is.
//
// ⚠️ NOT PART OF `cache`. Every Keep read goes through `loadTree`, which caches
// for the length of the login — and a tier a broker just changed must not be
// read back from a snapshot taken before they changed it. CLAUDE.md records what
// that class of staleness has already cost here; a settings row is read when the
// control renders and written when it moves, and that is all.

export async function getHelpModel() {
  const { data, error } = await supabase.from("help_settings").select("model").maybeSingle();
  // ⚠️ THREE OUTCOMES, NOT TWO, and collapsing them is the defect to avoid: a
  // broker whose read FAILED must not be shown the default as though it were
  // the stored value — they would conclude the switch says Opus when nobody
  // knows what it says. `ok: false` is for "could not read"; a null `model` with
  // `ok: true` is a genuinely empty table.
  if (error) return { ok: false, error: error.message, model: null };
  return { ok: true, model: data ? data.model : null };
}

export async function setHelpModel(model) {
  // The singleton row has no id a caller should have to know, and `authenticated`
  // holds UPDATE on `model` ALONE — `updated_at`/`updated_by` are stamped by a
  // trigger, and sending them here would be refused with 42501 rather than
  // ignored. `eq("id", true)` names the one row without asserting anything the
  // policy does not already enforce.
  const { data, error } = await supabase.from("help_settings")
    .update({ model })
    .eq("id", true)
    .select("model")
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  // ⚠️ A ROW COUNT OF ZERO IS NOT SUCCESS. An UPDATE whose policy `using` clause
  // matches nothing is a silent no-op in PostgREST — 204, no error — so a client
  // who somehow reached this would be told their change saved. Measured as part
  // of this migration's probe 8: a client UPDATE returns 0 rows, not 42501.
  if (!data) return { ok: false, error: "No settings row was updated." };
  return { ok: true, model: data.model };
}

// ── Writes (clients have CRUD on their own entities/assets) ──────────────────
export async function addEntity({ kind, name, typeLabel }) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not signed in" };
  // Don't store a free-text identity ("You · personal", "Company") — all labels
  // derive from `kind` + `subtype` via entity-display. `subtype` is the one
  // specific-type column; `label` is left null (display-only, always derived).
  const { data, error } = await supabase.from("entities")
    .insert({ owner: user.id, kind, name, label: null, subtype: typeLabel || null })
    .select().single();
  if (error) return { ok: false, error: error.message };
  invalidate();
  return { ok: true, id: data.id, owner: user.id };
}

// Create a directed ownership/relationship edge: `fromEntity` (owner) holds
// `toEntity`, with a role and optional stake ("60%"). `owner` is whoever owns the
// entity, never whoever is signed in by now: RLS keys owner=auth.uid(), so when another
// tab changed the login the row is refused, not filed under the new one.
export async function addRelationship({ owner, fromEntity, toEntity, role, stake }) {
  const { error } = await supabase.from("entity_relationships")
    .insert({ owner, from_entity: fromEntity, to_entity: toEntity, role: role || "Owner", stake: stake || null });
  if (error) return { ok: false, error: error.message };
  invalidate();
  return { ok: true };
}

// The stored owners of one entity: [{ id, from, role, stake }].
export function getOwners(entityId) {
  return cache ? cache.relationships.filter((r) => r.to === entityId) : [];
}
export function ownersKnown() { return Boolean(cache && !cache.linksFailed); }
// Are the ownership links on hand, reading them again when the last read failed?
export async function loadOwners() {
  if (!ownersKnown()) await ensureData().catch(() => null);
  return ownersKnown();
}
export function getRelationships() { return cache ? cache.relationships : []; }

// Apply `ownershipChanges` (logic/ownership.js). Removals go last, so a failure
// part-way leaves an owner too many to see and correct, never one missing.
export async function saveOwners(entityId, { add, update, remove }) {
  const entity = getEntity(entityId);
  if (!entity) return { ok: false };
  const table = () => supabase.from("entity_relationships");
  const steps = [
    ...update.map((u) => () => table().update({ from_entity: u.from, role: u.role, stake: u.stake }).eq("id", u.id).select("id")),
    ...add.map((a) => () => addRelationship({ owner: entity.owner, fromEntity: a.from, toEntity: entityId, role: a.role, stake: a.stake })),
    ...remove.map((id) => () => table().delete().eq("id", id).select("id")),
  ];
  let ok = true;
  for (const step of steps) {
    const res = await step();
    if (res.ok === false || res.error || (res.data && !res.data.length)) { ok = false; break; }
  }
  invalidate();
  return { ok };
}

export async function addAsset({ entityId, type, name, meta, value }) {
  const { error, data } = await supabase.from("assets")
    .insert({
      entity_id: entityId, type, name,
      meta: meta || "", value: value != null ? value : null,
      facts: [], attrs: {}, held: [],
    })
    .select().single();
  if (error) return { ok: false, error: error.message };
  invalidate();
  return { ok: true, id: data.id };
}

// Edits and deletions of the client's own records. RLS answers a row that isn't
// theirs, or is gone, with zero rows and no error, so each one asks for the row
// back and treats none as a failure.
async function changed(query, label) {
  const { data, error } = await query.select("id");
  if (error || !data || !data.length) {
    console.warn(`${label} failed —`, error ? error.message : "no row matched");
    // 23503: the database's own refusal to delete what still has a policy.
    return { ok: false, hasPolicies: error?.code === "23503" };
  }
  invalidate();
  return { ok: true };
}

export const updateAsset = (id, patch) => changed(supabase.from("assets").update(patch).eq("id", id), "updateAsset");
export const updateEntity = (id, patch) => changed(supabase.from("entities").update(patch).eq("id", id), "updateEntity");

// A policy is the broker's record and would be deleted with its asset, so the
// live table is asked first: the page may have been open since before one was added.
// supabase/migrations/20261226222317_keep_assets_with_policies.sql closes the moment
// between that answer and the delete.
async function hasPolicies(query) {
  const { data, error } = await query.limit(1);
  return error ? { ok: false } : { ok: true, any: data.length > 0 };
}

export async function deleteAsset(id) {
  const p = await hasPolicies(supabase.from("policies").select("id").eq("asset_id", id));
  if (!p.ok || p.any) return { ok: false, hasPolicies: Boolean(p.any) };
  return changed(supabase.from("assets").delete().eq("id", id), "deleteAsset");
}

export async function deleteEntity(id) {
  // Asked by entity, not by a list of its assets, which the API would cut at one page.
  const p = await hasPolicies(supabase.from("policies").select("id, assets!inner(entity_id)").eq("assets.entity_id", id));
  if (!p.ok || p.any) return { ok: false, hasPolicies: Boolean(p.any) };
  return changed(supabase.from("entities").delete().eq("id", id), "deleteEntity");
}

// Replace an asset's `attrs`. `change` builds the new value from the row as it is
// now, not from the copy this page loaded, which can be hours old: the whole
// column is written, so building on an old copy would undo what was saved since.
// The update also names the value it was built from: when another tab saved in
// between it matches no row, and the change is built again on the newer one.
// Still no match after three tries is a failure, not a save.
export async function saveAssetAttrs(assetId, change) {
  for (let tries = 0; tries < 3; tries += 1) {
    const read = await supabase.from("assets").select("attrs").eq("id", assetId).maybeSingle();
    if (read.error || !read.data) {
      if (read.error) console.warn("saveAssetAttrs read failed —", read.error.message);
      return { ok: false };
    }
    const attrs = change(read.data.attrs);
    const { data, error } = await supabase.from("assets").update({ attrs })
      .eq("id", assetId).eq("attrs", JSON.stringify(read.data.attrs)).select("id");
    if (error) { console.warn("saveAssetAttrs failed —", error.message); return { ok: false }; }
    if ((data || []).length) { invalidate(); return { ok: true, attrs }; }
  }
  return { ok: false };
}

// ── Policy enhancement requests ──────────────────────────────────────────────
// A client asks the broker to add/increase coverage; the broker gives final
// approval. Emails (to broker + client) fire at both steps via the
// notify-enhancement Edge Function. Requests are fetched fresh (not part of the
// cached tree) so status changes show without a full reload.
function adaptRequest(row) {
  return {
    id: row.id,
    owner: row.owner,
    policyId: row.policy_id || null,
    assetId: row.asset_id || null,
    entityId: row.entity_id || null,
    subject: row.subject,
    message: row.message,
    context: row.context || "",
    status: row.status,
    kind: row.kind || "change",
    createdInDays: daysFromToday((row.created_at || "").slice(0, 10)),
  };
}

//
// `epoch` is `authEpoch()` from when the form was drawn. What it holds belongs to
// that login, and the insert is made as whoever is signed in by now, so a login
// that has changed sends nothing. The user is compared as well because another
// tab's new session can be in storage before this tab hears of it. After this
// check the row names the user, and the insert rule refuses any other login.
const LOGIN_CHANGED = "Your sign-in changed, so this was not sent. Reload the page and try again.";
const loginChanged = (user, epoch) => !user || epoch !== loginEpoch || !loginKey || !loginKey.startsWith(`${user.id}:`);
export async function addEnhancementRequest({ subject, message, policyId, assetId, entityId, context, kind = "change", epoch }) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not signed in" };
  if (loginChanged(user, epoch)) return { ok: false, error: LOGIN_CHANGED };
  // It would be filed under the viewer, about the client's policy.
  if (viewing()) return { ok: false, error: "These records are read only." };
  const { data, error } = await supabase.from("enhancement_requests")
    .insert({
      owner: user.id, subject, message,
      policy_id: policyId || null, asset_id: assetId || null, entity_id: entityId || null,
      context: context || null, kind,
    })
    .select().single();
  if (error) return { ok: false, error: error.message };
  return { ok: true, id: data.id };
}

// ── The conversation on a request ───────────────────────────────────────────
// `loadEnhancementRequests` and this read what RLS lets the caller see: their own
// requests, or every request for a broker or an underwriter.
const FILE_BUCKET = "request-files";
const adaptMessage = (row) => ({
  id: row.id, requestId: row.request_id, mine: row.author != null && row.author === getUser()?.id,
  role: row.author_role, body: row.body, fileName: row.file_name, filePath: row.file_path, at: row.created_at,
});

// One request's messages, or every message the caller can see, oldest first.
// null when they could not be read, which is not the same as having none.
export async function loadRequestMessages(requestId) {
  if (viewing()) return [];
  const { data, error } = await allRows(() => {
    const q = supabase.from("request_messages").select("*").order("created_at").order("id");
    return requestId ? q.eq("request_id", requestId) : q;
  });
  if (error) { console.warn("loadRequestMessages failed —", error.message); return null; }
  return data.map(adaptMessage);
}

// The file goes up first, so a message never names a file that is not there. Where a
// file went is kept until a message names it: nothing can delete a file, so trying
// again after the message failed must not send a second copy.
// `epoch` is the login the form was drawn under, as in addEnhancementRequest. It is
// asked again after the upload, which can take a while.
const uploadedTo = new WeakMap();
export async function sendMessage(requestId, { body, file, epoch }) {
  const changed = async () => loginChanged((await supabase.auth.getUser()).data.user, epoch);
  if (await changed()) return { ok: false, error: LOGIN_CHANGED };
  const row = { request_id: requestId, body: (body || "").trim() };
  if (file) {
    row.file_name = file.name.slice(-200);
    row.file_path = uploadedTo.get(file);
    if (!row.file_path?.startsWith(`${requestId}/`)) {
      row.file_path = `${requestId}/${crypto.randomUUID()}/${storageName(file.name)}`;
      const { error } = await supabase.storage.from(FILE_BUCKET).upload(row.file_path, file, { contentType: file.type });
      if (error) { console.warn("upload failed —", error.message); return { ok: false, error: "That file could not be sent. Please try again." }; }
      uploadedTo.set(file, row.file_path);
    }
    if (await changed()) return { ok: false, error: LOGIN_CHANGED };
  }
  const { data, error } = await supabase.from("request_messages").insert(row).select().single();
  if (error) { console.warn("sendMessage failed —", error.message); return { ok: false, error: "Your message could not be sent. Please try again." }; }
  if (file) uploadedTo.delete(file);
  if (isStaff()) notifyEnhancement(requestId, "message"); // the client's email; nobody waits for it
  return { ok: true, message: adaptMessage(data) };
}

// A link to one file that works for a minute, and downloads it under its own name.
export async function fileLink(path, name, bucket = FILE_BUCKET) {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60, { download: name });
  if (error) { console.warn("fileLink failed —", error.message); return null; }
  return data.signedUrl;
}

// A stored file's bytes, or null.
export async function downloadStored(path, bucket) {
  const { data, error } = await supabase.storage.from(bucket).download(path);
  if (error) { console.warn("downloadStored failed —", error.message); return null; }
  return data.arrayBuffer();
}

// ── Policy documents (policy_documents, the policy-files bucket) ─────────────
export const DOC_BUCKET = "policy-files";
// "ok", "failed" (could not be read) or "off" (the database has nowhere to keep them yet).
export function documentsState() { return cache ? cache.documents : "failed"; }

// The row comes first because the database picks where the file goes, and the client
// sees neither until the last step says the file is there. A failure on the way takes
// back what was started. `epoch` as in sendMessage.
export async function addDocument({ policyId, kind, name, type, file, epoch }) {
  const changed = async () => loginChanged((await supabase.auth.getUser()).data.user, epoch);
  if (await changed()) return { ok: false, error: LOGIN_CHANGED };
  const { data: row, error } = await supabase.from("policy_documents")
    .insert({ policy_id: policyId, kind, name, file_type: type }).select().single();
  if (error) {
    console.warn("addDocument failed —", error.message);
    return { ok: false, error: error.code === "54000" ? "This policy already holds 20 documents. Remove one first." : "That was not saved. Check your connection and try again." };
  }
  const doc = adaptDocument(row);
  const up = await supabase.storage.from(DOC_BUCKET).upload(doc.path, file, { contentType: type });
  const filed = up.error ? up : await supabase.from("policy_documents").update({ filed_at: new Date().toISOString() }).eq("id", doc.id).select("id").single();
  invalidate();
  if (!filed.error) return { ok: true };
  console.warn("addDocument upload failed —", filed.error.message);
  await removeDocument(doc);
  return { ok: false, error: "That file could not be sent. Please try again." };
}

// The client loses it with the first step. The file goes with the second; one left behind
// is unreadable to them and is deleted by the next clearRemoved().
export async function removeDocument(doc) {
  const { data, error } = await supabase.from("policy_documents").update({ removed_at: new Date().toISOString() }).eq("id", doc.id).select("id");
  if (error || !(data || []).length) { console.warn("removeDocument failed —", error ? error.message : "no row"); return { ok: false }; }
  invalidate();
  await deleteFiles([doc.path]);
  return { ok: true };
}
async function deleteFiles(paths) {
  const { error } = await supabase.storage.from(DOC_BUCKET).remove(paths);
  if (error) console.warn("deleting a removed document's file failed —", error.message);
}
// Files whose document was removed but which could not be deleted at the time.
export async function clearRemoved(policyIds) {
  if (!policyIds.length) return;
  const { data } = await supabase.from("policy_documents").select("policy_id, file_path").in("policy_id", policyIds).not("removed_at", "is", null);
  const gone = new Set((data || []).map((r) => r.file_path));
  const left = await Promise.all([...new Set((data || []).map((r) => r.policy_id))].map(async (id) => {
    const listed = await supabase.storage.from(DOC_BUCKET).list(id, { limit: 100 });
    return (listed.data || []).map((f) => `${id}/${f.name}`).filter((path) => gone.has(path));
  }));
  if (left.flat().length) await deleteFiles(left.flat());
}

// Calls back when a request or a message the caller can see is added or changed.
// Returns the function that stops it.
export function watchRequests(onChange) {
  const channel = supabase.channel("requests")
    .on("postgres_changes", { event: "*", schema: "public", table: "enhancement_requests" }, onChange)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "request_messages" }, onChange)
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

// ── Outreach: messages from the broker, and how each gap was settled ─────────
// The same reads serve both portals: a client gets their own rows, a broker their
// clients' (om_select, od_select). Each write takes `epoch`, as above.
const adaptOutreach = (row) => ({
  id: row.id, clientId: row.owner, assetId: row.asset_id, assetName: row.asset_name, campaign: row.campaign,
  subject: row.subject, body: row.body, at: Date.parse(row.sent_at), readAt: row.read_at,
});
const adaptDecision = (row) => ({
  assetId: row.asset_id, finding: row.finding, title: row.title, decision: row.decision, reason: row.reason || "", at: Date.parse(row.decided_at),
});
export async function loadMessages() {
  const { data, error } = await allRows(() => supabase.from("outreach_messages").select("*").order("sent_at", { ascending: false }).order("id"));
  if (error) { console.warn("loadMessages failed —", error.message); return { ok: false, messages: [] }; }
  return { ok: true, messages: data.map(adaptOutreach) };
}
export async function loadDecisions() {
  if (viewing()) return { ok: false, decisions: [] };
  const { data, error } = await allRows(() => supabase.from("outreach_decisions").select("*").order("decided_at", { ascending: false }).order("id"));
  if (error) { console.warn("loadDecisions failed —", error.message); return { ok: false, decisions: [] }; }
  return { ok: true, decisions: data.map(adaptDecision) };
}

// Put a message in a client's account. `refused`: the database said no, because
// the client opted out of this kind or is not this broker's.
export async function sendToClient({ clientId, asset, campaign, subject, body, epoch }) {
  const { data: { user } } = await supabase.auth.getUser();
  if (loginChanged(user, epoch)) return { ok: false, error: LOGIN_CHANGED };
  const { data, error } = await supabase.from("outreach_messages").insert({
    owner: clientId, asset_id: asset ? asset.id : null, asset_name: asset ? asset.name.slice(0, 200) : null, campaign, subject, body,
  }).select("*").single();
  if (error) { console.warn("sendToClient failed —", error.message); return { ok: false, refused: error.code === "42501", error: "It could not be sent. Please try again." }; }
  return { ok: true, message: adaptOutreach(data) };
}

// `rows` from decisionRow (keep/logic/decisions.js).
export async function saveDecisions(rows, epoch) {
  const { data: { user } } = await supabase.auth.getUser();
  if (loginChanged(user, epoch)) return { ok: false, error: LOGIN_CHANGED };
  const { error } = await supabase.from("outreach_decisions").insert(rows);
  if (error) { console.warn("saveDecisions failed —", error.message); return { ok: false, error: "It could not be saved. Please try again." }; }
  return { ok: true };
}

export function getUnread() { return cache ? cache.unread : []; }
export async function markMessagesRead(ids) {
  if (!ids.length) return;
  if (cache) cache.unread = cache.unread.filter((m) => !ids.includes(m.id));
  const { error } = await supabase.from("outreach_messages").update({ read_at: new Date().toISOString() }).in("id", ids).is("read_at", null);
  if (error) console.warn("markMessagesRead failed —", error.message);
}

// What the client agrees to receive. Read when the page is drawn, not cached.
export async function loadOutreachPrefs() {
  const { data, error } = await supabase.from("profiles").select("outreach_reviews, outreach_offers, outreach_updates").eq("id", getUser()?.id).maybeSingle();
  if (error || !data) { console.warn("loadOutreachPrefs failed —", error && error.message); return null; }
  return { reviews: data.outreach_reviews, offers: data.outreach_offers, updates: data.outreach_updates };
}
export async function saveOutreachPref(kind, on, epoch) {
  const { data: { user } } = await supabase.auth.getUser();
  if (loginChanged(user, epoch)) return { ok: false };
  const { data, error } = await supabase.from("profiles").update({ [`outreach_${kind}`]: on }).eq("id", user.id).select("id");
  if (error) console.warn("saveOutreachPref failed —", error.message);
  return { ok: !error && (data || []).length === 1 };
}

// ── People who can view (access_grants) ─────────────────────────────────────
// `clientId` is the signed-in client, or one of a broker's clients on the desk.
// `available: false` means the database has nowhere to keep them yet.
export async function loadGrants(clientId) {
  const { data, error } = await supabase.from("access_grants").select("*").eq("owner", clientId).order("created_at").order("id");
  if (notShared(error)) return { ok: true, available: false, grants: [] };
  if (error) { console.warn("loadGrants failed —", error.message); return { ok: false, available: true, grants: [] }; }
  return { ok: true, available: true, grants: data.map((r) => ({
    id: r.id, name: r.name, email: r.email, relation: r.relation, since: Date.parse(r.created_at),
    ended: r.ended_at ? Date.parse(r.ended_at) : null, opened: r.last_opened_at ? Date.parse(r.last_opened_at) : null,
  })) };
}
export async function addGrant(row, epoch) {
  const { data: { user } } = await supabase.auth.getUser();
  if (loginChanged(user, epoch)) return { ok: false, error: LOGIN_CHANGED };
  const { error } = await supabase.from("access_grants").insert(row);
  if (error) { console.warn("addGrant failed —", error.message); return { ok: false, error: grantProblem(error.code) }; }
  return { ok: true };
}
// The database sets the time itself. Already ended in another tab counts as done.
export async function endGrant(id) {
  const { error } = await supabase.from("access_grants").update({ ended_at: new Date().toISOString() }).eq("id", id).is("ended_at", null);
  if (error) console.warn("endGrant failed —", error.message);
  return { ok: !error };
}

// ── Help desk (feature 003) ─────────────────────────────────────────────────
// Asks the help-ask Edge Function. Sends ONLY the question: the function reads
// this client's records server-side, scoped to the owner id it resolves from the
// JWT, because a request body is client-controlled and grounding an answer on
// body-supplied records is the IDOR feature 002's review found.
//
// Returns the RAW payload; js/keep/logic/help.js → answerShape() normalises it.
// Every failure returns that same shape rather than throwing, so the view has
// one path (FR-17) and a null answer can never render as text.
// `history` is the earlier questions and answers of this visit, so "and when does
// it renew?" can be understood. The function bounds it and treats it as data.
export async function askHelp(question, { signal, history = [] } = {}) {
  try {
    const { data, error } = await supabase.functions.invoke("help-ask", {
      body: history.length ? { question, history } : { question },
      ...(signal ? { signal } : {}),
    });
    // An aborted request is the user navigating away or asking again — not a
    // failure to report, and not an answer either.
    if (signal?.aborted) return { answer: null, reason: "aborted" };
    if (error) {
    // A network failure, a 5xx and a 404 are the same thing to a client: all are
    // "not available", and the caller does not need to know which (FR-17). (This
    // said "410 is the retired stub still being deployed" — that was about
    // `desk-ask`, which nothing calls; this endpoint is `help-ask`.)
      console.warn("askHelp failed —", error.message);
      return { answer: null, reason: "unavailable" };
    }
    return data || { answer: null, reason: "malformed" };
  } catch (e) {
    if (signal?.aborted) return { answer: null, reason: "aborted" };
    console.warn("askHelp threw —", e && e.message);
    return { answer: null, reason: "unavailable" };
  }
}

// The help corpus. Fetched once and cached: it seeds the suggestion chips and
// the credited-source titles, and it is the SAME file the Edge Function reads,
// so chips, prompt and credits cannot drift from one another.
let helpGuideCache = null;
export async function loadHelpGuide() {
  if (helpGuideCache) return helpGuideCache;
  try {
    const res = await fetch("content/help-guide.json");
    if (!res.ok) return { topics: [] };
    const data = await res.json();
    helpGuideCache = data && Array.isArray(data.topics) ? data : { topics: [] };
    return helpGuideCache;
  } catch {
    // The page must still render without chips rather than white-screening.
    return { topics: [] };
  }
}

export async function loadEnhancementRequests() { return (await loadRequests()).requests; }

// The same list, saying whether it could be read: an empty pipeline and an
// unreadable one look alike otherwise.
// Requests, their messages and decisions are not shared, and a viewer's own are about
// other records: while someone else's records are open these three read nothing.
export async function loadRequests() {
  if (viewing()) return { ok: true, requests: [] };
  const { data, error } = await allRows(() => supabase.from("enhancement_requests").select("*").order("created_at", { ascending: false }).order("id"));
  if (error) { console.warn("loadRequests failed —", error.message); return { ok: false, requests: [] }; }
  return { ok: true, requests: data.map(adaptRequest) };
}

// Ask the Edge Function to email about a request: "requested", the stage it has moved
// to, or "message". Best-effort: what it announces is already saved.
export async function notifyEnhancement(requestId, event) {
  try {
    const { data, error } = await supabase.functions.invoke("notify-enhancement", { body: { requestId, event } });
    if (error) { console.warn("notifyEnhancement failed —", error.message); return { ok: false, error: error.message }; }
    return { ok: true, result: data };
  } catch (e) {
    console.warn("notifyEnhancement threw —", e.message);
    return { ok: false, error: e.message };
  }
}

// Broker/underwriter stage change (broker_review, underwriting, approved,
// declined). RLS enforces the role; sets approved_at when approving. `from` is
// the stage on the person's screen: if someone else has moved the request since,
// nothing is written and the answer is `{ ok: false, stale: true }`. The client is
// emailed about the new stage, and nobody waits for that.
export async function advanceRequest(requestId, status, from) {
  const patch = { status };
  if (status === "approved") patch.approved_at = new Date().toISOString();
  const { data, error } = await supabase.from("enhancement_requests").update(patch).eq("id", requestId).eq("status", from).select("id");
  if (error) { console.warn("advanceRequest failed —", error.message); return { ok: false, error: error.message }; }
  if (!(data || []).length) return { ok: false, stale: true };
  notifyEnhancement(requestId, status);
  return { ok: true };
}

// ── helpers ──────────────────────────────────────────────────────────────────
function initialsOf(name) {
  return (name || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
}

function daysFromToday(dateStr) {
  if (!dateStr) return null;
  const d = new Date(`${dateStr}T00:00:00`);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((d - today) / 86400000);
}

function groupBy(arr, keyFn) {
  const out = {};
  for (const item of arr) {
    const k = keyFn(item);
    (out[k] || (out[k] = [])).push(item);
  }
  return out;
}

