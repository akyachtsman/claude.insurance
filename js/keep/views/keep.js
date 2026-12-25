// views/keep.js — "The Keep" authenticated portal (Direction C).
// Renders login, dashboard (entities + nested assets), entity detail, add-asset,
// and the asset coverage-analysis page. Reads/writes live Supabase data (loaded
// by the route guard in main.js); RLS scopes everything to the signed-in client.

import { el, mount } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import {
  fetchRules, getUser, getEntities, signIn, addEntity,
  ensureData, DEMO_CREDENTIAL, addRelationship, loadEnhancementRequests,
  getHelpModel, setHelpModel, recordsFailed,
} from "../../supabase.js";
import { entitySummary } from "../logic/analysis.js";
import { renewalCounts, inForceNote, policyRows, annualPremium, formatPremium } from "../logic/policies.js";
import { attentionItems, uncheckedAssets } from "../logic/attention.js";
import { assetMeta } from "../logic/asset-meta.js";
import { statusDisplay, stageInfo, isPending } from "../logic/requests.js";
import { docName } from "../logic/docfile.js";
import { OWNERSHIP_ROLES, totalStake, validateOwnership, stakeLabel } from "../logic/ownership.js";
import { ENTITY_TYPE_GROUPS, kindForType } from "../logic/entity-types.js";
import { HELP_MODEL_CHOICES, PRICES_AS_AT, priceLine, helpModelLabel } from "../logic/help-model.js";
import { renderKeepEntityList, renderKeepEntityGrid, renderKeepEntities, renderKeepEntity } from "./entities.js";
export { renderKeepEntityList, renderKeepEntityGrid, renderKeepEntities, renderKeepEntity };
export { renderKeepAssets, renderKeepAsset, renderKeepAddAsset } from "./assets.js";
export { renderKeepPolicy, renderKeepRequest, renderKeepRequests } from "./policies-view.js";
import { latestUpdate } from "./outreach-view.js";
import { BROKER_NAME, buildReminderSettings, money, downloadButton, docDownloadMenu, ribbon, landingCommand, page, renderGuard, backLink, originBackRow, policyTypeIcon, expiryBadge, signOutButton, sortableTable, statTile, reportCard, requestStepper, setButtonBusy, ilink, detailGroup, defList, field, formError } from "./shell.js";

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
function pendingRequestsReport(requests, role) {
  const pending = requests.filter((r) => isPending(r.status));
  const HEAD = { broker: "Requests to action", underwriter: "Underwriting queue", client: "Request status" };
  const EMPTY = {
    broker: "No client requests in progress.",
    underwriter: "No requests awaiting underwriting.",
    client: "No requests in progress — start one from the prompt above.",
  };
  const rows = pending.length
    ? pending.slice(0, 4).map((r) => {
        const info = stageInfo(r.status);
        const stt = statusDisplay(r.status);
        return el("a", { class: "k-prq", attrs: { href: "#/keep/requests" } }, [
          el("div", { class: "k-prq__top" }, [
            el("div", { class: "k-prq__subj", text: r.subject }),
            el("span", { class: `k-pill ${stt.cls}` }, [icon(stt.icon, { size: 14 }), el("span", { text: stt.label })]),
          ]),
          requestStepper(r.status),
          el("div", { class: "k-prq__wait", text: info.wait }),
        ]);
      })
    : [el("div", { class: "k-report__empty", text: EMPTY[role] || EMPTY.client })];

  return reportCard("spark", HEAD[role] || HEAD.client,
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
function attentionReport(entities, settings, role) {
  // A failed read is not an empty portfolio, and must not read as all clear.
  if (recordsFailed()) {
    return reportCard("bell", "Needs your attention", null,
      [el("div", { class: "k-report__empty", text: "Your records couldn't be loaded, so your cover can't be checked. Please reload the page." })]);
  }
  const items = attentionItems(entities, settings);
  const review = role === "client" ? el("a", { class: "k-report__count", attrs: { href: "#/keep/review" }, text: "Coverage review →" }) : null;
  if (!entities.length) {
    return reportCard("bell", "Needs your attention", null, [
      el("div", { class: "k-report__empty" }, [
        el("p", { text: "Nothing is on file yet. Start with the person, business or trust you want to protect." }),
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
  return reportCard("bell", "Needs your attention",
    review || el("span", { class: "k-report__count", text: `${items.length} item${items.length === 1 ? "" : "s"}` }), rows);
}

// Home (#/keep): what needs the client, then their requests, then the totals.
export async function renderKeepLanding() {
  const current = renderGuard();
  // Independent reads, so they go out together rather than one after the other.
  const [settings, requests] = await Promise.all([fetchRules(), loadEnhancementRequests()]);
  if (!current()) return;
  const user = getUser();
  const first = user.name.split(" ")[0];
  const role = user.role || "client";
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
    el("section", { class: "k-welcome" }, [
      el("h1", { class: "k-welcome__h", text: `Welcome back, ${first}` }),
      el("p", { class: "k-welcome__p", text: "What would you like to accomplish today?" }),
      landingCommand(),
    ]),
    el("div", { class: "k-home-cols" }, [
      attentionReport(entities, settings, role),
      pendingRequestsReport(requests, role),
    ]),
    el("section", {}, [
      el("h2", { class: "k-lbl", text: "At a glance" }),
      el("div", { class: "k-stats" }, [
        statTile("Entities", entities.length, null, "#/keep/list"),
        statTile("Assets", assets, null, "#/keep/assets"),
        statTile("Total asset value", money(insured) || "$0", null, "#/keep/assets"),
        statTile("Active policies", counts.active, null, "#/keep/insurance"),
        statTile("Lapsed", counts.lapsed, counts.lapsed ? "action needed" : "none", "#/keep/insurance"),
        statTile("Coverage gaps", gaps, gaps ? "review recommended" : "none open", role === "client" ? "#/keep/review" : "#/keep/assets"),
      ]),
    ]),
    // Staff see their own queue here, not a client's updates.
    role === "client" ? latestUpdate() : null,
  ]);
  mount(view);
}

// Policies — every policy across all entities in one table, sorted by clicking
// the column headers (defaults to Renewal, soonest first).
export function renderKeepInsurance() {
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
    el("h1", { class: "k-h1", text: "Policies" }),
    el("p", { class: "k-sub", text: `Every policy across your entities — ${rows.length} on file.` }),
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
      ? (() => { const t = sortableTable(columns, rows, { defaultIdx: 5, defaultDir: 1 }); t.wrap.classList.add("k-atable", "k-ptable"); return t.wrap; })()  // Renewal, soonest first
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
  const ownRows = el("div", { class: "k-own" });
  const ownTotal = el("div", { class: "k-own__total" });

  function readRows() {
    return [...ownRows.querySelectorAll(".k-own__row")].map((r) => ({
      ownerId: r.querySelector(".k-own__owner").value,
      role: r.querySelector(".k-own__role").value,
      pct: r.querySelector(".k-own__pct").value,
    }));
  }
  function refreshTotal() {
    const t = totalStake(readRows());
    ownTotal.textContent = `Total stake: ${t}%`;
    ownTotal.classList.toggle("over", t > 100);
  }
  function addRow(ownerId, role, pct) {
    const ownerSel = el("select", { class: "k-own__owner" }, owners.map((e) => el("option", { attrs: { value: e.id }, text: e.name })));
    if (ownerId) ownerSel.value = ownerId;
    const roleSel = el("select", { class: "k-own__role" }, OWNERSHIP_ROLES.map((r) => el("option", { attrs: { value: r }, text: r })));
    if (role) roleSel.value = role;
    const pctInput = el("input", { class: "k-own__pct", attrs: { type: "number", min: "1", max: "100", placeholder: "%", value: pct != null ? String(pct) : "" } });
    const rm = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": "Remove owner" } }, [icon("x", { size: 16 })]);
    const row = el("div", { class: "k-own__row" }, [ownerSel, roleSel, pctInput, rm]);
    rm.addEventListener("click", () => { row.remove(); refreshTotal(); });
    pctInput.addEventListener("input", refreshTotal);
    ownRows.appendChild(row);
    refreshTotal();
  }
  const addOwnerBtn = el("button", { class: "btn", attrs: { type: "button" } }, [icon("plus", { size: 16 }), el("span", { text: "Add owner" })]);
  addOwnerBtn.addEventListener("click", () => addRow());
  const me = owners.find((e) => e.kind === "personal") || owners[0];
  if (me) addRow(me.id, "Owner", 100); else refreshTotal();

  const ownEditor = el("div", {}, [
    ownRows,
    el("div", { class: "k-own__foot" }, [addOwnerBtn, ownTotal]),
  ]);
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
    const rows = isPersonType() ? [] : readRows().filter((r) => r.ownerId);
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
      await addRelationship({ fromEntity: r.ownerId, toEntity: res.id, role: r.role || "Owner", stake: stakeLabel(r.pct) });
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
export function renderKeepDocuments() {
  const rows = collectDocuments();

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
  ]);
  mount(view);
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
          ["Role", roleLabel(user.role)], ["Broker", BROKER_NAME]]),
    ]),
    buildReminderSettings(),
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
  { ic: "user", t: "Private to you", b: "Row-level security means only you and your licensed broker can read your entities, assets and policies. No other client can ever see your data." },
    // ⚠️ "Nothing else in the Keep sends your records anywhere" was in this card
  // for one commit and was not true: sending an enhancement request emails its
  // subject, message and policy/asset context to the broker through an email
  // provider. A privacy card that overstates is worse than one that says less.
  { ic: "spark", t: "The Help desk uses AI", b: "When you ask the Help desk a question, your question and a summary of your own records are sent to our AI provider (Anthropic) to answer it. No other client's records are ever included. (Sending an enhancement request also emails its details to your broker — those are the two times anything leaves the Keep.)" },
  { ic: "mail", t: "Invite-only access", b: "Accounts exist only by broker invitation. There is no public sign-up to your portal." },
  { ic: "check", t: "Least privilege", b: "The public website can only submit a request — it can never read client data. Privileged keys stay on our servers and never reach your browser." },
  { ic: "briefcase", t: "Never sold", b: "Your information is used only to advise you on coverage. We never sell or share it for marketing." },
];

