// supabase.js — live data client for both the public site and the Keep.
//
// Public path (anonymous): fetchRules + submitLead, anon/publishable key only.
// Keep path (authenticated): Supabase Auth session + per-user reads/writes for
// entities, assets, policies, relationships and reminder prefs — all guarded by
// RLS (owner = auth.uid()). The service-role key is NEVER used in the browser.

// Vendored, not fetched: no third party on the path of every render. Version, regenerate
// command, sha256 and when to revisit: js/vendor/README.md.
import { createClient } from "./vendor/supabase-js.js";
import { draft } from "./dom.js";
import { asRecords, liveFetch, ownRows } from "./live.js";
import { LIMIT } from "./wait.js";
import { markReplaced } from "./keep/logic/analysis.js";
import { linkCoOwners } from "./keep/logic/co-owner.js";
import { assetMeta } from "./keep/logic/asset-meta.js";
import { holds, leftToChange, sameValue } from "./keep/logic/on-file.js";
import { getCoverageParameters } from "./content.js";
import { listOf, withRecorded } from "./keep/logic/coverage-details.js";
import { policyPresentation, REMINDER_SCHEDULE, termsOf } from "./keep/logic/policies.js";
import { foldTerms, termById } from "./keep/logic/terms.js";
import { parseAuthLink, authProblem, isDemoAddress } from "./keep/logic/auth-link.js";
import { storageName } from "./keep/logic/requests.js";
import { cleanName, savedName, storedPath } from "./keep/logic/docfile.js";
import { clearCards } from "./keep/card-store.js";
import { daysFromToday, daysSince } from "./keep/logic/days.js";
import { quoteSets } from "./keep/logic/quotes.js";
import { fileRefusal, refusal } from "./keep/logic/room.js";
import { OWN, grantProblem, pickOwner } from "./keep/logic/sharing.js";
import { companyFrom, underwriterFrom } from "./desk/logic/directory.js";
import { isBound, placementsFrom } from "./desk/logic/placements.js";

const CONFIG = {
  url: "https://bdsegmjcgfmgzuxwiplj.supabase.co",
  // Publishable key — safe in the browser; RLS is the actual guard.
  anonKey: "sb_publishable_38rZb9UyalhHQ8rFyr-77A_2NXk2bht",
};

// An invite, reset or sign-in email opens the app with its tokens in the hash,
// where the router would read them as an unknown route and show the home page.
// They are taken out here, before main.js reads a route, and out of the history with them.
const emailed = parseAuthLink(location.hash);
if (emailed) history.replaceState(null, "", emailed.kind === "signin" ? "#/keep" : "#/keep/set-password");

// Keep client — carries the signed-in session (persisted) for authenticated
// reads/writes. `detectSessionInUrl` is off because the line above does that job.
export const supabase = createClient(CONFIG.url, CONFIG.anonKey, { auth: { detectSessionInUrl: false }, global: { fetch: liveFetch } });
// The same read again, as the person signed in now, after anything they asked for themselves.
export const readAnswer = (url, accept) => supabase.rest.fetch(url, { headers: { Accept: accept }, priority: "low", signal: AbortSignal.timeout(LIMIT * 1000) });

// Public client — never carries a session, so the anonymous lead-capture path
// always runs as the `anon` role even if a Keep user is signed in elsewhere.
const publicClient = createClient(CONFIG.url, CONFIG.anonKey, {
  auth: { storageKey: "keep-public", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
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
  // The broker's email about it. Best-effort: the lead is saved, and the function is
  // told nothing, so there is nothing here for a caller to get wrong.
  publicClient.functions.invoke("notify-lead", { body: {} })
    .then((r) => { if (r.error) console.warn("notify-lead failed —", r.error.message); }, () => {});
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
// Bumped on every change of login. A view that keeps something private across navigations
// binds it to this, so signing out ends it. Apart from `invalidate()`, which a data write
// also calls and which must not drop a cached answer. Not derivable from the user id: the
// login screen prefills one shared demo account, so two people signing in to the same
// account is the ordinary case.
let loginEpoch = 0;
export function authEpoch() { return loginEpoch; }

// Called when the LOGIN changes — here or in another tab. The router re-dispatches
// so a cross-tab sign-out leaves the Keep, and views drop anything they cached.
const authListeners = new Set();
export function onAuthChange(fn) { authListeners.add(fn); return () => authListeners.delete(fn); }

// The identity of a LOGIN, not of an account: the user plus when they signed in.
// `SIGNED_IN` alone is not a new login: the client emits it for the SAME session each time
// a tab regains focus, and reading that as a change would throw away a paid answer.
// `last_sign_in_at` tells two logins to one account apart and does not move on a refresh.
// Where it is missing the key never compares equal: "cannot tell" costs a discarded
// answer, where the other direction shows one person's records to the next.
function loginKeyOf(session) {
  const id = session?.user?.id;
  if (!id) return null;
  const at = session.user.last_sign_in_at;
  // Neither a password change nor any other `updateUser` moves this key. `setPassword`
  // changes nothing the cache holds; a call that changed the email or the profile would
  // have to call `invalidate()` itself.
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
  if (!key) setupFlag.clear();
  loginKey = key;
  if (key) seenLogin = true;
  loginEpoch += 1;
  forget();
  unheard.clear(); unanswered.clear(); stored.clear(); filesOf.clear(); // the last person's
  for (const fn of authListeners) {
    // One listener throwing must not stop the others, or a view's cleanup is
    // skipped by whatever ran before it.
    try { fn(key); } catch (e) { console.warn("auth listener threw —", e && e.message); }
  }
}

// The ONLY `onAuthStateChange` subscriber: a second one that bumped the epoch on every
// event would undo the comparison below. It is what carries another tab's sign-out or log
// in to this one, since `signIn` and `signOut` run only in the tab that called them. A
// `TOKEN_REFRESHED` for the same person is skipped; for a different one it is compared
// like the rest, because an emailed link with an aged access token signs in through a
// refresh.
supabase.auth.onAuthStateChange((event, session) => {
  if (event === "TOKEN_REFRESHED" && (!loginKey || (session && loginKey.startsWith(`${session.user.id}:`)))) return;
  const next = loginKeyOf(session);
  if (next === loginKey) return;

  // The first login this tab ever has is the baseline, not a change: on load
  // `INITIAL_SESSION` arrives with no session and the `SIGNED_IN` after it has the real one,
  // and announcing that would run every first route twice (S18). A login gained after a loss
  // is announced, so the tab follows it.
  if (loginKey === null && !seenLogin) { loginKey = next; seenLogin = true; return; }

  announceLogin(next);
});

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email: normalizeLogin(email), password });
  if (error) {
    console.warn("signIn failed —", error.message);
    return { ok: false, error: error.name === "AuthRetryableFetchError" ? "We couldn't reach the sign-in service. Check your connection and try again." : error.message };
  }
  // Announced here rather than left to the event, so `authEpoch()` is already
  // correct when this returns. The event then finds the same key and is a no-op.
  announceLogin(loginKeyOf(data.session));
  return { ok: true, session: data.session };
}

export async function signOut() {
  // 'local': this browser only. The default, 'global', ends the person's session on every
  // device, and on the shared demo account everybody else's.
  // The ID cards kept on this device go first: the request below can hang on a weak signal.
  clearCards().catch(() => {});
  // Then the stored session, before the library is asked: with an expired one and a weak signal it
  // tries to renew it for 25 seconds, gives up, and leaves it here for whoever opens the page next.
  const token = takeStoredSession();
  await supabase.auth.signOut({ scope: "local" });
  announceLogin(null);
  // The server forgets it too, when it can be reached; nobody waits for that.
  if (token) supabase.auth.admin.signOut(token, "local").catch(() => {});
}

// Removes the session from this browser → its access token, or null.
function takeStoredSession() {
  const key = supabase.auth.storageKey;
  try {
    const session = JSON.parse(localStorage.getItem(key));
    localStorage.removeItem(key);
    return session?.access_token || null;
  } catch { return null; /* no storage: the library holds it in memory and drops it itself */ }
}

// ── Password setup and reset ────────────────────────────────────────────────
// Whose password setup is unfinished, kept for this tab only: the tokens leave
// the address at once, so without it a reload would sign the person in with no
// password chosen and no way back to the form. For half an hour: a tab left open must
// not let the next person choose one.
const SETUP_KEY = "keep.password-setup", SETUP_MS = 30 * 60_000;
const setupFlag = {
  get() {
    try {
      const [uid, at] = (sessionStorage.getItem(SETUP_KEY) || "").split("|");
      return Date.now() - Number(at) < SETUP_MS ? uid : null;
    } catch { return null; }
  },
  set(uid) { try { sessionStorage.setItem(SETUP_KEY, `${uid}|${Date.now()}`); } catch { /* private mode: only a reload is affected */ } },
  clear() { try { sessionStorage.removeItem(SETUP_KEY); } catch { /* private mode */ } },
};

