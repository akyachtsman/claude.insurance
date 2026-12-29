// views/keep.js — "The Keep" authenticated portal (Direction C).
// Renders login, dashboard (entities + nested assets), entity detail, add-asset,
// and the asset coverage-analysis page. Reads/writes live Supabase data (loaded
// by the route guard in main.js); RLS scopes everything to the signed-in client.

import { el, mount } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import {
  fetchRules, getUser, getEntities, signIn, addEntity,
  ensureData, DEMO_CREDENTIAL, addRelationship, loadEnhancementRequests, loadRequestMessages,
  recordsFailed, viewing,
} from "../../supabase.js";
import { entitySummary } from "../logic/analysis.js";
import { renewalCounts, inForceNote, policyRows, annualPremium, formatPremium } from "../logic/policies.js";
import { attentionItems, uncheckedAssets } from "../logic/attention.js";
import { assetMeta } from "../logic/asset-meta.js";
import { stageInfo, isPending } from "../logic/requests.js";
import { docName } from "../logic/docfile.js";
import { validateOwnership, stakeLabel } from "../logic/ownership.js";
import { ENTITY_TYPE_GROUPS, kindForType } from "../logic/entity-types.js";
import { renderKeepEntityList, renderKeepEntityGrid, renderKeepEntities, renderKeepEntity } from "./entities.js";
export { renderKeepEntityList, renderKeepEntityGrid, renderKeepEntities, renderKeepEntity };
export { renderKeepAssets, renderKeepAsset, renderKeepAddAsset } from "./assets.js";
export { renderKeepPolicy, renderKeepRequest, renderKeepRequests } from "./policies-view.js";
import { latestUpdate } from "./outreach-view.js";
import { newMessages, outreachSettings } from "./messages-view.js";
import { BROKER_NAME, buildReminderSettings, money, downloadButton, docDownloadMenu, ribbon, landingCommand, page, renderGuard, backLink, originBackRow, policyTypeIcon, expiryBadge, signOutButton, sortableTable, statTile, reportCard, requestStepper, setButtonBusy, ilink, detailGroup, defList, field, formError } from "./shell.js";
import { policyBrowser } from "./browse.js";
import { ownersEditor } from "./owners.js";
import { installSection } from "./install.js";
import { openFile } from "./conversation.js";
import { secondStepCard } from "./second-step.js";
import { peopleSection } from "./sharing.js";
import { homeStorms } from "./storm-view.js";

// ── views ────────────────────────────────────────────────────────────────────

// The two ways in: `#/keep/login` for a client, `#/keep/login/broker` for the
// brokerage's staff. They are one sign-in; `profiles.role` decides what opens
// afterwards, never which page the person signed in on.
const LOGIN_AS = {
  client: { tag: "The Keep", title: "Welcome back", sub: "Log in to your Keep.", demo: DEMO_CREDENTIAL,
    demoNote: "“user” — password prefilled." },
  // No demo line and nothing prefilled: this card is linked from the public
  // header, and a staff session reads every client's requests.
  broker: { tag: "Broker desk", title: "Broker login", sub: "For brokers and underwriters.", demo: { email: "", password: "" } },
};

