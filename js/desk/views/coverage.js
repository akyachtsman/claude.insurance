// desk/views/coverage.js — the broker's home (every client asset with its
// cover, gaps, renewal and underwriting stage), one asset's coverage file, and
// the client list. All three show what the row policies let this login read:
// with no access to client records yet, they say so rather than showing zeros.
import { el } from "../../dom.js";
import { fetchRules, getEntities, getUser, inviteClient, loadClientLogin, loadClients, loadGrants, loadPlacements, loadRequests, refreshData } from "../../supabase.js";
import { assetMeta } from "../../keep/logic/asset-meta.js";
import { analyzeAsset, entityPolicies } from "../../keep/logic/analysis.js";
import { blankText, unnamedText } from "../../keep/logic/co-owner.js";
import { assetState, coverageDetails, isListed } from "../../keep/logic/coverage-details.js";
import { loadCoverageList } from "../../keep/views/coverage-details.js";
import { answerRows } from "../../keep/logic/underwriting.js";
import { floodText, placeOf } from "../../keep/logic/place.js";
import { isPending } from "../../keep/logic/requests.js";
import { relationLabel } from "../../keep/logic/sharing.js";
import { formatPremium, policyKind, policyStatusLabel, renews, statusText } from "../../keep/logic/policies.js";
import { cutShortBy, isNextTerm, openTerms, wasCalledOff } from "../../keep/logic/terms.js";
import { refusalText, sentText, signInStatus } from "../logic/client-form.js";
import { BOARD_FILTERS, clientSummaries, coverageBoard, filterBoard, requestsFor } from "../logic/coverage.js";
import { dollars } from "../logic/markets.js";
import { pipelineColumns } from "../logic/pipeline.js";
import { documentsSection } from "./documents.js";
import { requestCard } from "./pipeline.js";
import { assetPlacements, startsFrom } from "./placements.js";
import { stormLine } from "./storms.js";
import { setButtonBusy } from "../../keep/views/shell.js";
import { dataTable, dateOf, dayText, deskPage, emptyState, facts, loadFailed, noClients, pill, renewText, rowLink, searchField, section, selectField, viewState } from "./shell.js";

// One read of everything the three pages share.
async function loadDesk() {
  const [{ ok: clientsOk, shared, clients }, { ok: requestsOk, requests }, placed, settings, tree] =
    await Promise.all([loadClients(), loadRequests(), loadPlacements(), fetchRules(), refreshData()]);
  const { placements } = placed;
  const entities = getEntities();
  return { ok: clientsOk && requestsOk && tree.ok, shared, clients, requests, placed, settings, rows: coverageBoard({ entities, clients, requests, placements, settings }) };
}
// Placements add to these pages; without them the pages still open, and say what is missing.
const unread = (d) => (d.placed.ok ? null : el("p", { class: "inline-msg err", text: "Placements could not be loaded, so Underwriting shows only what clients asked for. Reload the page to try again." }));
const failedPage = (page, retry) => deskPage(page, [loadFailed(retry)]);
const nobody = (d) => d.rows.length === 0 && d.clients.length === 0;

const STATUS_PILL = { ok: "pill-success", gap: "pill-danger", rec: "pill-info" };
const coverPill = ({ status }) => pill(status.gaps > 0 && status.label !== "Not insured" ? `${status.gaps} missing` : status.label, STATUS_PILL[status.cls]);

const newClient = () => el("a", { class: "btn btn-primary", attrs: { href: "#/desk/client/new" } }, [el("span", { text: "New client" })]);

// The owner's name, unless it is the client themselves, whose name stands beside it.
const ownName = ({ client, entity }) => (entity && !(client && client.name === entity.name) ? entity.name : "");
function queueCards(requests) {
  const { open } = pipelineColumns(requests);
  return el("div", { class: "grid" }, open.map((c) => el("a", { class: "card d-stat", attrs: { href: "#/desk/pipeline" } }, [
    el("b", { class: "d-stat__n", text: String(c.items.length) }), el("span", { class: "card-title", text: c.title }), el("span", { class: "card-sub", text: c.hint }),
  ])));
}