// ── The Help desk model tier — BROKER ONLY ───────────────────────────────────
//
// WHY IT LIVES HERE. The tier has been switchable since `HELP_MODEL` shipped,
// from Project Settings -> Edge Functions -> Secrets. That needs Supabase
// credentials, it is invisible from the product, and nothing in the Keep can
// show what it is currently set to. This is the same switch in the place the
// person who makes the decision already works.
//
// ⚠️ THE ROLE CHECK HERE DECIDES WHAT TO RENDER, NOT WHO MAY WRITE. The
// boundary is `hs_broker_select` / `hs_broker_update` in the database, keyed on
// the caller's own `profiles.role`: a client's read returns zero rows and their
// write matches none. Deleting this function would hide the control and change
// nothing about who can move the tier. CLAUDE.md's standing lesson — a UI gate
// is never the gate — is why that is stated rather than assumed.
//
// ⚠️ AND IT MAKES NO CLAIM THAT A SAVE HAS TAKEN EFFECT, which is the one thing
// it would be easy and wrong to say. FR-17 renders every Help-desk failure as
// one quiet notice, so "saved" proves the ROW moved and nothing more: if the
// deployed function predates the change that reads this row, the switch saves
// and the answers do not move. The note below therefore points at the only
// honest proof — ask a question, and a broker's answer names the model that
// produced it.
function helpTierCard() {
  if ((getUser()?.role || "") !== "broker") return null;

  const status = el("p", { class: "k-tier__status", attrs: { role: "status", "aria-live": "polite" }, text: "Reading the current tier…" });
  const opts = el("div", { class: "k-tier__opts", attrs: { role: "radiogroup", "aria-label": "Help desk model" } });

  // `null` until the read lands, and NOT the default: showing a broker "Opus"
  // before anyone knows what is stored is the three-outcomes defect `getHelpModel`
  // exists to avoid. Nothing is checked while this is null.
  let current = null;
  let busy = false;

  const buttons = HELP_MODEL_CHOICES.map((c) => {
    const btn = el("button", {
      class: "k-tier__opt",
      attrs: { type: "button", role: "radio", "aria-checked": "false", disabled: "disabled" },
    }, [
      el("b", { text: c.label }),
      el("span", { class: "k-tier__blurb", text: c.blurb }),
      el("em", { class: "k-tier__price", text: priceLine(c) }),
    ]);
    btn.addEventListener("click", () => choose(c.id));
    return { id: c.id, btn };
  });
  for (const { btn } of buttons) opts.appendChild(btn);

  function paint() {
    for (const { id, btn } of buttons) {
      const on = current === id;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-checked", String(on));
      // Disabled while a write is in flight, and while the tier is unknown —
      // offering a choice against an unread state invites a broker to "confirm"
      // a value nobody has read.
      if (busy || current === null) btn.setAttribute("disabled", "disabled");
      else btn.removeAttribute("disabled");
    }
  }

  async function choose(id) {
    if (busy || id === current) return;
    const previous = current;
    busy = true;
    current = id;                                  // optimistic, reverted below
    paint();
    status.textContent = `Switching to ${helpModelLabel(id)}…`;
    const res = await setHelpModel(id);
    busy = false;
    if (!res.ok) {
      // ⚠️ REVERT. Leaving the clicked tier selected after a failed write is the
      // "appears to work" failure in its smallest form: the screen would say
      // Haiku while the row says Opus.
      current = previous;
      paint();
      status.textContent = `Could not switch tier — ${res.error || "the write was refused."} The stored tier is unchanged.`;
      return;
    }
    current = res.model;
    paint();
    status.textContent = `${helpModelLabel(res.model)} is now the stored tier. Ask a question on the Help desk to confirm it is in use.`;
  }

  // ⚠️ PAINTED ONCE BEFORE THE READ, and that is not cosmetic. Without it
  // `paint()` never ran until the read landed, so `current`'s initial value was
  // unobservable — a mutation setting it to a real tier instead of `null`
  // SURVIVED every assertion, because no button had been given `is-on` yet. The
  // `disabled` attribute in each option's `attrs` was doing the work, and the
  // `current === null` branch inside `paint()` was unreachable belt. Now the
  // unread state is rendered BY the guard, so the guard is what holds it, and
  // the mutation is caught.
  paint();

  getHelpModel().then((res) => {
    if (!res.ok) {
      // Honest, and deliberately leaves every option unchecked: a broker who
      // cannot read the tier must not be shown a guess as the current state.
      status.textContent = `Could not read the current tier — ${res.error || "the read was refused."} Nothing has been changed.`;
      return;
    }
    if (!res.model) {
      status.textContent = "No tier is stored, so the desk is using its built-in default. Pick one to store it.";
      // The table is readable and empty — a legitimate state, and a broker can
      // write into it, so the options are enabled with nothing checked.
      current = "";
      paint();
      return;
    }
    current = res.model;
    paint();
    const label = helpModelLabel(res.model);
    // An unrecognised stored value is possible only if the CHECK constraint was
    // changed or the row was written as `postgres`; say what is there rather
    // than silently rounding it to a tier that is not stored.
    status.textContent = label
      ? `${label} is the stored tier.`
      : `The stored tier is "${res.model}", which this version does not recognise. The desk will fall back to its default.`;
  });

  return el("div", { class: "k-tier" }, [
    el("div", { class: "k-tier__hd" }, [
      el("span", { class: "k-cic" }, [icon("spark", { size: 26 })]),
      el("div", {}, [
        el("h3", {}, [el("span", { text: "Help desk model " }), el("span", { class: "opt", text: "Admin" })]),
        el("p", { text: "Which Claude model answers clients on the Help desk. Higher tiers reason better on nuanced questions; lower tiers cost far less per answer." }),
      ]),
    ]),
    opts,
    status,
    el("p", { class: "k-tier__fine" }, [
      el("span", { text: `List prices as at ${PRICES_AS_AT}; check the Anthropic Console for current rates. ` }),
      el("span", { text: "The desk reads this when a client asks a question — there is nothing to deploy. To confirm a change is in use, ask a question yourself: every answer names the model that produced it." }),
    ]),
  ]);
}