export function renderKeepLogin(audience) {
  const key = audience === "broker" ? "broker" : "client";
  const as = LOGIN_AS[key];
  const emailInput = el("input", { attrs: { type: "text", value: as.demo.email, autocomplete: "username" } });
  const pwInput = el("input", { attrs: { type: "password", value: as.demo.password, autocomplete: "current-password" } });
  const error = formError();
  const btn = el("button", { class: "btn btn-primary btn--block", attrs: { type: "submit" } }, [el("span", { text: "Log in" }), icon("arrow-right", { size: 20 })]);

  async function submit() {
    error.textContent = "";
    const done = setButtonBusy(btn, "Signing in…");
    // Switching cards mid sign-in would land the person in the account they
    // had just turned away from.
    ways.inert = true;
    const res = await signIn(emailInput.value.trim(), pwInput.value);
    if (res.ok) { go("#/keep"); return; }
    error.textContent = res.error || "Could not sign in. Check your email and password.";
    ways.inert = false;
    done();
  }

  const way = (label, href, k) => el("a", {
    class: `k-seg__btn${k === key ? " is-on" : ""}`,
    attrs: k === key ? { href, "aria-current": "page" } : { href },
  }, [el("span", { text: label })]);

  const ways = el("nav", { class: "k-seg k-authseg", attrs: { "aria-label": "Log in as" } }, [
    way("Client", "#/keep/login", "client"), way("Broker", "#/keep/login/broker", "broker"),
  ]);

  const form = el("form", { class: "k-authcard" }, [
    el("div", { class: "k-bigshield" }, [icon(key === "broker" ? "briefcase" : "shield", { size: 34 })]),
    el("div", { class: "k-abrand" }, [el("span", { text: "Harborline" }), el("span", { class: "k-tag", text: as.tag })]),
    ways,
    el("h1", { class: "k-atitle", text: as.title }),
    el("p", { class: "k-asub", text: as.sub }),
    field("Username", emailInput),
    field("Password", pwInput),
    btn,
    error,
    as.demoNote ? el("p", { class: "k-ameta" }, [el("b", { text: "Demo login: " }), el("span", { text: as.demoNote })]) : null,
    el("p", { class: "k-ameta" }, [el("a", { attrs: { href: "#/keep/reset" }, text: "Forgot your password?" })]),
    // "private to you" dropped: feature 003 sends a digest of the signed-in
    // client's records to Anthropic when they use the Help desk, so an absolute
    // privacy claim on the way in is one the product no longer keeps. The Security
    // page carries the detail; this is pre-auth, so it cannot link there.
    // "invite-only" is TRUE as of 2026-10-14: `GET /auth/v1/settings` returns
    // `disable_signup: true` with `external.email: true` and
    // `anonymous_users: false`. It was left here deliberately while that was
    // still aspirational (sign-up measured ON 2026-10-06, the CONFIG being the
    // thing that was wrong rather than this wording), and the config has since
    // been changed to match. ⚠️ The gate is a project SETTING, not schema — no
    // migration, policy or CI check here can see it, so nothing in this repo
    // goes red if it is switched back on. CLAUDE.md carries the re-check.
    el("p", { class: "k-secure" }, [icon("lock", { size: 16 }), el("span", { text: "Encrypted · invite-only access" })]),
  ]);
  form.addEventListener("submit", (e) => { e.preventDefault(); submit(); });

  mount(el("div", {}, [ribbon(), el("div", { class: "k-authwrap" }, [form])]));
}

// Renewal urgency band → display treatment (colour escalates as the date nears).
// Every policy across the user's entities, with its asset/entity context.
function collectPolicies() {
  return policyRows(getEntities());
}

// Columns the Policies and Documents tables share, so the two cannot drift.
const ENTITY_COLUMN = { label: "Entity", phone: false, get: (r) => r.entity.name, cell: (r) => ilink(`#/keep/entity/${r.entity.id}`, r.entity.name) };
const ASSET_COLUMN = { label: "Asset", get: (r) => r.asset.name, cell: (r) => ilink(`#/keep/asset/${r.asset.id}`, r.asset.name) };
const POLICY_COLUMN = { label: "Policy", get: (r) => r.policy.line, cell: (r) => [
  ilink(`#/keep/policy/${r.policy.id}`, r.policy.line),
  el("div", { class: "k-imuted", text: r.policy.number || "" }),
] };

// Requests in progress, with their live stage. Links through to the full list.
function pendingRequestsReport(requests) {
  const pending = requests.filter((r) => isPending(r.status));
  const rows = pending.length
    ? pending.slice(0, 4).map((r) => {
        const info = stageInfo(r.status, r.kind);
        return el("a", { class: "k-prq", attrs: { href: `#/keep/conversation/${r.id}` } }, [
          el("div", { class: "k-prq__subj", text: r.subject }),
          requestStepper(r.status, r.kind),
          el("div", { class: "k-prq__wait", text: info.wait }),
        ]);
      })
    : [el("div", { class: "k-report__empty", text: "No requests in progress — start one from the prompt above." })];

  return reportCard("spark", "Request status",
    el("a", { class: "k-report__count", attrs: { href: "#/keep/requests" }, text: pending.length ? `${pending.length} in progress →` : "View all →" }),
    rows);
}