export async function renderCoverage(params, alive) {
  const d = await loadDesk();
  if (!alive()) return;
  if (!d.ok) { failedPage({ active: "", title: "Coverage" }, () => renderCoverage(params, alive)); return; }
  const sub = "Every client asset: what covers it, what is missing, and where it is in underwriting.";
  if (nobody(d)) {
    deskPage({ active: "", title: "Coverage", sub }, [
      noClients("Client assets", d.shared),
      el("h2", { class: "d-h2", text: "In the pipeline now" }), queueCards(d.requests),
    ]);
    return;
  }
  const st = viewState("coverage", { query: "", filter: "", clientId: "" });
  const results = el("div", { class: "d-results", attrs: { "aria-live": "polite" } });
  const count = el("p", { class: "card-sub" });
  const tiles = BOARD_FILTERS.map((f) => {
    const n = d.rows.filter(f.test).length;
    const btn = el("button", { class: "card d-stat", attrs: { type: "button", "aria-pressed": "false" } }, [
      el("b", { class: "d-stat__n", text: String(n) }), el("span", { class: "card-title", text: f.label }),
    ]);
    btn.addEventListener("click", () => { st.filter = st.filter === f.key ? "" : f.key; draw(); });
    return { key: f.key, btn };
  });
  const clear = () => { Object.assign(st, { query: "", filter: "", clientId: "" }); return renderCoverage(params, alive); };

  function draw() {
    for (const t of tiles) t.btn.setAttribute("aria-pressed", String(st.filter === t.key));
    const shown = filterBoard(d.rows, st);
    count.textContent = `${shown.length} of ${d.rows.length} assets, most urgent first`;
    results.replaceChildren(shown.length ? boardTable(shown) : d.rows.length
      ? emptyState({ title: "No assets match.", text: "Try a different search or client.", action: { label: "Clear filters", onClick: clear } })
      : emptyState({ title: "No assets yet.", text: "A client's assets appear here as soon as they are added." }));
  }
  const set = (k) => (v) => { st[k] = v; draw(); };
  draw();
  deskPage({ active: "", title: "Coverage", sub }, [
    stormLine(d.rows, alive), unread(d),
    el("div", { class: "d-stats", attrs: { role: "group", "aria-label": "Show only" } }, tiles.map((t) => t.btn)),
    el("div", { class: "toolbar d-toolbar" }, [
      searchField("Search assets, clients, insurers", st.query, set("query")),
      selectField("Client", [["", "All clients"], ...d.clients.map((c) => [c.id, c.name])], st.clientId, set("clientId")),
    ]),
    count, results,
  ]);
}

function boardTable(rows, { withClient = true } = {}) {
  return dataTable([
    { label: "Asset", sort: (r) => r.asset.name, cell: (r) => el("div", {}, [rowLink(`#/desk/asset/${r.asset.id}`, r.asset.name), el("div", { class: "card-sub", text: assetMeta(r.asset.type).label })]) },
    ...(withClient ? [{ label: "Client", sort: (r) => (r.client ? r.client.name : ""), cell: (r) => el("div", {}, [el("div", { text: r.client ? r.client.name : "" }), ownName(r) ? el("div", { class: "card-sub", text: ownName(r) }) : null]) }] : []),
    { label: "Cover", sort: (r) => r.urgency, cell: (r) => el("div", {}, [coverPill(r), r.missing.length ? el("div", { class: "card-sub", text: r.missing.join(", ") }) : null,
      r.joint && r.joint.unnamed.length ? el("div", { class: "card-sub", text: "May not name both owners" }) : null]) },
    { label: "Insurer", sort: (r) => r.insurers.join(", "), cell: (r) => r.insurers.join(", ") || "None" },
    { label: "Renews", sort: (r) => r.renewsInDays, cell: (r) => el("div", {}, [el("div", { text: renewText(r.renewsInDays) || "No date" }), r.ended ? pill(`${r.ended} ended`, "pill-expired") : null]) },
    { label: "Underwriting", sort: (r) => r.stage, cell: (r) => (r.stage ? pill(r.stage, r.stagePill) : "None open") },
    { label: "Insured value", sort: (r) => r.asset.value, cell: (r) => dollars(r.asset.value) },
  ], rows, "Client assets");
}

// What a broker should know about a couple and this asset: a policy that names one of two
// owners, or, in California, that nobody has said whether both own it.
function jointNote({ asset, entity, joint }) {
  const said = joint && (joint.unnamed.length ? `${unnamedText(joint)} Check whether it also covers a spouse who lives there, or add the name.` : joint.blank.length ? blankText(joint) : "");
  if (said) return el("div", { class: "banner d-banner", attrs: { role: "note" }, text: `${joint.owners.join(" and ")} own this together. ${said}` });
  if (!asset.askJoint || assetState(asset) !== "CA") return null;
  return el("div", { class: "banner d-banner", attrs: { role: "note" }, text: `Ask whether ${entity.name} and ${asset.askJoint.name} own this together. They are on file as married, only ${entity.name} is listed as owner, and in California what either one buys with money earned while married usually belongs to both. The client answers on their own page for this asset.` });
}