// Signs in with the emailed link's tokens, once per page load. Resolves to the
// link's kind, "expired" when the server refuses it, or null with no link.
// Anyone can write such a link, so whose it is comes from the server, on a client that
// stores nothing, before it touches the session here. A demo login has no emails and its
// password is published: a link to one is somebody else's idea.
const linkOpened = (async () => {
  if (!emailed || !emailed.tokens) return emailed && emailed.kind;
  const apart = createClient(CONFIG.url, CONFIG.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "keep-link" },
  });
  const link = (await apart.auth.setSession(emailed.tokens)).data.session;
  if (!link || isDemoAddress(link.user.email)) return "expired";
  const here = (await supabase.auth.getSession()).data.session;
  if (here && here.user.id !== link.user.id && !await window.House.confirm({
    title: "Sign in as someone else?", confirm: "Switch", cancel: "Stay signed in",
    body: `You are signed in as ${here.user.email}. This link signs you in as ${link.user.email}.`,
  })) {
    location.replace("#/keep");
    return null;
  }
  const { data, error } = await supabase.auth.setSession(link);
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

// Asked again on saving: the form may have stood open past the half hour, or the sign-in changed.
// `again`: this form sent it before, and no answer came.
export async function setPassword(password, again) {
  if ((await passwordSetup()).state !== "ready") return { ok: false, expired: true };
  const { error } = await supabase.auth.updateUser({ password });
  if (error && !(again && error.code === "same_password")) return { ok: false, error };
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
  if (error && error.code !== "mfa_factor_not_found") return { ok: false, error: authProblem(error) }; // gone is off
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
export function openRecords(owner) { viewChoice.set(owner); forget(); }

// ── Keep data: load once, assemble the nested shape the views expect ─────────
let cache = null;
let cachedAt = 0;
// Moves on every invalidation, a login change included; `ensureData` compares it so that a
// load started before a write or a sign-out is not stored over what came after.
let cacheGen = 0;
// The records on file changed, or may have (a save with no answer): the next `ensureData` reads them again. Until then the ones
// held stay, because another page may be loading and about to draw from them.
let stale = false;
export function invalidate() { stale = true; cacheGen += 1; }
// The records held are someone else's now: a login change, or another person's records opened.
function forget() { cache = null; invalidate(); }

// Optionally pass the already-known signed-in user (the route guard has it) to
// skip a redundant getUser() round-trip.
export async function ensureData(user) {
  // Dates are kept as days from the day they were read, so a tab left open
  // overnight reads them again.
  if (cache && !stale && !cache.linksFailed && new Date(cachedAt).toDateString() === new Date().toDateString()) return cache;
  const gen = cacheGen, login = loginEpoch;
  const tree = await loadTree(user);
  // Not cached if the login changed or something was saved while this was read: the cache
  // would hold another person's records, or old ones. After a save this page still needs
  // them, so they are read again; after a login change they are the next person's to load.
  if (cacheGen !== gen) return loginEpoch === login ? ensureData(user) : tree;
  store(tree);
  return cache;
}
// Where the documents alone could not be read, the ones already here stay, if nothing was
// saved since and they are known for every policy, and the next page asks again.
function store(tree) {
  const policies = (t) => t.entities.flatMap((e) => e.assets.flatMap((a) => a.policies.flatMap(termsOf)));
  const had = new Map(cache && !stale && !cache.failed && cache.documents === "ok" ? policies(cache).map((p) => [p.id, p.documents]) : []);
  const kept = tree.documents === "failed" && !tree.failed && had.size > 0 && policies(tree).every((p) => had.has(p.id));
  if (kept) {
    for (const p of policies(tree)) p.documents = had.get(p.id);
    tree.documents = "ok";
  }
  cache = tree;
  stale = false;
  cachedAt = kept ? 0 : Date.now();
}

// After a save, before the next page: what was saved stays saved when this fails, so the
// failure is for that page to say.
export async function rereadData() {
  try { await ensureData(); } catch (e) { console.warn("records not read again —", e && e.message); }
}

// Load the tree again once it is older than `maxAge`: the desk watches its clients'
// records, and a client's policies change by their broker's hand. A failed reload keeps
// the rows on screen and says so, and a tree that failed to load is never fresh: "Try
// again" must read it again.
export async function refreshData(maxAge = 60_000) {
  if (!cache || (!stale && !cache.failed && Date.now() - cachedAt < maxAge)) return { ok: true };
  const gen = cacheGen, login = loginEpoch;
  let tree;
  try { tree = await loadTree(); } catch { return { ok: false }; }
  if (cacheGen !== gen && loginEpoch === login) return refreshData(maxAge); // as in ensureData
  if (tree.failed || cacheGen !== gen) return { ok: !tree.failed };
  store(tree);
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

const loadTree = (user) => asRecords(() => readTree(user));
async function readTree(knownUser) {
  // From the login held here: asked of the server, a moment without a connection would read
  // the records as nobody's.
  const user = knownUser || (await getSession())?.user;
  if (!user) throw new Error("not signed in");
  const uid = user.id;

  let [profileRes, entRes, assetRes, polRes, relRes, unreadRes, sharedRes, docRes] = await Promise.all([
    supabase.from("profiles").select("full_name, role, brokerage_id, reminder_email, reminder_schedule").eq("id", uid).maybeSingle(),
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
  // Staff read their clients' policies through desk_policies, which leaves out the lender's
  // loan number. On a database without that view: nothing shared, not a failure.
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
    if (!viewed.locked && !draft) supabase.rpc("note_shared_open", { p_owner: viewed.owner }).then(({ error }) => { if (error) console.warn("note_shared_open failed —", error.message); });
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
  // A policy's earlier terms and its next one hang behind the one that counts today.
  const policies = foldTerms(policyRows.map((r) => withRecorded(adaptPolicy(r, docsByPolicy[r.id]), defs[listOf(typeOf.get(r.asset_id))] || [])));
  const polByAsset = groupBy(policies, (p) => p._assetId);
  const allAssets = assetRows.map((a) => adaptAsset(a, polByAsset[a.id] || []));
  const assetsByEntity = groupBy(allAssets, (a) => a._entityId);
  const entities = linkCoOwners(markReplaced(entityRows.map((e) => adaptEntity(e, assetsByEntity[e.id] || [], Boolean(viewed)))));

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
      brokerage: profile.brokerage_id,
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

// ── Row adapters (DB row → the nested shape the views read) ─────────────────────────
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
    // The term before this one (logic/terms.js).
    renews: row.renews || null,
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

// The clients this login may see, by name. The view decides who they are; `shared` is
// false on a database without it.
export async function loadClients() {
  const { data, error } = await allRows(() => supabase.from("desk_clients").select("id, full_name").order("full_name").order("id"));
  if (notShared(error)) return { ok: true, shared: false, clients: [] };
  if (error) { console.warn("loadClients failed —", error.message); return { ok: false, clients: [] }; }
  return { ok: true, shared: true, clients: (data || []).map((c) => ({ id: c.id, name: c.full_name || "Unnamed client", named: Boolean(c.full_name) })) };
}

// Leads from the public questionnaire, newest first, or the one named. The row policy
// decides whose: the demo login reads invented samples. `takes`: is this login's
// brokerage the one that receives them, so an empty list can say why.
export async function loadLeads(id) {
  const cols = "id, created_at, domain, profile, needs, contact_name, contact_email, contact_phone, sample, status, client_id";
  const [rows, own] = await Promise.all([
    allRows(() => {
      const q = supabase.from("leads").select(cols).order("created_at", { ascending: false }).order("id");
      return id ? q.eq("id", id) : q;
    }),
    supabase.from("brokerages").select("demo, takes_leads").maybeSingle(),
  ]);
  if (rows.error?.code === "22P02") return { ok: true, leads: [], takes: false }; // a mistyped address names no lead
  const error = rows.error || own.error;
  if (error) { console.warn("loadLeads failed —", error.message); return { ok: false, leads: [], takes: false }; }
  return {
    ok: true, takes: Boolean(own.data && (own.data.takes_leads || own.data.demo)),
    leads: rows.data.map((r) => ({
      id: r.id, at: Date.parse(r.created_at), domain: r.domain, profile: r.profile, needs: r.needs,
      name: r.contact_name, email: r.contact_email, phone: r.contact_phone, sample: r.sample, status: r.status, clientId: r.client_id,
    })),
  };
}

// ── The same press again ────────────────────────────────────────────────────
// A save whose answer got lost may have gone through, and the person presses again. What is on
// file then settles it: a record that already says what was sent is saved, and one that is gone
// is deleted (design.md section 4, "No answer comes"). A new save that names what it replaces
// goes through one of these.
const readRow = async (table, id, columns = "*") => {
  const { data, error } = await supabase.from(table).select(columns).eq("id", id).maybeSingle();
  return error ? { failed: true } : { row: data };
};
const isGone = async (table, id) => { const now = await readRow(table, id, "id"); return !now.failed && !now.row; };
// What this page sent and has had no answer to, by what it was for. A form can be changed
// between two presses: what the first one stored is then its own, to be saved over.
const unheard = new Map();
async function sending(key, what, send) {
  const before = unheard.get(key) || [];
  unheard.set(key, [...before, what]);
  const res = await send(before);
  const sent = unheard.get(key) || [];
  // Saved: nothing sent before it matters any more. One sent after it, with no answer, still does.
  if (res.ok) unheard.set(key, sent.slice(sent.indexOf(what) + 1));
  else if (!res.unsure) unheard.set(key, sent.filter((x) => x !== what));
  return res;
}
// The connection's own failure has no code: the server may have done it all the same.
const noWord = (error) => Boolean(error) && !error.code;
// Add a row, or several, that nobody can change afterwards. Each goes in under an id kept until
// the server has answered, so the same ones sent again are found there, not added again. `key` is
// what makes them the same: what they say, unless the form knows better.
const unanswered = new Map();
async function addOnce(table, rows, key = JSON.stringify(rows)) {
  const at = `${table} ${key}`, kept = unanswered.get(at), many = Array.isArray(rows);
  const own = kept || { ids: [].concat(rows).map(() => crypto.randomUUID()), press: 0 }, press = own.press += 1, { ids } = own;
  unanswered.set(at, own);
  let { data = null, error } = await (many ? supabase.from(table).insert(rows.map((row, i) => ({ id: ids[i], ...row })))
    : supabase.from(table).insert({ id: ids[0], ...rows }).select("*").single());
  if (kept && error?.code) {
    const there = await supabase.from(table).select("*").in("id", ids);
    if (there.error) error = { message: there.error.message };
    else if (there.data.length === ids.length) ({ data, error } = { data: many ? there.data : there.data[0], error: null });
  }
  if (!noWord(error) && press === own.press && unanswered.get(at) === own) unanswered.delete(at); // sent again since: that one is still open
  return { data, error };
}
// One of those that did arrive is no news to the page that sent it (stillSo).
export async function knowOwnRows() {
  const ids = {};
  for (const [at, own] of unanswered) (ids[at.split(" ")[0]] ||= []).push(...own.ids);
  for (const table of Object.keys(ids)) await ownRows(table, ids[table]);
}

// `from` is the status on the person's screen, as in advanceRequest.
async function moveOn(table, id, patch, from) {
  const { data, error } = await supabase.from(table).update(patch).eq("id", id).eq("status", from).select("id");
  if (error) { console.warn(`${table} move failed —`, error.message); return { ok: false }; }
  if ((data || []).length) return { ok: true };
  const now = await readRow(table, id, "status");
  return now.failed ? { ok: false } : now.row?.status === patch.status ? { ok: true } : { ok: false, stale: true };
}
export const setLeadStatus = (id, status, from) => moveOn("leads", id, { status }, from);
// After the invitation made the account: the lead is that client's, and what they told
// the questionnaire they have is on their record. The database checks both are this broker's.
export async function leadInvited(leadId, clientId) {
  const { data, error } = await supabase.rpc("lead_invited", { p_lead: leadId, p_client: clientId });
  if (error) console.warn("leadInvited failed —", error.message);
  else invalidate();
  return { ok: !error && data === true };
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
// changed or removed it since, and nothing was written. `missing`: a record it names is gone.
// `done`: does this row, as it is on file, already say what was sent? `same`: of the rows on
// file, which would be this new one, where the database takes only one such.
const saveListed = (table, row, entry, { done = holds, same, id } = {}) => sending(`${table}:${entry ? entry.id : ""}`, row, async (before) => {
  const over = (at) => supabase.from(table).update(row).eq("id", at.id).eq("updated_at", at.seen).select("*");
  let { data, error } = await (entry ? over(entry) : supabase.from(table).insert({ ...(id ? { id } : {}), ...row }).select("*"));
  const taken = error?.code === "23505";
  if ((!error && !data.length) || (taken && same)) {
    const now = entry ? await readRow(table, entry.id) : await same();
    if (now.failed) return { ok: false, unsure: true };
    if (now.row && done(now.row, row)) return { ok: true, row: now.row };
    if (now.row && before.some((sent) => done(now.row, sent))) ({ data, error } = await over({ id: now.row.id, seen: now.row.updated_at }));
  }
  if (error) { console.warn(`${table} save failed —`, error.message); return { ok: false, unsure: noWord(error), taken, missing: error.code === "23503", error: refusal(error, table) }; }
  return (data || []).length ? { ok: true, row: data[0] } : { ok: false, stale: true };
});
const likeIt = (text) => String(text || "").trim().toLowerCase();
export const saveCompany = (row, entry) => saveListed("desk_companies", row, entry, {
  same: async () => {
    const { data, error } = await allRows(() => supabase.from("desk_companies").select("*").order("id"));
    return error ? { failed: true } : { row: data.find((c) => likeIt(c.name) === likeIt(row.name)) };
  },
});
// `id`: a new one's own, kept by the form between presses.
export const saveUnderwriter = (row, entry, id) => saveListed("desk_underwriters", row, entry, { id, same: () => readRow("desk_underwriters", id) });

// ── What a broker records about cover (js/desk/views/cover-entry.js, client-list.js) ──
// Both saves name the version they were made from. `stale`: another broker has saved
// since, and nothing was written.
async function saveSeen(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) { console.warn(`${fn} failed —`, error.message); return { ok: false, unsure: noWord(error) }; }
  return data ? { ok: true, stamp: data } : { ok: false, stale: true };
}
// `facts`: { effective, renewal, premium, period }, null for each that did not change.
// Each is sent with the value it replaces, since Edit policy changes them too, and so
// are the kind of policy and the insurer the covers were typed for.
export async function savePolicyRecord(policy, terms, facts) {
  const changed = [
    ["effective_date", policy.effectiveDate, facts.effective], ["renewal_date", policy.renewalDate, facts.renewal],
    ["premium_amount", policy.premiumAmount, facts.premium], ["premium_period", policy.premiumPeriod, facts.period],
  ];
  // An amount means nothing without its period, so either one brings the other along.
  const pay = facts.premium !== null || facts.period !== null;
  // One an earlier press changed, with its answer lost, and that was put back since is sent too.
  const tried = unheard.get(`cover:${policy.id}`) || [];
  const sent = changed.filter(([column, , now]) => now !== null || (pay && column.startsWith("premium")) || tried.some((b) => column in b));
  const row = { line: policy.line, carrier: policy.carrier, terms, ...Object.fromEntries(sent.map(([column, was, now]) => [column, now ?? was])) };
  const save = (on, seen) => saveSeen("save_policy_cover", {
    p_policy: policy.id, p_seen: seen, p_terms: terms,
    p_facts: { line: { was: policy.line ?? null }, carrier: { was: policy.carrier ?? null }, ...Object.fromEntries(sent.map(([column, was, now]) => [column, { was: on(column, was) ?? null, now: now ?? was ?? null }])) },
  });
  const res = await sending(`cover:${policy.id}`, row, async (before) => {
    const first = await save((column, was) => was, policy.termsCheckedAt);
    if (!first.stale) return first;
    const { row: now, failed } = await readRow("desk_policies", policy.id);
    if (failed) return { ok: false, unsure: true };
    // Saved by somebody since this page read it, or it would not have been refused for that.
    if (!now || !now.terms_checked_at || now.terms_checked_at === policy.termsCheckedAt) return first;
    if (holds(now, row)) return { ok: true, stamp: now.terms_checked_at };
    return before.some((b) => holds(now, b)) ? save((column) => now[column], now.terms_checked_at) : first;
  });
  invalidate();
  return res;
}
// One policy PDF, as base64, read by Claude for the Record cover form. Nothing is kept.
// → { ok, model, kind, facts, rows } or { ok: false, reason }
export async function readPolicyPdf({ policyId, keys, pdf }) {
  const { data, error } = await supabase.functions.invoke("policy-read", { body: { policyId, keys, pdf } });
  if (error) console.warn("readPolicyPdf failed —", error.message);
  return !error && data && typeof data.ok === "boolean" ? data : { ok: false, reason: "unavailable" };
}
// An address as typed → the ones the Census Bureau knows it as: { ok, matches: [{ address,
// state, lat, lng }] } or { ok: false, reason }. It is asked by our server, which is all
// the Census Bureau sees: nothing about who is asking.
export async function findAddress(address) {
  const { data, error } = await supabase.functions.invoke("find-address", { body: { address } });
  if (error) console.warn("findAddress failed —", error.message);
  return !error && data && typeof data.ok === "boolean" ? data : { ok: false, reason: "unavailable" };
}
export const saveChecklist = (state, seen, choices) => sending(`checklist:${state}`, { choices }, async (before) => {
  const save = (from) => saveSeen("save_coverage_checklist", { p_state: state, p_seen: from, p_choices: choices });
  const first = await save(seen);
  if (!first.stale) return first;
  const { data: now, error } = await supabase.from("coverage_checklists").select("choices, updated_at").eq("state", state).maybeSingle();
  if (error) return { ok: false, unsure: true };
  if (holds(now, { choices })) return { ok: true, stamp: now.updated_at };
  return before.some((b) => holds(now, b)) ? save(now.updated_at) : first;
});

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

// ── Adding clients' records (js/desk/views/policy-form.js) ──
// → { ok, may, ready }: `ready` is false until the database change is in, and `may` is
// false for the demo broker, whose sign-in is public.
export async function mayAddClients() {
  const { data, error } = await supabase.rpc("may_add_clients");
  if (error && error.code === "PGRST202") return { ok: true, ready: false, may: false };
  if (error) console.warn("mayAddClients failed —", error.message);
  return { ok: !error, ready: true, may: data === true };
}
// A new client, with their login: { name, email, invite }; or, for one who has not signed
// in yet, the invitation again: { clientId } and a corrected `email`.
// → { ok, clientId, invited, unsent } | { ok: false, reason }
export const inviteClient = (body) => sending(`client:${body.email}`, body.name, async (before) => {
  const { data, error } = await supabase.functions.invoke("client-invite", { body });
  if (error) console.warn("inviteClient failed —", error.message);
  invalidate(); // a new client comes with an entity of their own, even when the answer was lost
  const res = !error && data && typeof data.ok === "boolean" ? data : { ok: false, unsure: true, reason: "unavailable" };
  if (res.reason !== "already" || !before.length) return res;
  // Added by an earlier press whose answer got lost, under the name typed then.
  const [{ clients }, login] = await Promise.all([loadClients(), loadClientLogin(res.clientId)]);
  const there = clients.find((c) => c.id === res.clientId);
  if (!there || !before.includes(there.name) || !login || login.failed || login.joined) return res;
  if (there.name !== body.name && !(await renameClient(res.clientId, body.name, [there.name])).ok) return res;
  return { ok: true, clientId: res.clientId, invited: Boolean(login.invitedAt), unsent: login.invitedAt ? "" : body.invite ? "not_sent" : "not_asked" };
});
// → { email, invitedAt, joined }, null when there is none, or { failed: true }
export async function loadClientLogin(id) {
  const { data, error } = await supabase.from("desk_client_logins").select("email, invited_at, joined").eq("id", id).maybeSingle();
  if (error && !notShared(error)) { console.warn("loadClientLogin failed —", error.message); return { failed: true }; }
  return data ? { email: data.email, invitedAt: data.invited_at, joined: data.joined } : null;
}
// `seen`: the names it may be changed from
export async function renameClient(id, name, seen) {
  let data, error;
  for (const from of seen) if (!error && !data) ({ data, error } = await supabase.rpc("rename_client", { p_client: id, p_name: name, p_seen: from }));
  if (error || !data) { if (error) console.warn("renameClient failed —", error.message); return { ok: false, stale: !error }; }
  invalidate();
  return { ok: true };
}
const notSaved = ({ code }) => ({ ok: false, refused: code === "42501", invalid: /^2[23]/.test(code || "") }); // 22, 23: a value it will not take
// An asset, a policy or both, in one step. `id` is the new record's own, so sending the
// same form twice adds it once. → { ok, asset, policy } | { ok: true, again } | { ok: false, refused, invalid }
export async function addClientRecord({ id, clientId, entity = null, asset, policy = null }) {
  const { data, error } = await supabase.rpc("add_client_record", { p_client: clientId, p_id: id, p_entity: entity, p_asset: asset, p_policy: policy });
  invalidate();
  if (error && error.code !== "23505") {
    console.warn("addClientRecord failed —", error.message);
    return notSaved(error);
  }
  return error ? { ok: true, again: true } : { ok: true, ...data };
}
// The last change of a policy's number, or null. The desk sees only its last four
// characters, which two numbers can share, so a new number is saved over this one only.
export async function loadNumberSeen(policyId) {
  const { data, error } = await supabase.from("coverage_log").select("id, staff_id").eq("policy_id", policyId).eq("key", "policy.number").order("id", { ascending: false }).limit(20);
  if (error) console.warn("loadNumberSeen failed —", error.message);
  return { ok: !error, seen: data && data[0] ? data[0].id : null, log: data || [] };
}
// `changes`: { column: { was, now } }, and the number's `seen`. `stale`: one of them has changed since.
// `taken`: a renewal that was called off can't be brought back beside the one that replaced it.
export const changePolicy = (id, changes) => sending(`policy:${id}`, changes, async (before) => {
  const save = async (left) => {
    const { data, error } = await supabase.rpc("change_policy", { p_policy: id, p_changes: left });
    invalidate(); // refused as stale, or without an answer, what is on screen is old too
    if (error) { console.warn("changePolicy failed —", error.message); return { ...notSaved(error), unsure: noWord(error), taken: error.code === "23505" }; }
    return data ? { ok: true } : { ok: false, stale: true };
  };
  const first = before.length ? { stale: true } : await save(changes);
  if (!first.stale) return first;
  // An earlier press may have saved some or all of it: only what is still missing is sent.
  const [{ row, failed }, last, session] = await Promise.all([readRow("desk_policies", id), loadNumberSeen(id), getSession()]);
  if (failed || !last.ok) return { ok: false, unsure: true };
  // Of a number the desk sees only the end, which another broker's can share. It is ours when
  // each change of it in the log since is this person's, and no more of them than were sent.
  const numbers = before.filter((c) => c.number), since = numbers.length ? last.log.filter((l) => l.id > (numbers[0].number.seen ?? 0)) : [];
  const ours = since.length > 0 && since.length <= numbers.length && since.every((l) => l.staff_id === session?.user.id);
  const alike = ours && row ? numbers.filter((c) => row.number === `…${c.number.now.slice(-4)}`) : [];
  const sent = alike.every((c) => c.number.now === alike[0].number.now) && alike[0]; // two of ours can end alike too
  const left = row && leftToChange(sent ? { ...row, number: sent.number.now } : row, changes, before);
  // The number it had before can't be put back: nobody here has all of it.
  if (!left || (left.number && !changes.number)) return { ok: false, stale: true };
  if (!Object.keys(left).length) return { ok: true };
  if (!before.length) return { ok: false, stale: true };
  if (left.number) left.number = { ...left.number, was: row.number, seen: last.seen };
  return save(left);
});

// The next term of a policy, beside the one on file. `id` is the new term's own, so
// sending the same form twice files it once. `terms` is its cover, or null when that is
// still to be recorded. `policy` is the term on file as the page read it.
// → { ok, again } | { ok: false, taken, refused, invalid }
export async function renewPolicy({ policy, id, row, terms = null }) {
  const seen = {
    status: policy.status, line: policy.line, form: policy.form, carrier: policy.carrier, effective_date: policy.effectiveDate, renewal_date: policy.renewalDate,
    premium_amount: policy.premiumAmount, premium_period: policy.premiumPeriod,
    named_insured: policy.namedInsured, auto_renew: policy.autoRenew, terms_checked_at: policy.termsCheckedAt,
  };
  const { data, error } = await supabase.rpc("renew_policy", { p_policy: policy.id, p_id: id, p_new: row, p_terms: terms, p_seen: seen });
  invalidate(); // as in changePolicy
  if (error && error.code !== "23505") { console.warn("renewPolicy failed —", error.message); return notSaved(error); }
  // The same id again is this form, filed by an earlier try; a second renewal of the term is not.
  if (error) return /another term already stands/.test(error.message) ? { ok: false, taken: true } : { ok: true, again: true };
  return data ? { ok: true } : { ok: false, taken: true };
}

// Take an underwriter off the list, and their company with the last of its people.
export async function removeUnderwriter({ underwriter, company, last }) {
  const { data, error } = await supabase.from("desk_underwriters").delete().eq("id", underwriter.id).eq("updated_at", underwriter.seen).select("id");
  if (error) console.warn("removeUnderwriter failed —", error.message);
  if (error || (!data.length && !(await isGone("desk_underwriters", underwriter.id)))) return { ok: false };
  // Refused by the database when somebody has been added there since.
  if (last) await supabase.from("desk_companies").delete().eq("id", company.id);
  return { ok: true };
}

// ── Placements (js/desk/views/placements.js): who an asset was sent to, and each answer ──
// `shared: false` means the database cannot keep them yet, so the desk leaves them out.
export async function loadPlacements() {
  const none = { ok: true, shared: false, placements: [] };
  if (getUser()?.role !== "broker") return none;
  const [p, l, c] = await Promise.all([
    allRows(() => supabase.from("placements").select("*").order("created_at", { ascending: false }).order("id")),
    allRows(() => supabase.from("placement_lines").select("*").order("created_at").order("id")),
    allRows(() => supabase.from("quote_choices").select("*").order("id")),
  ]);
  // Until its migration is applied no client can choose, so there is nothing to show.
  const canShow = !notShared(c.error);
  const error = p.error || l.error || (canShow ? c.error : null);
  if (notShared(error)) return none;
  if (error) { console.warn("loadPlacements failed —", error.message); return { ok: false, shared: true, placements: [] }; }
  return { ok: true, shared: true, canShow, placements: placementsFrom(p.data, l.data, c.data || []) };
}
// → { ok, row } ; `taken` is the same cover already open on this asset, or the same
// underwriter already on this placement ; `stale` a change made since by someone else.
export const startPlacement = ({ assetId, requestId, cover }) => saveListed("placements", { asset_id: assetId, request_id: requestId || null, cover }, null, {
  same: async () => {
    const { data, error } = await supabase.from("placements").select("*").eq("asset_id", assetId).is("closed_at", null);
    return error ? { failed: true } : { row: data.find((p) => likeIt(p.cover) === likeIt(cover)) };
  },
  done: (now, sent) => now.request_id === sent.request_id && likeIt(now.cover) === likeIt(sent.cover),
});
export const closePlacement = (placement, closed) => saveListed("placements", { closed_at: closed ? new Date().toISOString() : null }, placement, {
  done: (now, sent) => Boolean(now.closed_at) === Boolean(sent.closed_at),
});
// `closed`, `gone`: another broker closed or removed the placement while this page was open.
export async function addPlacementLine(placementId, underwriterId) {
  const { data, error } = await supabase.from("placements").select("closed_at").eq("id", placementId).maybeSingle();
  if (error) return { ok: false };
  if (!data) return { ok: false, gone: true };
  if (data.closed_at) return { ok: false, closed: true };
  return saveListed("placement_lines", { placement_id: placementId, underwriter_id: underwriterId });
}
export const savePlacementLine = (row, line) => saveListed("placement_lines", row, line);
// Its policy has been filed. `ok` is false when the line is neither Bound nor Policy issued.
export async function markIssued(lineId) {
  const { data, error } = await supabase.from("placement_lines").update({ stage: "issued" }).eq("id", lineId).eq("stage", "bound").select("id");
  if (error) console.warn("markIssued failed —", error.message);
  if (error || data.length) return { ok: !error };
  const now = await supabase.from("placement_lines").select("stage").eq("id", lineId).maybeSingle();
  return { ok: now.data?.stage === "issued" };
}
// Once one is bound, the `lines` still waiting are not taken. Only as they were read: one
// that was added or changed since is left alone, and `ok` is false.
export async function endWaitingLines(lines) {
  const { data, error } = await supabase.from("placement_lines").update({ stage: "not_taken" })
    .in("id", lines.map((l) => l.id)).in("updated_at", lines.map((l) => l.seen)).select("id");
  if (error) console.warn("endWaitingLines failed —", error.message);
  return { ok: !error && (data.length === lines.length || await inStage(lines, "not_taken") === lines.length) };
}
// How many of these are at a stage now: some may have been moved there by an earlier press.
async function inStage(lines, stage) {
  const { data, error } = await supabase.from("placement_lines").select("id").in("id", lines.map((l) => l.id)).eq("stage", stage);
  return error ? 0 : data.length;
}
// The client reads a quote from here on. One changed by someone else meanwhile is left
// alone, as is a placement another broker has closed or bound, where no client can choose.
export async function showQuotes(placementId, lines) {
  const [at, now] = await Promise.all([
    supabase.from("placements").select("closed_at").eq("id", placementId).maybeSingle(),
    supabase.from("placement_lines").select("placement_id,stage").eq("placement_id", placementId),
  ]);
  if (at.error || now.error) return { ok: false };
  if (!at.data || at.data.closed_at || now.data.some(isBound)) return { ok: true, shown: 0 };
  const { data, error } = await supabase.from("placement_lines").update({ stage: "offered" })
    .in("id", lines.map((l) => l.id)).in("updated_at", lines.map((l) => l.seen)).select("id");
  if (error) console.warn("showQuotes failed —", error.message);
  return { ok: !error, shown: error || data.length === lines.length ? (data || []).length : await inStage(lines, "offered") };
}
// Only what was never sent can go; the database refuses the rest.
export async function removePlaced(table, id) {
  const { data, error } = await supabase.from(table).delete().eq("id", id).select("id");
  if (error) console.warn("removePlaced failed —", error.message);
  return { ok: !error && (data.length > 0 || await isGone(table, id)) };
}

// ── Quotes the broker shows the client (js/keep/views/quotes-view.js) ────────
// Not shared with a viewer. A database without the view has none to show.
export async function loadQuotes() {
  if (viewing() || getUser()?.role !== "client") return { ok: true, sets: [] };
  const { data, error } = await allRows(() => supabase.from("client_quotes").select("*").order("placement_id").order("id"));
  if (error && !notShared(error)) { console.warn("loadQuotes failed —", error.message); return { ok: false, sets: [] }; }
  return { ok: true, sets: quoteSets(data || []) };
}
// `stale`: it is not as the client saw it, and nothing was chosen.
export const chooseQuote = (quote) => saveSeen("choose_quote", { p_line: quote.id, p_seen: quote.seen });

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

// Any term of a policy, an earlier or a next one too.
export function findPolicy(policyId) {
  if (!cache) return null;
  for (const entity of cache.entities) {
    for (const asset of entity.assets) {
      const policy = termById(asset.policies || [], policyId);
      if (policy) return { entity, asset, policy };
    }
  }
  return null;
}

// Relationship-map data: every entity on file, plus the edges between them. One with no
// relationship yet is on the map too, with no lines, so nothing is missing from it.
export function getMapData() {
  if (!cache) return { nodes: [], edges: [] };
  const nodes = cache.entities.map((e) => {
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
  });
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

let prefsAsked = 0, prefsKept = 0; // an earlier save may be answered after a later one
// Only what was pressed is sent. The days are one list, so they are taken only over the list
// they were changed from, or one of `lost`, sent from here with no answer; on or off means the
// same whatever it was.
export async function savePrefs(prefs, epoch, was, lost = []) {
  const turn = ++prefsAsked;
  const user = await userSince(epoch);
  if (!user) return { ok: false };
  const save = (patch) => supabase.from("profiles").update(patch).eq("id", user.id);
  let data, error;
  if (prefs.email !== was.email) ({ data, error } = await save({ reminder_email: prefs.email }).select("id"));
  else for (const from of [was.schedule, ...lost]) if (!error && !data?.length) ({ data, error } = await save({ reminder_schedule: prefs.schedule }).eq("reminder_schedule", `{${from}}`).select("id"));
  if (error) console.warn("savePrefs failed —", error.message);
  if (error || (data || []).length !== 1) return { ok: false };
  if (cache && authEpoch() === epoch && turn > prefsKept) { cache.prefs = prefs; prefsKept = turn; }
  return { ok: true };
}

// The brokerage's own name, for what a broker sends outside. "" when it can't be read: a
// paper without the name is better than one with somebody else's.
export async function loadBrokerageName() {
  const { data, error } = await supabase.from("brokerages").select("name").maybeSingle();
  if (error) console.warn("loadBrokerageName failed —", error.message);
  return (data && data.name) || "";
}

// ── The Help desk's model tier (brokerages.help_model) ──────────────────────
//
// Each brokerage has its own. The boundary is in the database: a person reads their own
// brokerage's row, and only its brokers may change this one column of it. The role check
// in the view is for what to RENDER.
//
// Not part of `cache`, which lives as long as the login: a tier a broker just changed must
// not be read back from an earlier snapshot.

export async function getHelpModel() {
  const { data, error } = await supabase.from("brokerages").select("help_model").maybeSingle();
  // Three outcomes: `ok: false` could not be read, which must never be shown as the default
  // tier; a null `model` with `ok: true` is a login with no brokerage.
  if (error) { console.warn("getHelpModel failed —", error.message); return { ok: false, model: null }; }
  return { ok: true, model: data ? data.help_model : null };
}

// `over`: the tiers it may replace, the one on screen and any sent before with no answer, so a
// write that arrives late can't undo a newer choice. `stored`: somebody else's, which stays.
export async function setHelpModel(model, over) {
  // The row policy is what limits it to their own.
  const { data, error } = await supabase.from("brokerages")
    .update({ help_model: model })
    .in("help_model", [...new Set([...over, model])])
    .select("help_model")
    .maybeSingle();
  if (error) { console.warn("setHelpModel failed —", error.message); return { ok: false, unsure: noWord(error) }; }
  // No row back is a refusal: an UPDATE the row policy matches nothing for answers 204.
  if (!data) {
    const now = await getHelpModel();
    return { ok: false, error: "No settings row was updated.", stored: now.model && !over.includes(now.model) ? now.model : null };
  }
  return { ok: true, model: data.help_model };
}

// ── Writes (clients have CRUD on their own entities/assets) ──────────────────
// A failed write answers `{ ok: false }` and logs why; the screen says it in its own
// words. `error` is only ever a sentence written for the person reading it.
const NOT_CONFIRMED = "We couldn't confirm that you are signed in. Check your connection and try again.";

// `epoch`, when given: refuse any other login than the one the form was drawn for.
// `id`: the caller's own, kept between tries, so one whose answer was lost is not added twice:
// `again` says an earlier try stored it, under the name typed then, or with `over` as typed now.
export async function addEntity({ id, kind, name, typeLabel, industry, epoch, over = false }) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: NOT_CONFIRMED };
  if (epoch !== undefined && loginChanged(user, epoch)) return { ok: false, error: LOGIN_CHANGED };
  // Don't store a free-text identity ("You · personal", "Company") — all labels
  // derive from `kind` + `subtype` via entity-display. `subtype` is the one
  // specific-type column; `label` is left null (display-only, always derived).
  const row = { kind, name, label: null, subtype: typeLabel || null, ...(industry ? { industry } : {}) };
  const { data, again, changed: theirs, error } = await addOwn("entities", id, row, { owner: user.id }, over);
  invalidate();
  if (error) { console.warn("addEntity failed —", error.message); return { ok: false, error: theirs ? ADDED_CHANGED : refusal(error, "entities") }; }
  return { ok: true, id: data.id, owner: user.id, ...(again ? { again } : {}) };
}

// Add a record under the form's own id, or without one. What an earlier press stored under that
// id takes what is typed now, unless somebody has changed it since: then `changed`.
const ADDED_CHANGED = "An earlier try added this, and it has changed since, so nothing more was saved. Open it from your list to see what it says now.";
const stored = new Map(); // id → what each press sent for it
async function addOwn(table, id, row, extra = {}, over = true) {
  const sent = stored.get(id) || [];
  if (id) stored.set(id, [...sent, row]);
  const res = await supabase.from(table).insert({ ...(id ? { id } : {}), ...extra, ...row }).select().single();
  if (!id || res.error?.code !== "23505") return res;
  if (!over) return { data: { id }, again: true };
  const { row: now } = await readRow(table, id);
  if (!now) return { error: { message: "what an earlier press stored could not be read" } };
  if (holds(now, row)) return { data: now, again: true };
  const changed = { changed: true, error: { message: "changed since an earlier press added it" } };
  if (!sent.some((s) => holds(now, s))) return changed;
  const patch = Object.fromEntries(Object.entries(row).filter(([k, v]) => !sameValue(now[k], v)));
  const was = Object.fromEntries(Object.keys(patch).map((k) => [k, now[k] && typeof now[k] === "object" ? JSON.stringify(now[k]) : now[k]]));
  const { data, error } = await whileStill(supabase.from(table).update(patch).eq("id", id), patch, was).select("*");
  return error ? { error } : data.length ? { data: data[0], again: true } : changed;
}

// Create a directed ownership/relationship edge: `fromEntity` (owner) holds
// `toEntity`, with a role and optional stake ("60%"). `owner` is whoever owns the
// entity, never whoever is signed in by now: RLS keys owner=auth.uid(), so when another
// tab changed the login the row is refused, not filed under the new one.
// `id`: as in addEntity. One an earlier try stored takes what is asked now.
export async function addRelationship({ id, owner, fromEntity, toEntity, role, stake }) {
  const row = { owner, from_entity: fromEntity, to_entity: toEntity, role: role || "Owner", stake: stake || null };
  const { changed: theirs, error } = await addOwn("entity_relationships", id, row);
  if (error) { console.warn("addRelationship failed —", error.message); return { ok: false, error: theirs ? OWNER_CHANGED : refusal(error, "entity_relationships") }; }
  invalidate();
  return { ok: true };
}

// The stored owners of one entity: [{ id, from, role, stake }].
export function getOwners(entityId) {
  return cache ? cache.relationships.filter((r) => r.to === entityId) : [];
}
export function ownersKnown() { return Boolean(cache && !cache.linksFailed); }
// Are the ownership links as stored on hand, reading them again when the last read failed
// or something was saved since?
export async function loadOwners() {
  if (stale || !ownersKnown()) await rereadData();
  return !stale && ownersKnown() && !cache.failed;
}
export function getRelationships() { return cache ? cache.relationships : []; }

// Apply `ownershipChanges` (logic/ownership.js). Removals go last, so a failure
// part-way leaves an owner too many to see and correct, never one missing.
const OWNER_CHANGED = "These owners have changed since you opened this, so yours were not all saved.";
export async function saveOwners(entityId, { add, update: changes, remove }) {
  const entity = getEntity(entityId);
  if (!entity) return { ok: false };
  const table = () => supabase.from("entity_relationships");
  const steps = [
    ...changes.map((u) => () => whileStill(table().update({ from_entity: u.from, role: u.role, stake: u.stake }).eq("id", u.id),
      u.was, u.was).select("id").then(async (res) => {
      if (res.error || res.data.length) return res;
      const now = await readRow("entity_relationships", u.id);
      return now.failed ? { ok: false } : holds(now.row, { from_entity: u.from, role: u.role, stake: u.stake }) ? { ok: true } : { ok: false, error: OWNER_CHANGED };
    })),
    ...add.map((a) => () => addRelationship({ id: a.id, owner: entity.owner, fromEntity: a.from, toEntity: entityId, role: a.role, stake: a.stake })),
    ...remove.map((id) => () => table().delete().eq("id", id).select("id").then(async (res) => (!res.error && !res.data.length && await isGone("entity_relationships", id) ? { ok: true } : res))),
  ];
  let ok = true, error;
  for (const step of steps) {
    const res = await step();
    if (res.ok === false || res.error || (res.data && !res.data.length)) {
      ok = false;
      error = typeof res.error === "string" ? res.error : undefined; // addRelationship's own words
      break;
    }
  }
  invalidate();
  return { ok, error };
}

// `id`: as in addRelationship.
export async function addAsset({ id, entityId, type, name, meta, value, facts = [], attrs = {} }) {
  const row = { entity_id: entityId, type, name, meta: meta || "", value: value != null ? value : null, facts, attrs };
  const { data, changed: theirs, error } = await addOwn("assets", id, row, { held: [] });
  if (error) { console.warn("addAsset failed —", error.message); return { ok: false, error: theirs ? ADDED_CHANGED : refusal(error, "assets") }; }
  invalidate();
  return { ok: true, id: data.id };
}

export const CHANGED_SINCE = "This has changed since you opened it, so nothing was saved. Close this and open it again to see what it says now.";

// Edits and deletions of the client's own records. RLS answers a row that isn't
// theirs, or is gone, with zero rows and no error, so each one asks for the row
// back and treats none as a failure.
async function changed(query, label) {
  const { data, error } = await query.select("id");
  if (error || !data || !data.length) {
    console.warn(`${label} failed —`, error ? error.message : "no row matched");
    // 23503: the database's own refusal to delete what still has a policy.
    return { ok: false, hasPolicies: error?.code === "23503", none: !error };
  }
  invalidate();
  return { ok: true };
}

// Two people may have the same record open. What is sent is only what this one changed, and it
// is taken only while each value is still the one they were shown. `was`: those values, by
// column; left out for a record nobody else can have open.
const without = (patch, was) => (was ? Object.fromEntries(Object.entries(patch).filter(([k, v]) => (v ?? "") !== (was[k] ?? ""))) : patch);
function whileStill(query, patch, was = {}) {
  for (const k of Object.keys(patch).filter((c) => c in was)) {
    const v = was[k] ?? "";
    // Nothing on file is null, or an empty text in an older row. A number has no empty text.
    query = v !== "" ? query.eq(k, v) : k === "value" ? query.is(k, null) : query.or(`${k}.is.null,${k}.eq.`);
  }
  return query;
}
// A form keeps one `was`, so its own earlier save, whose answer never came, is known for what it is.
const earlier = new WeakMap();
// → `mine`: what to send, and `over`: each set of values it may be saved over
function ownSave(patch, was) {
  const sent = earlier.get(was) || [];
  const mine = { ...without(patch, was), ...Object.fromEntries(sent.flatMap(Object.keys).map((k) => [k, patch[k]])) };
  if (was) earlier.set(was, [...sent, mine]);
  return { mine, over: [was, ...sent.map((own) => ({ ...was, ...own }))] };
}
// → { ok } or { ok: false, stale }, `stale` when the row is not as they were shown it
async function update(table, id, patch, was) {
  const { mine, over } = ownSave(patch, was);
  if (!Object.keys(mine).length) return { ok: true };
  let res;
  for (const from of over) {
    res = await changed(whileStill(supabase.from(table).update(mine).eq("id", id), mine, from), `update ${table}`);
    if (!res.none) return res;
  }
  return was ? { ok: false, stale: true } : res;
}
export const updateAsset = (id, patch, was) => update("assets", id, patch, was);
export const updateEntity = (id, patch, was) => update("entities", id, patch, was);

// A policy is the broker's record and would be deleted with its asset, so the
// live table is asked first: the page may have been open since before one was added.
// supabase/migrations/20261226222317_keep_assets_with_policies.sql closes the moment
// between that answer and the delete.
async function hasPolicies(query) {
  const { data, error } = await query.limit(1);
  return error ? { ok: false } : { ok: true, any: data.length > 0 };
}

// One that is gone was deleted by an earlier press, whose answer got lost. Its `files` are then
// those that press read: with the record gone they can't be listed any more.
const filesOf = new Map();
async function erase(table, id, files) {
  const all = [...new Set([...(filesOf.get(id) || []), ...files])];
  filesOf.set(id, all);
  const res = await changed(supabase.from(table).delete().eq("id", id), `delete from ${table}`);
  if (!res.ok && !(res.none && await isGone(table, id))) return res;
  invalidate();
  filesOf.delete(id);
  return dropAfter(all, { ok: true });
}

export async function deleteAsset(id) {
  const p = await hasPolicies(supabase.from("policies").select("id").eq("asset_id", id));
  if (!p.ok || p.any) return { ok: false, hasPolicies: Boolean(p.any) };
  const files = await inventoryFilesOf("inventory_items!inner(asset_id)", "inventory_items.asset_id", id);
  if (!files) return { ok: false };
  return erase("assets", id, files);
}

export async function deleteEntity(id) {
  // Asked by entity, not by a list of its assets, which the API would cut at one page.
  const p = await hasPolicies(supabase.from("policies").select("id, assets!inner(entity_id)").eq("assets.entity_id", id));
  if (!p.ok || p.any) return { ok: false, hasPolicies: Boolean(p.any) };
  const files = await inventoryFilesOf("inventory_items!inner(assets!inner(entity_id))", "inventory_items.assets.entity_id", id);
  if (!files) return { ok: false };
  return erase("entities", id, files);
}

// Replace an asset's `attrs`. `change` builds the new value from the row as it is
// now, not from the copy this page loaded, which can be hours old: the whole
// column is written, so building on an old copy would undo what was saved since.
// The update also names the value it was built from: when another tab saved in
// between it matches no row, and the change is built again on the newer one.
// Still no match after three tries is a failure, not a save. `patch` holds other columns
// to save with it.
// `change` answers null when what it replaces is no longer there. `patch`, `was`: as in `update`.
export async function saveAssetAttrs(assetId, change, patch = {}, was = undefined) {
  const { mine, over } = ownSave(patch, was);
  for (let tries = 0; tries < 3; tries += 1) {
    const read = await supabase.from("assets").select("attrs").eq("id", assetId).maybeSingle();
    if (read.error || !read.data) {
      if (read.error) console.warn("saveAssetAttrs read failed —", read.error.message);
      return { ok: false };
    }
    const attrs = change(read.data.attrs);
    if (!attrs) return { ok: false, stale: true };
    for (const from of over) {
      const { data, error } = await whileStill(supabase.from("assets").update({ ...mine, attrs })
        .eq("id", assetId).eq("attrs", JSON.stringify(read.data.attrs)), mine, from).select("id");
      if (error) { console.warn("saveAssetAttrs failed —", error.message); return { ok: false }; }
      if ((data || []).length) { invalidate(); return { ok: true, attrs }; }
    }
  }
  return { ok: false, stale: Boolean(was) };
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
    createdInDays: daysSince(row.created_at),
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
// Who is signed in, or null when that is no longer the login of `epoch`.
async function userSince(epoch) {
  const { data: { user } } = await supabase.auth.getUser();
  return loginChanged(user, epoch) ? null : user;
}
export async function addEnhancementRequest({ subject, message, policyId, assetId, entityId, context, kind = "change", epoch }) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: NOT_CONFIRMED };
  if (loginChanged(user, epoch)) return { ok: false, error: LOGIN_CHANGED };
  // It would be filed under the viewer, about the client's policy.
  if (viewing()) return { ok: false, error: "These records are read only." };
  const { data, error } = await addOnce("enhancement_requests", {
    owner: user.id, subject, message,
    policy_id: policyId || null, asset_id: assetId || null, entity_id: entityId || null,
    context: context || null, kind,
  });
  if (error) { console.warn("addEnhancementRequest failed —", error.message); return { ok: false, error: refusal(error, "enhancement_requests") }; }
  return { ok: true, id: data.id };
}

// ── The conversation on a request ───────────────────────────────────────────
// `loadRequests` and this read what RLS lets the caller see: their own
// requests, or every request for a broker or an underwriter.
const FILE_BUCKET = "request-files";
const adaptMessage = (row) => ({
  id: row.id, requestId: row.request_id, mine: row.author != null && row.author === getUser()?.id,
  role: row.author_role, body: row.body, fileName: row.file_path && savedName(row.file_name), filePath: row.file_path, at: row.created_at,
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
// `press`: what the form calls this message, the same until it is changed; the same words written
// anew are another message.
export async function sendMessage(requestId, { body, file, epoch, press }) {
  if (!await userSince(epoch)) return { ok: false, error: LOGIN_CHANGED };
  const row = { request_id: requestId, body: (body || "").trim() };
  if (file) {
    row.file_name = cleanName(file.name).slice(-200);
    row.file_path = uploadedTo.get(file);
    if (!row.file_path?.startsWith(`${requestId}/`)) {
      row.file_path = `${requestId}/${crypto.randomUUID()}/${storageName(file.name)}`;
      const { error } = await supabase.storage.from(FILE_BUCKET).upload(row.file_path, file, { contentType: file.type });
      if (error) { console.warn("upload failed —", error.message); return { ok: false, error: fileRefusal(error) || "That file could not be sent. Please try again." }; }
      uploadedTo.set(file, row.file_path);
    }
    if (!await userSince(epoch)) return { ok: false, error: LOGIN_CHANGED };
  }
  const { data, error } = await addOnce("request_messages", row, press);
  if (error) { console.warn("sendMessage failed —", error.message); return { ok: false, error: refusal(error, "request_messages") || "Your message could not be sent. Please try again." }; }
  if (file) uploadedTo.delete(file);
  if (isStaff()) notifyEnhancement(requestId, "message"); // the client's email; nobody waits for it
  return { ok: true, message: adaptMessage(data) };
}

// A link to one file that works for a minute, and downloads it under its own name.
export async function fileLink(path, name, bucket = FILE_BUCKET) {
  // The library puts the path in the address as it is, and a message's path came from its sender.
  if (!storedPath(path)) return null;
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60);
  if (error) { console.warn("fileLink failed —", error.message); return null; }
  // Not the client library's `download` option: it encodes the name twice, so a comma saves as "%2C".
  return `${data.signedUrl}&download=${encodeURIComponent(name)}`;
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
// back what was started. Sent again while an earlier press has had no answer, it goes on
// with the row that one made. `epoch` as in sendMessage.
const started = new WeakMap(); // by file: the row's own id, for what, and how often pressed
export async function addDocument({ policyId, kind, name, type, file, epoch }) {
  const offline = "That was not saved. Check your connection and try again.";
  const { user } = (await supabase.auth.getUser()).data;
  if (!user && authEpoch() === epoch) return { ok: false, error: offline }; // no answer, the same login
  if (loginChanged(user, epoch)) return { ok: false, error: LOGIN_CHANGED };
  const what = { policy_id: policyId, kind, name, file_type: type };
  if (!holds(started.get(file)?.what || null, what)) started.set(file, { id: crypto.randomUUID(), what, press: 0 });
  const own = started.get(file), press = own.press += 1;
  let { data: row, error } = await supabase.from("policy_documents").insert({ id: own.id, ...what }).select().single();
  if (error?.code && press > 1) {
    const there = await readRow("policy_documents", own.id);
    if (there.failed) return { ok: false, error: offline };
    if (there.row) ({ row, error } = there);
  }
  if (error) {
    console.warn("addDocument failed —", error.message);
    return { ok: false, error: error.code === "54000" ? "This policy is full: it holds 20 documents at a time, and 300 over its life." : offline };
  }
  if (row.removed_at) { started.delete(file); invalidate(); return { ok: false, error: "An earlier try added this file, and it has been removed since. Press the button again to add it anew." }; }
  if (row.filed_at) { invalidate(); return { ok: true }; }
  const doc = adaptDocument(row);
  const up = await supabase.storage.from(DOC_BUCKET).upload(doc.path, new Blob([file], { type })); // the client sends a file's own type, which can be blank
  const arrived = !up.error || (press > 1 && String(up.error.statusCode) === "409");
  const filed = arrived ? await supabase.from("policy_documents").update({ filed_at: new Date().toISOString() }).eq("id", doc.id).select("id").single() : up;
  if (!filed.error) { invalidate(); return { ok: true }; }
  console.warn("addDocument upload failed —", filed.error.message);
  const unsure = { ok: false, unsure: true, error: "The connection dropped, so this file may have been saved. Close this and check the list before you try again." };
  if (press !== own.press) return unsure; // pressed again since: the row is that press's to finish
  const back = await takeBack(doc);
  invalidate();
  if (!back.ok) return unsure;
  started.delete(file);
  return { ok: false, error: "That file could not be sent. Please try again." };
}

// The client loses it with the first step. The file goes with the second; one left behind
// is unreadable to them and is deleted by the next clearRemoved(). `stale`: it was
// already removed.
export async function removeDocument(doc) {
  const res = await takeBack(doc);
  invalidate(); // even with no answer it may have gone through
  return res;
}
async function takeBack(doc) {
  const { data, error } = await supabase.from("policy_documents").update({ removed_at: new Date().toISOString() }).eq("id", doc.id).select("id");
  if (error) { console.warn("removeDocument failed —", error.message); return { ok: false }; }
  if (!(data || []).length) return { ok: false, stale: true };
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

// ── Home inventory ──────────────────────────────────────────────────────────
// What a client keeps in a home. Only that client can read or write it
// (the home_inventory migration): not their broker, nor anyone they share records with.
const INVENTORY_BUCKET = "inventory-files";
const NOT_SAVED = "That wasn't saved. Check your connection and try again.";
const inventoryProblem = (error, full) => (error.code === "54000" ? full : NOT_SAVED);
const adaptFile = (f) => ({ id: f.id, kind: f.kind, type: f.file_type, path: f.file_path });
const adaptItem = (row, files) => ({
  id: row.id, room: row.room, name: row.name, kind: row.kind, quantity: row.quantity,
  valueEach: row.value_each != null ? Number(row.value_each) : null, year: row.bought_year, notes: row.notes || "",
  apart: row.insured_apart, updatedAt: row.updated_at,
  files: files.map(adaptFile),
});

// { items } of one home, oldest first; { off } where the tables are not there yet;
// { failed } when they could not be read, which is not an empty list.
export async function loadInventory(assetId) {
  const [items, files] = await Promise.all([
    allRows(() => supabase.from("inventory_items").select("*").eq("asset_id", assetId).order("created_at").order("id")),
    allRows(() => supabase.from("inventory_files").select("*").order("created_at").order("id")),
  ]);
  const error = items.error || files.error;
  if (error) { console.warn("loadInventory failed —", error.message); return notShared(error) ? { off: true } : { failed: true }; }
  const of = groupBy(files.data, (f) => f.item_id);
  return { items: items.data.map((r) => adaptItem(r, of[r.id] || [])) };
}

// Why nothing may be written for the login the form was drawn under, or "".
async function writeRefused(epoch) {
  const { data, error } = await supabase.auth.getUser();
  if (error && error.name === "AuthRetryableFetchError") return NOT_SAVED; // no answer is not another person
  return loginChanged(data.user, epoch) ? LOGIN_CHANGED : "";
}

// Changes the thing named by `id`, or adds one under `newId`, which the form keeps between
// presses: one that an earlier press added is then changed, as in addOwn, not added twice. `epoch` is the login
// the form was drawn under. `unsure` in the answer: it may have been saved with only the answer
// lost. Pass every row sent that way back in `lost`. `seen`: when the row was last saved, as this
// form read it. A later save by someone else is not written over.
export async function saveInventoryItem({ id, newId, assetId, row, epoch, lost = [], seen = null }) {
  if (viewing()) return { ok: false, error: "These records are read only." };
  const refused = await writeRefused(epoch);
  if (refused) return { ok: false, error: refused };
  const table = supabase.from("inventory_items");
  const sent = stored.get(newId) || [];
  if (!id) stored.set(newId, [...sent, row]);
  const over = id && table.update(row).eq("id", id);
  const { data, error } = await (id ? (seen ? over.eq("updated_at", seen) : over) : table.insert({ id: newId, asset_id: assetId, ...row })).select("id, updated_at");
  if (error?.code && !id) {
    const { row: now, failed } = await readRow("inventory_items", newId);
    if (failed) return { ok: false, error: NOT_SAVED, unsure: true };
    if (now && holds(now, row)) return { ok: true, id: newId, seen: now.updated_at };
    if (now) return sent.some((s) => holds(now, s)) ? saveInventoryItem({ id: newId, assetId, row, epoch, seen: now.updated_at }) : { ok: false, error: ADDED_CHANGED };
  }
  if (error) { console.warn("saveInventoryItem failed —", error.message); return { ok: false, error: inventoryProblem(error, "This list is full. Remove something first."), unsure: !error.code }; }
  if (!data.length && seen) {
    const { data: now } = await supabase.from("inventory_items").select("*").eq("id", id).maybeSingle();
    // This form's own save, whose answer never came.
    if (now && lost.some((sent) => Object.keys(sent).every((k) => now[k] === sent[k]))) return saveInventoryItem({ id, assetId, row, epoch, seen: now.updated_at });
    if (now) return { ok: false, error: CHANGED_SINCE };
  }
  if (!data.length) return { ok: false, error: "This is no longer on your list. Close this and add it again." };
  return { ok: true, id: data[0].id, seen: data[0].updated_at };
}

// → { ok, file } as in the list, or { ok: false, error }. The row first: the database picks
// where the file goes. One that did not go up takes its row with it, and the file too, since
// it may have arrived with only the answer lost. When even that fails, `left` is the row still
// there: pass it back to fill it, rather than add a second.
export async function addInventoryFile({ itemId, kind, file, epoch, left = null }) {
  const refused = await writeRefused(epoch);
  if (refused) return { ok: false, error: refused, left };
  const { data, error } = left ? { data: left } : await supabase.from("inventory_files").insert({ item_id: itemId, kind, file_type: file.type }).select().single();
  if (error) { console.warn("addInventoryFile failed —", error.message); return { ok: false, error: inventoryProblem(error, "There is no room for more photos and receipts here. Remove some first.") }; }
  const up = await supabase.storage.from(INVENTORY_BUCKET).upload(data.file_path, file, { contentType: file.type });
  // Already there means an earlier try arrived.
  if (!up.error || (left && String(up.error.statusCode) === "409")) return { ok: true, file: adaptFile(data) };
  console.warn("inventory upload failed —", up.error.message);
  return { ok: false, error: NOT_SAVED, left: await removeRow("inventory_files", data.id, [data.file_path]) ? null : data };
}

// The files go before their rows: a failure leaves something to try again on, never a
// photo kept with nothing pointing at it.
async function dropInventoryFiles(paths) {
  if (!paths.length) return true;
  const { error } = await supabase.storage.from(INVENTORY_BUCKET).remove(paths);
  if (error) console.warn("inventory files not removed —", error.message);
  return !error;
}
async function removeRow(table, id, paths) {
  if (!await dropInventoryFiles(paths)) return false;
  const { error } = await supabase.from(table).delete().eq("id", id);
  if (error) console.warn(`${table} row not deleted —`, error.message);
  return !error;
}
export const removeInventoryFile = (file) => removeRow("inventory_files", file.id, [file.path]);
// → { ok, emptied }: `emptied` when the files went and the thing did not. Its files are read
// as they are now: another tab may have added one since this list was.
export async function deleteInventoryItem(item) {
  const { data, error } = await supabase.from("inventory_files").select("file_path").eq("item_id", item.id);
  if (error) { console.warn("deleteInventoryItem failed —", error.message); return { ok: false }; }
  if (!await dropInventoryFiles(data.map((f) => f.file_path))) return { ok: false };
  const ok = await removeRow("inventory_items", item.id, []);
  return { ok, emptied: !ok && data.length > 0 };
}
// Where the files of a home, or of an entity's homes, are; null when that can't be read. The
// rows go with the home, so the paths are read before it and the files dropped only once it
// is gone: a delete the database refuses must not cost the photos.
async function inventoryFilesOf(embed, column, id) {
  const { data, error } = await allRows(() => supabase.from("inventory_files").select(`id, file_path, ${embed}`).eq(column, id).order("id"));
  if (error) { console.warn("inventory files could not be listed —", error.message); return notShared(error) ? [] : null; }
  return data.map((f) => f.file_path);
}
async function dropAfter(paths, deleted) {
  if (deleted.ok && !await dropInventoryFiles(paths)) await dropInventoryFiles(paths); // once more, as nothing points at them now
  return deleted;
}

// Links that show these files for an hour: path → address. One that is missing has no file;
// null when the links could not be made.
export async function inventoryLinks(files) {
  if (!files.length) return new Map();
  const batches = [];
  for (let i = 0; i < files.length; i += 100) batches.push(files.slice(i, i + 100).map((f) => f.path));
  const got = await Promise.all(batches.map((paths) => supabase.storage.from(INVENTORY_BUCKET).createSignedUrls(paths, 3600)));
  const failed = got.find((g) => g.error);
  if (failed) { console.warn("inventoryLinks failed —", failed.error.message); return null; }
  return new Map(got.flatMap((g) => g.data).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
}

// Calls back when something this login may see has changed: the database names the table, on a
// private channel for each client and each brokerage (private.announce). What is saved while the
// connection is lost waits for the next check (js/live.js): reading on every new connection would
// read without end from one that keeps dropping.
// Called with every page drawn: who shares their records with this person may have changed.
const channels = new Map();
export function watchChanges(onChange) {
  const { id, brokerage } = getUser();
  const names = isStaff() ? [`desk:${brokerage}`] : [id, ...getShared().filter((o) => !o.locked).map((o) => o.owner)].map((o) => `client:${o}`);
  stopWatching(names);
  for (const name of names) if (!channels.has(name)) channels.set(name, supabase.channel(name, { config: { private: true } }).on("broadcast", { event: "changed" }, onChange).subscribe());
}
export function stopWatching(except = []) {
  for (const [name, c] of channels) if (!except.includes(name)) { supabase.removeChannel(c); channels.delete(name); }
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
  if (!await userSince(epoch)) return { ok: false, error: LOGIN_CHANGED };
  const { data, error } = await addOnce("outreach_messages", {
    owner: clientId, asset_id: asset ? asset.id : null, asset_name: asset ? asset.name.slice(0, 200) : null, campaign, subject, body,
  });
  if (error) { console.warn("sendToClient failed —", error.message); return { ok: false, refused: error.code === "42501", error: "It could not be sent. Please try again." }; }
  return { ok: true, message: adaptOutreach(data) };
}

// `rows` from decisionRow (keep/logic/decisions.js).
export async function saveDecisions(rows, epoch) {
  if (!await userSince(epoch)) return { ok: false, error: LOGIN_CHANGED };
  const { error } = await addOnce("outreach_decisions", rows);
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
  const user = await userSince(epoch);
  if (!user) return { ok: false };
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
  const user = await userSince(epoch);
  if (!user) return { ok: false, error: LOGIN_CHANGED };
  const { error } = await supabase.from("access_grants").insert(row);
  if (error?.code === "23505") {
    const { data } = await supabase.from("access_grants").select("name, relation").eq("owner", user.id).eq("email", row.email).is("ended_at", null);
    if ((data || []).some((g) => holds(g, { name: row.name, relation: row.relation }))) return { ok: true };
  }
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
    // A network failure, a 5xx and a 404 are one thing to a client: not available (FR-17).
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

// `ok` says whether the list could be read. Every page must look at it: "none yet" and
// "could not be read" are different things to tell someone.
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
    if (error) { console.warn("notifyEnhancement failed —", error.message); return { ok: false }; }
    return { ok: true, result: data };
  } catch (e) {
    console.warn("notifyEnhancement threw —", e.message);
    return { ok: false };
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
  const res = await moveOn("enhancement_requests", requestId, patch, from);
  if (res.ok) notifyEnhancement(requestId, status); // the same step is emailed once, however often it is asked
  return res;
}

// ── helpers ──────────────────────────────────────────────────────────────────
function initialsOf(name) {
  return (name || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
}

function groupBy(arr, keyFn) {
  const out = {};
  for (const item of arr) {
    const k = keyFn(item);
    (out[k] || (out[k] = [])).push(item);
  }
  return out;
}