// One row of "Needs your attention": what it is, what it covers or is missing,
// and one status, linking to the page where it can be dealt with.
function attentionRow({ policy, asset, gaps, title, kind }) {
  const tag = (cls, text) => el("span", { class: `k-exp ${cls}` }, [icon("alert", { size: 14 }), el("span", { text })]);
  const status = kind === "confirm" ? tag("k-exp--warn", "Confirm renewal")
    : policy ? expiryBadge(policy)
    : kind === "uninsured" ? tag("k-exp--exp", "Not insured")
    : kind === "limit" ? tag("k-exp--warn", "Needs fixing")
    : tag("k-exp--warn", `${gaps.length} gap${gaps.length === 1 ? "" : "s"}`);
  return el("a", { class: "k-att", attrs: { href: policy ? `#/keep/policy/${policy.id}` : `#/keep/asset/${asset.id}` } }, [
    el("span", { class: "k-att__ic" }, [icon(policy ? policy.icon : assetMeta(asset.type).icon, { size: 20 })]),
    el("span", { class: "k-att__main" }, [
      el("span", { class: "k-att__t", text: policy ? policy.line : asset.name }),
      el("span", { class: "k-att__s", text: policy ? asset.name : title || `Missing ${gaps.join(", ")}` }),
    ]),
    status,
  ]);
}

const ATTENTION_SHOWN = 6;

// The home page's first list. Past ATTENTION_SHOWN rows the rest wait behind a
// button, so a long list can't push the client's requests off the screen.
function attentionReport(entities, settings) {
  // A failed read is not an empty portfolio, and must not read as all clear.
  if (recordsFailed()) {
    return reportCard("bell", "Needs your attention", null,
      [el("div", { class: "k-report__empty", text: "Your records couldn't be loaded, so your cover can't be checked. Please reload the page." })]);
  }
  const items = attentionItems(entities, settings);
  const review = el("a", { class: "k-report__count", attrs: { href: "#/keep/review" }, text: "Coverage review →" });
  if (!entities.length) {
    return reportCard("bell", "Needs your attention", null, [
      el("div", { class: "k-report__empty" }, [
        el("p", { text: viewing() ? "Nothing is on file yet." : "Nothing is on file yet. Start with the person, business or trust you want to protect." }),
        el("a", { class: "btn btn-primary", attrs: { href: "#/keep/add-entity" } }, [icon("plus", { size: 18 }), el("span", { text: "Add entity" })]),
      ]),
    ]);
  }
  const unchecked = uncheckedAssets(entities, settings);
  const caveat = unchecked
    ? `${unchecked} asset${unchecked === 1 ? " has" : "s have"} no standard to check against. Ask ${BROKER_NAME} what ${unchecked === 1 ? "it needs" : "they need"}.` : "";
  if (!items.length) {
    return reportCard("check", "Needs your attention", review,
      [el("div", { class: "k-report__empty", text: unchecked ? `Nothing to fix in the assets we checked. ${caveat}`
        : "Nothing right now. No lapsed cover, no gaps, and no renewals in the next 60 days." })]);
  }
  const rows = items.map(attentionRow);
  const rest = rows.slice(ATTENTION_SHOWN);
  rest.forEach((r) => { r.hidden = true; });
  if (rest.length) {
    const more = el("button", { class: "btn btn--block", attrs: { type: "button" }, text: `Show ${rest.length} more` });
    more.addEventListener("click", () => {
      rest.forEach((r) => { r.hidden = false; });
      more.remove();
      rest[0].focus();
    });
    rows.push(more);
  }
  if (caveat) rows.push(el("p", { class: "k-att__s", text: caveat }));
  return reportCard("bell", "Needs your attention", review, rows);
}