let drawingAsset = 0; // two quick moves on its requests: only the later read lands
export async function renderAssetFile(id, alive) {
  const turn = ++drawingAsset;
  const d = await loadDesk();
  if (!alive() || turn !== drawingAsset) return;
  const back = { href: "#/desk", label: "Coverage" };
  if (!d.ok) { failedPage({ active: "", title: "Asset", back }, () => renderAssetFile(id, alive)); return; }
  const row = d.rows.find((r) => r.asset.id === id);
  if (!row) {
    deskPage({ active: "", title: "Asset not found", back }, [emptyState({ title: "This asset is not on the board.", text: "It may have been removed, or it belongs to a client this brokerage does not hold." })]);
    return;
  }
  const { asset, entity, client } = row;
  const list = await loadCoverageList(asset);
  if (!alive() || turn !== drawingAsset) return;
  const { mustHave, recommended } = analyzeAsset(asset, d.settings, entityPolicies(entity));
  const STATE = { "in-place": ["In place", "pill-success"], gap: ["Missing", "pill-danger"], suggested: ["Worth adding", "pill-info"] };
  const covers = [...mustHave, ...recommended];
  // Open work first, then what was decided.
  const mine = requestsFor(asset, entity, d.requests).sort((a, b) => Number(isPending(b.status)) - Number(isPending(a.status)));
  const role = getUser().role;

  deskPage({
    active: "", title: asset.name, back,
    sub: [client && client.name, ownName(row), assetMeta(asset.type).label].filter(Boolean).join(" · "),
    actions: [
      role === "broker" ? addPolicy(`asset=${asset.id}`) : null,
      el("a", { class: "btn", attrs: { href: `#/desk/packet/${asset.id}` }, text: "Submission packet" }),
      el("a", { class: "btn btn-primary", attrs: { href: `#/desk/finder?asset=${asset.id}` } }, [el("span", { text: "Find an underwriter" })]),
    ],
  }, [
    jointNote(row),
    el("div", { class: "grid d-two" }, [
      section("Cover", covers.length ? el("ul", { class: "d-list" }, covers.map((c) => el("li", {}, [
        el("div", {}, [el("b", { text: c.title }), el("span", { class: "card-sub", text: c.why })]), pill(...STATE[c.status]),
      ]))) : el("p", { text: "There is no cover checklist for this kind of asset." })),
      section("Details", [
        facts([["Insured value", dollars(asset.value)], ["Kind", asset.meta], ["Owned by", asset.coOwner && entity ? `${entity.name} and ${asset.coOwner.name}` : ""], ...placeRows(asset), ...answerRows(asset)]),
        (asset.facts || []).length ? el("ul", { class: "d-bullets" }, asset.facts.map((f) => el("li", { text: String(f) }))) : null,
      ]),
    ]),
    section("Policies", asset.policies.length ? dataTable([
      { label: "Policy", sort: (p) => p.line, cell: (p) => p.line },
      { label: "Insurer", sort: (p) => p.carrier, cell: (p) => p.carrier || "" },
      { label: "Number", cell: (p) => p.number || "" },
      { label: "Status", cell: (p) => policyPill(p) },
      { label: "Renews", sort: (p) => p.renewalInDays, cell: (p) => (renews(p) ? renewText : dayText)(p.renewalInDays) || "No date" },
      { label: "Premium", sort: (p) => p.premiumAmount, cell: (p) => formatPremium(p) },
      ...(role === "broker" && isListed(asset) ? [{ label: "Cover recorded", cell: (p) => rowLink(`#/desk/cover/${p.id}`, recordedText(p)) }] : []),
      ...(role === "broker" ? [{ label: "Edit", cell: (p) => el("div", { class: "d-rowacts" }, [
        change(p, "Edit", `#/desk/policy/${p.id}`), p.next || isNextTerm(p) ? null : change(p, "Renew", `#/desk/policy/${p.id}/renew`),
      ]) }] : []),
    ], asset.policies.flatMap(openTerms), "Policies") : el("p", { text: "No policies on file." }), { sub: listText(asset, entity, list) }),
    earlierTerms(asset, role),
    role === "broker" ? documentsSection(asset, () => (alive() ? renderAssetFile(id, alive) : null)) : null,
    !d.placed.ok ? section("Placements", el("p", { text: "These could not be loaded. Reload the page to try again." })) : d.placed.shared ? assetPlacements({ asset, placements: d.placed.placements, ...startsFrom(row) }) : null,
    el("section", {}, [
      el("h2", { class: "d-h2", text: "Requests" }),
      mine.length ? el("div", { class: "grid d-two" }, mine.map((r) => requestCard(r, { role, clientName: client && client.name, showStage: true, onMoved: () => renderAssetFile(id, alive) })))
        : el("p", { text: "The client has not asked for anything on this asset." }),
    ]),
  ]);
}