export function renderKeepSecurity() {
  // 2FA is not live on the stub yet — the button reveals an honest explanation
  // rather than pretending to enable it.
  const note = el("div", { class: "twofa-note", text: "Two-factor setup unlocks once your account goes live: you'll scan a QR code with an authenticator app and enter a 6-digit code at login." });
  const twofaBtn = el("button", { class: "btn btn-primary", attrs: { type: "button", "aria-expanded": "false" } }, [
    el("span", { text: "Turn on 2FA" }),
    icon("arrow-right", { size: 18, class: "k-chev" }),
  ]);
  twofaBtn.addEventListener("click", () => {
    const open = note.classList.toggle("is-shown");
    twofaBtn.classList.toggle("is-open", open);
    twofaBtn.setAttribute("aria-expanded", String(open));
    twofaBtn.querySelector("span").textContent = open ? "Hide" : "Turn on 2FA";
  });

  const view = page("security", [
    backLink("#/keep", "home"),
    el("div", { class: "shero" }, [
      el("span", { class: "k-cic" }, [icon("shield", { size: 34 })]),
      el("div", {}, [
        el("h1", { text: "Your data is protected" }),
        el("p", { text: "How the Keep keeps your information private and secure." }),
      ]),
    ]),
    // Broker-only, and `page()` drops a null child — a client's Security page is
    // byte-for-byte what it was.
    helpTierCard(),
    el("div", { class: "twofa" }, [
      el("span", { class: "k-cic" }, [icon("lock", { size: 26 })]),
      el("div", {}, [
        el("h3", {}, [el("span", { text: "Two-factor authentication " }), el("span", { class: "opt", text: "Recommended" })]),
        el("p", { text: "Add a second layer at login — a one-time code from your phone, on top of your password." }),
      ]),
      twofaBtn,
    ]),
    note,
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