// Home (#/keep): what needs the client, then their requests, then the totals.
export async function renderKeepLanding() {
  const current = renderGuard();
  // Independent reads, so they go out together rather than one after the other.
  const [settings, requests] = await Promise.all([fetchRules(), loadEnhancementRequests()]);
  if (!current()) return;
  const user = getUser(), theirs = viewing();
  const first = user.name.split(" ")[0];
  const entities = getEntities();

  let assets = 0, gaps = 0, insured = 0;
  for (const e of entities) {
    const sum = entitySummary(e, settings);
    assets += sum.assets; gaps += sum.gaps;
    for (const a of e.assets) insured += a.value || 0;
  }
  // "Active policies" and "Lapsed" read `renewalCounts`, the counts the Policies
  // page shows. Never test a renewal date here: a cancelled policy has one too.
  const counts = renewalCounts(collectPolicies().map((r) => r.policy));

  const view = page("home", [
    // Help credits this page as a topic, so a reader who follows the credit needs
    // the way back. Draws nothing otherwise: see `originRoute()` in shell.js.
    originBackRow(),
    theirs ? el("div", {}, [
      el("h1", { class: "k-h1", text: `${theirs.name}’s insurance` }),
      el("p", { class: "k-sub", text: "What needs attention, and everything on file. Changes are made by the client or their broker." }),
    ]) : el("section", { class: "k-welcome" }, [
      el("h1", { class: "k-welcome__h", text: `Welcome back, ${first}` }),
      el("p", { class: "k-welcome__p", text: "What would you like to accomplish today?" }),
      landingCommand(),
    ]),
    homeStorms(),
    newMessages(),
    theirs ? attentionReport(entities, settings) : el("div", { class: "k-home-cols" }, [
      attentionReport(entities, settings),
      pendingRequestsReport(requests),
    ]),
    el("section", {}, [
      el("h2", { class: "k-lbl", text: "At a glance" }),
      el("div", { class: "k-stats" }, [
        statTile("Entities", entities.length, null, "#/keep/list"),
        statTile("Assets", assets, null, "#/keep/assets"),
        statTile("Total asset value", money(insured) || "$0", null, "#/keep/assets"),
        statTile("Active policies", counts.active, null, "#/keep/insurance"),
        statTile("Lapsed", counts.lapsed, counts.lapsed ? "action needed" : "none", "#/keep/insurance"),
        statTile("Coverage gaps", gaps, gaps ? "review recommended" : "none open", "#/keep/review"),
      ]),
    ]),
    theirs ? null : latestUpdate(),
  ]);
  mount(view);
}

// Policies — every policy across all entities in one table, sorted by clicking
// the column headers (defaults to Renewal, soonest first).
export function renderKeepInsurance(params) {
  const rows = collectPolicies();

  function docCell(policy, asset, entity) {
    const docs = policy.documents || [];
    if (!docs.length) return el("span", { class: "k-imuted", text: "—" });
    return docDownloadMenu(policy, asset, entity);
  }

  const columns = [
    // Leading column: the detailed, frame-less policy-type picture. No `get` → not sortable.
    { label: "", cell: (r) => policyTypeIcon(r.policy) },
    POLICY_COLUMN,
    ENTITY_COLUMN,
    ASSET_COLUMN,
    { label: "Carrier", phone: false, get: (r) => r.policy.carrier || "", cell: (r) => el("span", { text: r.policy.carrier || "—" }) },
    { label: "Renewal", get: (r) => r.policy.renewalInDays, cell: (r) => expiryBadge(r.policy) },
    { label: "Premium", tdClass: "k-td--fig", get: (r) => annualPremium(r.policy) || 0, cell: (r) => el("span", { text: formatPremium(r.policy) }) },
    { label: "Documents", cell: (r) => docCell(r.policy, r.asset, r.entity) },
  ];

  // Summary stats across the whole table. The renewal counters live in
  // logic/policies.js so the unknown-date case is unit-tested: an undated
  // policy counts as neither active nor needing attention, and is surfaced
  // under its own label rather than guessed into one of them.
  const counts = renewalCounts(rows.map((r) => r.policy));
  const { active, attention } = counts;
  const premiums = rows.map((r) => annualPremium(r.policy)).filter((n) => n != null);
  const premiumTotal = premiums.reduce((s, n) => s + n, 0);
  const insuredEntities = new Set(rows.map((r) => r.entity.id)).size;

  const view = page("insurance", [
    // THE COMMONEST CREDITED DESTINATION — three of the corpus's fifteen topics
    // route here (`insurance`, `policy`, `request`) and it had no back control at
    // all, so following a credit to check an answer was one-way.
    originBackRow(),
    el("div", { class: "k-reqhead" }, [
      el("div", {}, [
        el("h1", { class: "k-h1", text: "Policies" }),
        el("p", { class: "k-sub", text: `Every policy across your entities — ${rows.length} on file.` }),
      ]),
      rows.length ? el("div", { class: "k-headacts" }, [
        el("a", { class: "btn btn-secondary", attrs: { href: "#/keep/what-if" }, text: "What if this happened?" }),
        el("a", { class: "btn btn-secondary", attrs: { href: "#/keep/summary" }, text: "Summary to print" }),
      ]) : null,
    ]),
    el("div", { class: "k-astats" }, [
      statTile("Policies", String(rows.length), `across ${insuredEntities} ${insuredEntities === 1 ? "entity" : "entities"}`),
      // ⚠️ `inForceNote` rather than an inline `${undated} undated`. That literal
      // reported a CANCELLED policy with a perfectly good renewal date as having
      // no date on file, because the first version of this change folded every
      // not-in-force kind into `undated`. One false summary for another.
      statTile("Active", String(active), inForceNote(counts)),
      statTile("Needs attention", String(attention), attention ? "expiring or lapsed" : "all current"),
      statTile("Annual premium", premiums.length ? (money(premiumTotal) || "$0") : "—", "total on file"),
    ]),
    rows.length
      ? policyBrowser(columns, rows, params, { defaultIdx: 5, defaultDir: 1 })  // Renewal, soonest first
      : el("div", { class: "k-empty", text: "No policies on file yet — your broker adds them as they're bound." }),
  ]);
  mount(view);
}