const change = (p, text, href) => el("a", { class: "row-open", attrs: { href, "aria-label": `${text} ${p.line || "policy"}${isNextTerm(p) ? ", next term" : ""}` }, text });
function earlierTerms({ policies }, role) {
  const past = policies.flatMap((p) => p.past);
  const ended = (p) => (cutShortBy(p) ? cutShortBy(p).effectiveInDays : p.renewalInDays);
  return past.length ? section("Earlier terms", dataTable([
    { label: "Policy", sort: (p) => p.line, cell: (p) => (role === "broker" ? rowLink(`#/desk/policy/${p.id}`, p.line || "Policy") : p.line) },
    { label: "Insurer", sort: (p) => p.carrier, cell: (p) => p.carrier || "" },
    { label: "Started", sort: (p) => p.effectiveInDays, cell: (p) => dayText(p.effectiveInDays) || "No date" },
    { label: "Ended", sort: ended, cell: (p) => dayText(ended(p)) || "No date" },
    { label: "Premium", sort: (p) => p.premiumAmount, cell: (p) => formatPremium(p) },
    { label: "Status", sort: (p) => p.status, cell: (p) => (wasCalledOff(p) ? "Did not go ahead" : policyStatusLabel(p)) },
  ], past, "Earlier terms")) : null;
}
const addPolicy = (about) => el("a", { class: "btn", attrs: { href: `#/desk/policy/new?${about}` } }, [el("span", { text: "Add a policy" })]);
function placeRows(asset) {
  const place = placeOf(asset);
  return place ? [["Address", place.address], ["Flood zone", floodText(place.flood).replace(/^Flood zone /, "")]] : [];
}

const recordedText = ({ terms, termsCheckedAt }) => (termsCheckedAt
  ? `${Object.keys(terms).length} recorded, checked ${dateOf(Date.parse(termsCheckedAt))}` : "Record cover");
// What the client's own page says for a kind of asset that has a list.
function listText(asset, entity, list) {
  if (!list || list.failed) return "";
  const { counts: c } = coverageDetails(asset, { ...list, around: entityPolicies(entity) });
  return `The client's coverage list shows ${c.carried} of ${c.total} covers carried and ${c.none} not on file.`;
}

const POLICY_PILL = { ok: ["In force", "pill-success"], warn: ["Renews soon", "pill-warning"], exp: ["Expired", "pill-expired"], pending: ["Not started", ""], nostatus: ["Status not on file", ""] };
function policyPill(p) {
  const kind = policyKind(p);
  if (kind === "pending" && isNextTerm(p)) return pill("Next term", "pill-info");
  if (kind === "ended") return pill(statusText(p.status), "pill-danger");
  if (kind === "unknown") return pill(statusText(p.status));
  return kind === null ? pill("No renewal date", "") : pill(...POLICY_PILL[kind]);
}