// Add entity: a small form to create a business or trust you manage.
export function renderKeepAddEntity() {
  const nameInput = el("input", { attrs: { type: "text", placeholder: "e.g. Coastal Cafe LLC" } });
  // Type picker: specific US entity types grouped by colour category.
  const typeSelect = el("select", {}, ENTITY_TYPE_GROUPS.map((g) =>
    el("optgroup", { attrs: { label: g.category } }, g.types.map((t) => el("option", { attrs: { value: t }, text: t })))));
  const error = formError();
  const submit = el("button", { class: "btn btn-primary btn--block", attrs: { type: "submit" } }, [el("span", { text: "Add entity" }), icon("arrow-right", { size: 20 })]);

  // ── Ownership: who owns this new entity, and at what stake ──────────────────
  const owners = getEntities(); // existing entities the client manages (You, businesses, trusts)
  const me = owners.find((e) => e.kind === "personal") || owners[0];
  const editor = ownersEditor(owners, me ? [{ ownerId: me.id, pct: 100 }] : []);
  const ownEditor = editor.node;
  // A person is a whole individual — they aren't split into ownership stakes, so
  // the stake editor is replaced by a fixed 100% note when the type is a person.
  const personNote = el("p", { class: "k-setnote", attrs: { hidden: "hidden" }, text: "A person is a whole individual — they're always 100% themselves and can't be split into ownership stakes." });
  const ownership = detailGroup("handshake", "Ownership", [
    el("p", { class: "k-setnote", text: "Who owns this entity? Add owners from your existing entities and give each a stake. Stakes can total up to 100%." }),
    ownEditor,
    personNote,
  ]);

  // Toggle the ownership editor off for people (100%, not divisible).
  function isPersonType() { return kindForType(typeSelect.value) === "person"; }
  function syncType() {
    const person = isPersonType();
    ownEditor.hidden = person;
    personNote.hidden = !person;
    nameInput.setAttribute("placeholder", person ? "e.g. Jordan Mercer" : "e.g. Coastal Cafe LLC");
  }
  typeSelect.addEventListener("change", syncType);
  syncType();

  async function create() {
    error.textContent = "";
    const name = nameInput.value.trim();
    if (!name) { error.textContent = "Give this entity a name."; return; }
    // People aren't split into stakes; everyone else records ownership rows.
    const rows = isPersonType() ? [] : editor.read().filter((r) => r.ownerId);
    const v = validateOwnership(rows);
    if (!v.ok) { error.textContent = v.error; return; }

    const done = setButtonBusy(submit, "Adding…");
    const typeLabel = typeSelect.value;
    const res = await addEntity({ kind: kindForType(typeLabel), name, typeLabel });
    if (!res.ok) {
      error.textContent = res.error || "Could not add the entity.";
      done();
      return;
    }
    // Record ownership edges (best-effort; the entity is already created).
    for (const r of rows) {
      await addRelationship({ owner: res.owner, fromEntity: r.ownerId, toEntity: res.id, role: r.role || "Owner", stake: stakeLabel(r.pct) });
    }
    await ensureData();
    go(res.id ? `#/keep/entity/${res.id}` : "#/keep/list");
  }

  const form = el("form", {}, [
    el("h1", { class: "k-h1", text: "Add a business entity" }),
    el("p", { class: "k-sub", text: "Create a business or trust to organize its assets and coverage." }),
    field("Name", nameInput),
    field("Type", typeSelect),
    ownership,
    submit, error,
  ]);
  form.addEventListener("submit", (e) => { e.preventDefault(); create(); });
  mount(page("list", [
    backLink("#/keep/list", "entities"),
    form,
  ], { read: true }));
}

// Every document flattened to one row, with its policy/asset/entity context.
function collectDocuments() {
  return collectPolicies().flatMap(({ policy: p, asset: a, entity: ent }) =>
    (p.documents || []).map((d) => ({ doc: d, entity: ent, asset: a, policy: p, hay: `${docName(d)} ${p.line} ${a.name} ${ent.name}`.toLowerCase() })));
}

// Documents — a flat table: one row per document, with the entity, asset and
// policy it belongs to, plus a download button. Sort by clicking the columns.
export async function renderKeepDocuments() {
  const current = renderGuard();
  const rows = collectDocuments();
  const [requests, messages] = await Promise.all([loadEnhancementRequests(), loadRequestMessages()]);
  if (!current()) return;
  const files = (messages || []).filter((m) => m.filePath).reverse();

  const columns = [
    { label: "Document", get: (r) => docName(r.doc), cell: (r) => [
      el("span", { class: "k-doc-ic" }, [icon("doc", { size: 15 })]),
      ilink(`#/keep/policy/${r.policy.id}`, docName(r.doc)),
    ] },
    ENTITY_COLUMN,
    ASSET_COLUMN,
    POLICY_COLUMN,
    { label: "Download", cell: (r) => downloadButton(r.doc, [r.policy.line, r.asset.name, r.entity.name]) },
  ];

  const table = rows.length ? sortableTable(columns, rows, { defaultIdx: 1, defaultDir: 1 }) : null;  // Entity
  if (table) table.wrap.classList.add("k-doctable");   // compact, all-blue document rows
  const empty = el("div", { class: "k-docs-empty", attrs: { hidden: "" }, text: "No documents match your search." });

  const search = el("input", { class: "k-docsearch", attrs: { type: "search", placeholder: "Search documents by name, policy, asset or entity…", "aria-label": "Search documents" } });
  search.addEventListener("input", () => {
    const q = search.value.trim().toLowerCase();
    let any = false;
    table.entries.forEach((e) => { const show = !q || e.row.hay.includes(q); e.tr.hidden = !show; if (show) any = true; });
    empty.hidden = any;
  });

  const view = page("documents", [
    originBackRow(),
    el("h1", { class: "k-h1", text: "Documents" }),
    el("p", { class: "k-sub", text: rows.length ? `Every document across your policies — ${rows.length} on file.` : "Your documents will appear here." }),
    rows.length ? search : null,
    rows.length ? table.wrap : el("div", { class: "k-empty", text: "No documents on file yet." }),
    empty,
    files.length ? sentFiles(files, requests) : null,
  ]);
  mount(view);
}

// Files sent on a request, newest first: photos of a claim, a certificate.
function sentFiles(files, requests) {
  return el("section", { class: "k-files" }, [
    el("h2", { text: "Files from your requests" }),
    el("ul", {}, files.map((m) => {
      const request = requests.find((r) => r.id === m.requestId);
      const get = el("button", { class: "btn btn-secondary", attrs: { type: "button", "aria-label": `Download ${m.fileName}` } }, [window.House.icon("download"), el("span", { text: m.fileName })]);
      get.addEventListener("click", () => openFile(m, get));
      return el("li", {}, [get, request ? ilink(`#/keep/conversation/${request.id}`, request.subject) : null]);
    })),
  ]);
}

// "client" -> "Client", "broker" -> "Broker", "underwriter" -> "Underwriter".
function roleLabel(role) {
  const r = String(role || "client");
  return r.charAt(0).toUpperCase() + r.slice(1);
}