export async function renderClients(alive) {
  const d = await loadDesk();
  if (!alive()) return;
  if (!d.ok) { failedPage({ active: "clients", title: "Clients" }, () => renderClients(alive)); return; }
  const sub = "Who the brokerage looks after, with the ones missing cover first.";
  if (nobody(d)) { deskPage({ active: "clients", title: "Clients", sub }, [noClients("Clients", d.shared)]); return; }
  const st = viewState("clients", { query: "" });
  const all = clientSummaries(d.clients, d.rows);
  const results = el("div", { class: "d-results", attrs: { "aria-live": "polite" } });
  const draw = () => {
    const q = st.query.trim().toLowerCase();
    const shown = all.filter((c) => c.client.name.toLowerCase().includes(q));
    results.replaceChildren(shown.length ? dataTable([
      { label: "Client", sort: (c) => c.client.name, cell: (c) => rowLink(`#/desk/client/${c.client.id}`, c.client.name) },
      { label: "Assets", sort: (c) => c.assets, cell: (c) => String(c.assets) },
      { label: "Missing cover", sort: (c) => c.missing, cell: (c) => (c.missing ? pill(`${c.missing} asset${c.missing === 1 ? "" : "s"}`, "pill-danger") : pill("None", "pill-success")) },
      { label: "In underwriting", sort: (c) => c.working, cell: (c) => String(c.working) },
      { label: "Next renewal", sort: (c) => c.renewsInDays, cell: (c) => renewText(c.renewsInDays) || "No date" },
    ], shown, "Clients") : emptyState({ title: "No clients match your search.", action: { label: "Clear search", onClick: () => { st.query = ""; return renderClients(alive); } } }));
  };
  draw();
  deskPage({ active: "clients", title: "Clients", sub, actions: [newClient()] }, [
    unread(d),
    el("div", { class: "toolbar d-toolbar" }, [searchField("Search clients", st.query, (v) => { st.query = v; draw(); })]), results,
  ]);
}

// Who the client lets view their records, for the call that asks for a sign-in.
function viewersSection({ ok, available, grants }) {
  if (!available) return null;
  const open = grants.filter((g) => !g.ended);
  return section("People who can view", !ok ? el("p", { text: "This list couldn't be loaded. Reload the page to try again." })
    : open.length ? dataTable([
      { label: "Name", sort: (g) => g.name, cell: (g) => g.name },
      { label: "Who they are", sort: (g) => relationLabel(g.relation), cell: (g) => relationLabel(g.relation) },
      { label: "Signs in as", cell: (g) => g.email },
      { label: "Added", sort: (g) => g.since, cell: (g) => dateOf(g.since) },
      { label: "Last opened", sort: (g) => g.opened, cell: (g) => (g.opened ? dateOf(g.opened) : pill("Not opened yet", "pill-warning")) },
    ], open, "People who can view") : el("p", { text: "Nobody. The client can add a spouse, accountant or adviser on their Account page." }),
  { sub: "Read only, chosen by the client. Someone who has not opened it may still need a login set up for that address." });
}

// Whether the client has signed in, and their invitation until they have.
function signInSection(client, login, redraw) {
  if (login && login.failed) return section("Sign-in", el("p", { text: "This could not be loaded. Reload the page to try again." }));
  const now = signInStatus(login, dateOf);
  if (!now) return null;
  const send = now.send ? el("button", { class: "btn", attrs: { type: "button" }, text: now.send }) : null;
  const row = el("div", { class: "d-signin" }, [pill(now.text, now.cls), el("span", { text: login.email }), send]);
  if (send) {
    send.addEventListener("click", async () => {
      window.House.message(send, "");
      const done = setButtonBusy(send, "Sending…");
      const res = await inviteClient({ clientId: client.id });
      done();
      if (!res.ok || !res.invited) { window.House.message(send, res.ok ? sentText(res) : refusalText(res.reason), { after: row }); return; }
      window.House.toast(sentText(res));
      redraw();
    });
  }
  return section("Sign-in", row);
}

export async function renderClient(id, alive) {
  const [d, people, login] = await Promise.all([loadDesk(), loadGrants(id), loadClientLogin(id)]);
  if (!alive()) return;
  const back = { href: "#/desk/clients", label: "Clients" };
  if (!d.ok) { failedPage({ active: "clients", title: "Client", back }, () => renderClient(id, alive)); return; }
  const client = d.clients.find((c) => c.id === id);
  if (!client) { deskPage({ active: "clients", title: "Client not found", back }, [emptyState({ title: "This client is not on your list." })]); return; }
  const rows = d.rows.filter((r) => r.client && r.client.id === id);
  deskPage({ active: "clients", title: client.name, sub: `${rows.length} asset${rows.length === 1 ? "" : "s"}, most urgent first.`, back, actions: [
    login ? el("a", { class: "btn", attrs: { href: `#/desk/client/${id}/edit` } }, [el("span", { text: "Edit client" })]) : null, addPolicy(`client=${id}`),
  ] }, [
    unread(d),
    rows.length ? boardTable(rows, { withClient: false }) : emptyState({ title: "No assets yet.", text: "The client can add them, or you can with Add a policy." }),
    signInSection(client, login, () => { if (alive()) renderClient(id, alive); }),
    viewersSection(people),
  ].filter(Boolean));
}