export function renderKeepAccount() {
  const user = getUser();
  const view = page("account", [
    backLink("#/keep", "home"),
    el("h1", { class: "k-h1", text: "Account" }),
    el("p", { class: "k-sub", text: "Your profile and notification settings." }),
    detailGroup("user", "Profile", [
      // Role came from a literal, so a broker or underwriter signing in saw
      // "Role: Client". It is on the profile and already read elsewhere in this
      // file. "Member since" was a literal too; dropped rather than fabricated,
      // since profiles exposes no created_at the client can read.
      defList([["Name", user.name], ["Email", user.email],
          ...(user.isClient ? [["Role", roleLabel(user.role)]] : []), ["Broker", BROKER_NAME]]),
    ]),
    ...(user.isClient ? [peopleSection(), outreachSettings(), buildReminderSettings()] : []),
    installSection(),
    el("div", { class: "k-btn-row" }, [signOutButton("btn")]),
  ], { read: true });
  mount(view);
}

const SECURITY_CARDS = [
  { ic: "lock", t: "Encrypted in transit", b: "Everything you view and send travels over an encrypted HTTPS/TLS connection — never in the clear." },
  { ic: "shield", t: "Encrypted at rest", b: "Your records are stored in a database that is encrypted on disk, so the underlying files are unreadable if ever accessed." },
  // ⚠️ This card said "only you — and your licensed broker — can ever read your
  // entities, assets and policies". Feature 003 made that false: the Help desk
  // sends a digest of the asking client's own records to an AI provider to ground
  // its answer. Stating it is not optional — the Keep's security page is where a
  // client goes to find out exactly this, and the help corpus quotes it back.
  { ic: "user", t: "Private to you", b: "Row-level security means only you, your licensed broker and anyone you name under People who can view can read your entities, assets and policies. No one else can." },
    // ⚠️ "Nothing else in the Keep sends your records anywhere" was in this card
  // for one commit and was not true: sending an enhancement request emails its
  // subject, message and policy/asset context to the broker through an email
  // provider. A privacy card that overstates is worse than one that says less.
  { ic: "spark", t: "The Help desk uses AI", b: "When you ask the Help desk a question, your question, the last few questions and answers in that conversation and a summary of your own records are sent to our AI provider (Anthropic) to answer it. No other client's records are ever included." },
  { ic: "doc", t: "Policy documents and AI", b: "Your broker can have the same provider read a policy document, to fill in what your policy covers. Your broker checks every answer before it is saved. The document is not kept here, and the provider deletes it within 30 days. (Requests leave by email: one you send is emailed to your broker and to you, and as it moves on you get short emails that name it.)" },
  { ic: "home", t: "Addresses you add", b: "When you add an address to a property, we look it up with three US government services: the Census Bureau, FEMA and the National Weather Service. They get the address or its place on the map, never your name. After that, storm warnings are checked by state, so the address is not sent again unless the weather zones it is in need a fresh look." },
  { ic: "mail", t: "Invite-only access", b: "Accounts exist only by broker invitation. There is no public sign-up to your portal." },
  { ic: "check", t: "Least privilege", b: "The public website can only submit a request — it can never read client data. Privileged keys stay on our servers and never reach your browser." },
  { ic: "briefcase", t: "Never sold", b: "Your information is used only to advise you on coverage. We never sell or share it for marketing." },
];

export function renderKeepSecurity() {
  const view = page("security", [
    backLink("#/keep", "home"),
    el("div", { class: "shero" }, [
      el("span", { class: "k-cic" }, [icon("shield", { size: 34 })]),
      el("div", {}, [
        el("h1", { text: "Your data is protected" }),
        el("p", { text: "How the Keep keeps your information private and secure." }),
      ]),
    ]),
    secondStepCard(),
    el("div", { class: "sgrid" }, SECURITY_CARDS.map((c) =>
      el("div", { class: "scard" }, [
        el("span", { class: "k-cic" }, [icon(c.ic, { size: 24 })]),
        el("h3", { text: c.t }),
        el("p", { text: c.b }),
      ]))),
    el("div", { class: "snote" }, [
      icon("shield", { size: 14 }),
      el("span", {}, [el("b", { text: " Questions about how your data is handled? " }), el("span", { text: `Your licensed broker (${BROKER_NAME}) can walk you through it, or see our privacy policy.` })]),
    ]),
  ], { read: true });
  mount(view);
}
