// desk/views/placements.js — where each asset has been sent for cover: the list of
// placements, one placement with its underwriters side by side, and the parts of it
// other desk pages show (an asset's placements, the finder's button, the pipeline's
// two views).
import { el } from "../../dom.js";
import { go } from "../../main.js";
import {
  addPlacementLine, authEpoch, closePlacement, endWaitingLines, findAsset, loadClients, loadDirectory, loadPlacements, refreshData,
  removePlaced, savePlacementLine, sendMessage, showQuotes, startPlacement,
} from "../../supabase.js";
import { assetState } from "../../keep/logic/coverage-details.js";
import { policyStatusLabel } from "../../keep/logic/policies.js";
import { openTerms } from "../../keep/logic/terms.js";
import { answersOf } from "../../keep/logic/underwriting.js";
import { dialogField, formDialog } from "../../keep/views/dialogs.js";
import { RISK_TYPES, directoryRows, findMarkets } from "../logic/markets.js";
import { approvalIn, writingIn } from "../logic/territory.js";
import {
  LIMITS, WAITING, agoText, answerDay, asks, candidates, coverError, hasAnswer, isBound, isDone, isExpired, isLive, leadingQuote, lineRow, placementStage, policyHref, premiumText, stageChoices, stageOf, stageRank,
  suggestCover, tallyText, yearlyPremium,
} from "../logic/placements.js";
import { setButtonBusy } from "../../keep/views/shell.js";
import { dataTable, dateOf, deskPage, emptyState, leaveTo, loadFailed, pill, rowLink, searchField, section, viewState } from "./shell.js";

const LIST = "#/desk/placements";
const hrefOf = (p) => `#/desk/placement/${p.id}`;
const OFFLINE = "That was not saved. Check your connection and try again.";
const notAdded = (res) => (res.closed ? "This placement was closed. Reload the page to see it as it is now." : res.gone ? "This placement was removed. Reload the page to start another." : res.missing ? "They are no longer on your list. Reload the page to see who is." : OFFLINE);
// A failed add is said beside its control, or in a toast once the page has moved on.
const sayNotAdded = (control, res, after, name) => {
  if (after.isConnected) window.House.message(control, notAdded(res), { after });
  else window.House.toast(`${name} was not added. ${notAdded(res)}`, { error: true });
};
const TAKEN = "This asset already has an open placement for this cover.";
const STALE = "This has changed since you opened it. Showing the latest.";
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-"); };
const dayOf = (iso) => (iso ? dateOf(Date.parse(`${iso}T00:00:00`)) : "");
const sub = (text, cls = "") => (text ? el("div", { class: `card-sub ${cls}`.trim(), text }) : null);
// What was typed on several lines is shown on them.
const typed = (text) => el("div", { class: "d-typed", text });

function stageCell(p) {
  const s = placementStage(p);
  return el("div", {}, [pill(p.closedAt ? `Closed, ${s.label.toLowerCase()}` : s.label, s.pill), sub(!p.closedAt && s.since ? agoText(s.since) : "")]);
}

// The pipeline's two views, as links: each is its own page.
export function pipelineViews(current) {
  return el("nav", { class: "d-views", attrs: { "aria-label": "Pipeline view" } }, [["pipeline", "Requests"], ["placements", "Placements"]].map(([key, label]) =>
    el("a", { attrs: { href: `#/desk/${key}`, ...(key === current ? { "aria-current": "page" } : {}) }, text: label })));
}

// ── Every placement ──────────────────────────────────────────────────────────
function placementTable(list, names, label) {
  return dataTable([
    ...(names ? [{ label: "Asset", sort: (p) => p.assetName, cell: (p) => el("div", {}, [rowLink(hrefOf(p), p.assetName), sub(names.get(p.owner))]) }] : []),
    { label: "Cover", sort: (p) => p.cover, cell: (p) => (names ? p.cover : rowLink(hrefOf(p), p.cover)) },
    { label: "Stage", sort: (p) => stageRank(placementStage(p).key), cell: stageCell },
    { label: "Underwriters", cell: (p) => tallyText(p.lines) || "None yet" },
    { label: "Best price", sort: (p) => { const q = leadingQuote(p.lines, today()); return q && yearlyPremium(q); }, cell: (p) => { const q = leadingQuote(p.lines, today()); return q ? el("div", {}, [el("div", { text: premiumText(q) }), sub(q.company)]) : ""; } },
  ], list, label);
}

export async function renderPlacements(alive) {
  const [res, { clients }] = await Promise.all([loadPlacements(), loadClients()]);
  if (!alive()) return;
  const frame = { active: "pipeline", title: "Placements", sub: "Where each asset has been sent for cover, and what each underwriter said.", actions: [pipelineViews("placements")] };
  if (!res.ok) { deskPage(frame, [loadFailed(() => renderPlacements(alive))]); return; }
  if (!res.shared) { deskPage(frame, [emptyState({ title: "Placements are not set up yet.", text: "They appear here once the database can keep them." })]); return; }
  const names = new Map(clients.map((c) => [c.id, c.name]));
  const st = viewState("placements", { query: "" });
  const results = el("div", { class: "d-results", attrs: { "aria-live": "polite" } });
  const draw = () => {
    const q = st.query.trim().toLowerCase();
    const shown = res.placements.filter((p) => [p.assetName, p.cover, names.get(p.owner), ...p.lines.flatMap((l) => [l.name, l.company])].some((s) => String(s || "").toLowerCase().includes(q)));
    const open = shown.filter((p) => !p.closedAt), closed = shown.filter((p) => p.closedAt);
    results.replaceChildren(...[
      open.length ? placementTable(open, names, "Open placements")
        : emptyState(q ? { title: "No open placements match.", action: { label: "Clear search", onClick: () => { st.query = ""; return renderPlacements(alive); } } }
          : { title: "Nothing is out with an underwriter.", text: "Open an asset on the Coverage page and choose Start a placement." }),
      closed.length ? el("details", { class: "d-ruled" }, [el("summary", { text: `Closed (${closed.length})` }), placementTable(closed, names, "Closed placements")]) : null,
    ].filter(Boolean));
  };
  draw();
  deskPage(frame, [res.placements.length ? el("div", { class: "toolbar d-toolbar" }, [searchField("Search placements", st.query, (v) => { st.query = v; draw(); })]) : null, results]);
}

// What a new placement starts from: the cover this asset is missing, and the client's
// own request if one is open. `row` is the asset's coverageRow.
export const startsFrom = (row) => ({ missing: row.missing, requestId: row.work ? row.work.id : null });

// ── On an asset's own page ───────────────────────────────────────────────────
// Asks what is being placed, opens the placement and goes to it.
async function start({ asset, open, missing, requestId, opener }) {
  const login = authEpoch();
  const cover = el("input", { attrs: { type: "text", maxlength: String(LIMITS.cover), value: suggestCover({ missing, asset, open }), autocomplete: "off" } });
  let made = null;
  await formDialog({
    title: "Start a placement", submit: "Start", opener,
    body: [dialogField("Cover to place", cover, { required: true })],
    save: async () => {
      const problem = coverError(cover.value);
      if (problem) { cover.focus(); return problem; }
      if (authEpoch() !== login) return OFFLINE;
      const res = await startPlacement({ assetId: asset.id, requestId, cover: cover.value.trim() });
      made = res.row || null;
      return res.ok ? "" : res.taken ? `${TAKEN} Reload the page to see it, and close it to start another.` : res.missing ? "The asset or its request was removed. Reload the page." : OFFLINE;
    },
  });
  return made;
}

export function assetPlacements({ asset, placements, missing, requestId }) {
  const mine = placements.filter((p) => p.assetId === asset.id).sort((a, b) => Number(Boolean(a.closedAt)) - Number(Boolean(b.closedAt)));
  const btn = el("button", { class: "btn", attrs: { type: "button" }, text: "Start a placement" });
  btn.addEventListener("click", async () => {
    const made = await start({ asset, open: mine.filter((p) => !p.closedAt), missing, requestId, opener: btn });
    if (made) go(hrefOf(made));
  });
  return section("Placements", [mine.length ? placementTable(mine, null, "Placements") : el("p", { text: "Not sent to any underwriter yet." }), el("div", { class: "d-req__acts" }, [btn])]);
}

// An asset's open placements, and the one the finder is working on: `chosen`, or the only one.
function placingNow({ asset, placements, chosen }) {
  const open = placements.filter((p) => p.assetId === asset.id && !p.closedAt);
  // One that is over but not closed yet takes nobody new, unless the finder was opened from it.
  const live = open.filter((p) => !isDone(p));
  const target = open.find((p) => p.id === chosen) || (live.length === 1 ? live[0] : null);
  return { open, target, into: target ? [target] : live };
}
const isOnFor = (underwriter) => (p) => p.lines.some((l) => l.underwriterId === underwriter.id);
// The packet for one match, for the cover being placed with them where that is known.
export function packetLink({ asset, underwriter, placements, chosen }) {
  const { into, target } = placingNow({ asset, placements, chosen });
  const on = into.filter(isOnFor(underwriter));
  const p = target || (on.length === 1 ? on[0] : null);
  return el("a", { class: "link-action", attrs: { href: packetHref(asset, underwriter.id, p && p.cover), "aria-label": `Submission packet for ${underwriter.name}` }, text: "Submission packet" });
}

// ── The finder's button on a match, when it was opened from an asset ─────────
// `placements` is the page's own list, kept up to date here; `redraw(id)` shows every
// match again, since a placement started on one is where the next should go.
export function placeButton({ asset, underwriter, placements, chosen, redraw, missing, requestId }) {
  const { open, into, target } = placingNow({ asset, placements, chosen });
  const isOn = isOnFor(underwriter);
  const free = into.filter((p) => !isOn(p));
  const host = el("div", { class: "d-req__acts", attrs: { "data-place": underwriter.id } },
    (target ? [target] : open).filter(isOn).map((p) => el("a", { class: "link-action", attrs: { href: hrefOf(p) }, text: `On the ${p.cover} placement` })));
  if (into.length && !free.length) return host;
  const btn = el("button", { class: "btn", attrs: { type: "button" }, text: free.length === 1 ? `Add to ${free[0].cover}` : "Add to a placement" });
  btn.addEventListener("click", async () => {
    window.House.message(btn, "");
    let p = free.length === 1 ? free[0] : await choose({ asset, open, free, opener: btn, missing, requestId });
    if (!p) return;
    const started = !open.includes(p);
    if (started) { p = { id: p.id, cover: p.cover, assetId: asset.id, closedAt: null, lines: [] }; placements.push(p); }
    const done = window.House.busy(btn, "Adding…");
    const res = await addPlacementLine(p.id, underwriter.id);
    if (!res.ok && !res.taken) {
      if (started) { redraw(underwriter.id); window.House.toast(`The ${p.cover} placement was started, but ${underwriter.name} was not added. Try again.`, { error: true }); return; }
      done(); sayNotAdded(btn, res, host, underwriter.name);
      return;
    }
    p.lines.push({ underwriterId: underwriter.id, stage: "ready" });
    window.House.toast(`${underwriter.name} is on the ${p.cover} placement.`);
    redraw(underwriter.id);
  });
  host.append(btn);
  return host;
}
async function choose({ asset, open, free, opener, missing, requestId }) {
  if (!free.length) return start({ asset, open, opener, missing, requestId });
  const pick = el("select", {}, free.map((p) => el("option", { attrs: { value: p.id }, text: p.cover })));
  const yes = await formDialog({ title: "Which placement?", submit: "Add", opener, body: [dialogField("Cover being placed", pick)], save: async () => "" });
  return yes ? free.find((p) => p.id === pick.value) : null;
}

// ── One placement: its underwriters side by side ─────────────────────────────
const input = (attrs, value) => { const i = el(attrs.rows ? "textarea" : "input", { attrs: { autocomplete: "off", ...attrs } }); i.value = value ?? ""; return i; };

// The client sees its "With client" quotes, and can choose among them until one is bound.
const canSee = (p) => Boolean(p.assetId) && !p.closedAt;
const canStillChoose = (p) => canSee(p) && !p.lines.some(isBound);

// What the client reads for 30 days once the one they chose is taken back.
const TOLD = "Their page will say that it is no longer available and that you will be in touch.";

// Moves a line to a stage and asks only what that stage needs.
async function updateLine({ line, placement, opener }) {
  const login = authEpoch();
  const waiting = placement.lines.filter((l) => l.id !== line.id && WAITING.includes(l.stage));
  const f = {
    stage: el("select", {}, stageChoices(line).map((k) => el("option", { attrs: { value: k }, text: stageOf(k).label }))),
    sentOn: input({ type: "date", max: today() }, line.sentOn || today()),
    answeredOn: input({ type: "date", max: today() }, answerDay(line, line.stage, today())),
    premium: input({ type: "text", inputmode: "decimal", placeholder: "4,200" }, line.premium == null ? "" : line.premium.toLocaleString("en-US")),
    period: el("select", {}, [["yr", "A year"], ["mo", "A month"]].map(([v, t]) => el("option", { attrs: { value: v }, text: t }))),
    limits: input({ rows: "2", placeholder: "Dwelling: $1,850,000\nLiability: $500,000", maxlength: String(LIMITS.limits) }, line.limits),
    deductible: input({ type: "text", placeholder: "Hurricane: 2%; all other: $5,000", maxlength: String(LIMITS.deductible) }, line.deductible),
    leavesOut: input({ rows: "2", maxlength: String(LIMITS.leavesOut) }, line.leavesOut),
    validUntil: input({ type: "date" }, line.validUntil),
    reason: input({ rows: "2", maxlength: String(LIMITS.reason) }, line.reason),
    note: input({ rows: "2", maxlength: String(LIMITS.note) }, line.note),
  };
  f.stage.value = line.stage; f.period.value = line.period;
  const LABEL = { sentOn: "Sent on", answeredOn: "Answered on", premium: "Premium (US dollars)", period: "For", limits: "Limits", deductible: "Deductible", leavesOut: "What it leaves out", validUntil: "Quote good until", reason: "Reason" };
  const REQUIRED = ["sentOn", "premium"];
  const fields = Object.fromEntries(Object.keys(LABEL).map((k) => [k, dialogField(LABEL[k], f[k], { required: REQUIRED.includes(k) })]));
  const others = el("input", { class: "checkbox", attrs: { type: "checkbox" } });
  // Ticked on the way in only: a bound line edited later must not end what was left open.
  others.checked = !isBound(line);
  const othersRow = el("label", { class: "d-check" }, [others, el("span", { text: waiting.length === 1 ? "Mark the other underwriter still waiting as not taken" : `Mark the other ${waiting.length} still waiting as not taken` })]);
  const cleared = el("p", { class: "card-sub", text: "Saving as Sent clears what they answered before." });
  const seen = el("p", { class: "card-sub" });
  const theirPick = placement.choice?.lineId === line.id;
  const show = () => {
    const stage = f.stage.value, takenBack = theirPick && canStillChoose(placement) && stage !== line.stage && stage !== "offered" && !isBound({ stage });
    seen.hidden = !canSee(placement) || !(takenBack || stage === "offered");
    seen.textContent = takenBack ? `The client chose this quote. ${TOLD}`
      : "The client sees this quote in their account, as you save it.";
    cleared.hidden = !(f.stage.value === "sent" && line.stage !== "sent" && hasAnswer(line));
    const wanted = asks(f.stage.value);
    for (const [k, node] of Object.entries(fields)) node.hidden = !wanted.includes(k);
    othersRow.hidden = !(waiting.length && isBound({ stage: f.stage.value }));
  };
  // A stage starts from its own day and reason until something is typed there.
  let dated = false, said = false;
  f.answeredOn.addEventListener("input", () => { dated = true; });
  f.reason.addEventListener("input", () => { said = true; });
  f.stage.addEventListener("change", () => {
    if (!dated) f.answeredOn.value = answerDay(line, f.stage.value, today());
    if (!said) f.reason.value = f.stage.value === line.stage ? line.reason : "";
    show();
  });
  show();
  let after = "", stale = false, partly = false;
  const saved = await formDialog({
    title: line.name, intro: line.company, submit: "Save", opener,
    body: [dialogField("Stage", f.stage), cleared, seen, el("div", { class: "d-formgrid d-quote" }, Object.values(fields)), othersRow, dialogField("Note, for the brokerage only", f.note)],
    save: async () => {
      // A date with a part missing reads as empty, and must not clear the one on file.
      const half = asks(f.stage.value).find((k) => f[k].validity.badInput);
      if (half) { f[half].focus(); return "Finish the date, or clear all of it."; }
      const v = lineRow(Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value])), line, today());
      if (!v.ok) { f[v.field].focus(); return v.error; }
      if (authEpoch() !== login) return OFFLINE;
      const res = await savePlacementLine(v.row, line);
      // Someone else's change, or an earlier save of this form whose answer was lost: the typing
      // stays to copy, and closing shows the line as it is now.
      if (res.stale) { stale = true; return `Not saved: this line has changed since you opened it.${!othersRow.hidden && others.checked ? " The others were not changed." : ""} Cancel to see it as it is now.`; }
      if (!res.ok) return OFFLINE;
      after = `${line.name}: ${stageOf(v.row.stage).label.toLowerCase()}.`;
      if (!othersRow.hidden && others.checked && !(await endWaitingLines(waiting)).ok) { partly = true; after = `${line.name} was saved. Not every other line could be marked as not taken. Check each of them.`; }
      return "";
    },
  });
  if (saved) window.House.toast(after, { error: partly });
  return saved || stale;
}

// Shows the client every quote ticked, side by side in their account. With a request
// behind the placement they are also told there, which emails them as any reply does.
async function showToClient({ p, quoted, opener }) {
  const login = authEpoch();
  const boxes = quoted.map((l) => { const b = el("input", { class: "checkbox", attrs: { type: "checkbox" } }); b.checked = true; return b; });
  const tell = el("input", { class: "checkbox", attrs: { type: "checkbox" } });
  tell.checked = Boolean(p.requestId);
  const tick = (box, text) => el("label", { class: "d-check" }, [box, el("span", { text })]);
  let after = "";
  const saved = await formDialog({
    title: "Show quotes to the client", submit: "Show", opener,
    intro: "They see the company, premium, limits, deductible, what it leaves out and the date it is good until. They never see the underwriter, your notes or who declined.",
    body: [...quoted.map((l, i) => tick(boxes[i], `${l.company}, ${premiumText(l)}`)), p.requestId ? tick(tell, "Tell them in their request, which also emails them") : null],
    save: async () => {
      const picked = quoted.filter((l, i) => boxes[i].checked);
      if (!picked.length) return "Choose at least one quote.";
      if (authEpoch() !== login) return OFFLINE;
      const res = await showQuotes(p.id, picked);
      if (!res.ok) return OFFLINE;
      if (!res.shown) { after = STALE; return ""; }
      after = `The client can now compare ${res.shown === 1 ? "this quote" : `these ${res.shown} quotes`}.`;
      if (res.shown < picked.length) after += " The rest have changed since you opened this, so they were not shown.";
      if (tell.checked && !(await sendMessage(p.requestId, { body: `Your ${p.cover} ${res.shown === 1 ? "quote" : "quotes"} for ${p.assetName} can be compared in your account, on this request's page.`, epoch: login })).ok) {
        after += " The message about it was not sent.";
      }
      return "";
    },
  });
  if (saved) window.House.toast(after);
  return saved;
}

// Under the line the client asked for.
function chosenNote(p, l) {
  if (!p.choice || p.choice.lineId !== l.id) return null;
  const since = p.choice.changed ? ` at ${premiumText(p.choice)}. The terms have changed since.` : isExpired(l, today()) ? ". It is past its date." : "";
  return el("div", { class: "card-sub d-chose", text: `Client chose it ${dateOf(p.choice.at)}${since}` });
}

// The submission packet for one underwriter, asking for `cover`.
export const packetHref = (asset, underwriterId, cover) => `#/desk/packet/${asset.id}?${new URLSearchParams({ to: underwriterId, ...(cover ? { cover } : {}) })}`;
// While there is still something to send them.
const TO_SEND = ["ready", "sent", "details"];

// `asset` is null once the client has deleted it: there is then nothing to file a policy under.
function linesTable({ p, asset, directory, redraw }) {
  const act = (l) => {
    const btn = el("button", { class: "btn", attrs: { type: "button", "aria-label": `Update ${l.name}`, "data-line": l.id }, text: "Update" });
    btn.addEventListener("click", async () => { if (await updateLine({ line: l, placement: p, opener: btn })) { setButtonBusy(btn, "Updating…"); redraw(`[data-line="${l.id}"]`); } });
    const drop = l.sentOn ? null : el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": `Remove ${l.name}`, title: "Remove" } }, [window.House.icon("x")]);
    if (drop) {
      drop.addEventListener("click", async () => {
        if (l.note && !(await window.House.confirm({ title: `Remove ${l.name}?`, body: "Your note about them goes too. This cannot be undone.", confirm: "Remove", kind: "danger", opener: drop }))) return;
        const done = setButtonBusy(drop, "Removing…");
        const res = await removePlaced("placement_lines", l.id);
        if (res.ok) redraw("#d-add"); else { done(); window.House.toast("That was not removed. Reload the page and try again.", { error: true }); }
      });
    }
    const file = asset && l.stage === "bound" ? el("a", { class: "btn d-file", attrs: { href: policyHref(p, l, asset.type, directory.companies), "aria-label": `File policy, ${l.name}` }, text: "File policy" }) : null;
    const packet = asset && !p.closedAt && l.underwriterId && TO_SEND.includes(l.stage)
      ? el("a", { class: "btn", attrs: { href: packetHref(asset, l.underwriterId, p.cover), "aria-label": `Submission packet for ${l.name}` }, text: "Packet" }) : null;
    return el("div", { class: "row-actions" }, [btn, packet, file, drop]);
  };
  const name = (l) => (l.underwriterId ? rowLink(`#/desk/underwriter/${l.underwriterId}`, l.name) : el("b", { text: l.name }));
  return dataTable([
    { label: "Underwriter", sort: (l) => l.name, cell: (l) => el("div", {}, [name(l), sub(l.company === l.name ? "" : l.company), l.surplus ? el("span", { class: "tag", text: "Surplus lines" }) : null, sub(l.note, "d-typed")]) },
    { label: "Stage", sort: (l) => stageRank(l.stage), cell: (l) => el("div", {}, [pill(stageOf(l.stage).label, stageOf(l.stage).pill), !isLive(l) && l.reason ? sub(l.reason, "d-typed") : sub(agoText(l.stageAt)), chosenNote(p, l)]) },
    { label: "", cell: act },
    { label: "Premium", sort: yearlyPremium, cell: (l) => el("div", { class: "d-nowrap" }, [el("div", { text: premiumText(l) }), sub(l.validUntil && ["quoted", "offered"].includes(l.stage) ? `${isExpired(l, today()) ? "Expired" : "Until"} ${dayOf(l.validUntil)}` : "")]) },
    { label: "Limits", cell: (l) => typed(l.limits) },
    { label: "Deductible", cell: (l) => l.deductible },
    { label: "Leaves out", cell: (l) => typed(l.leavesOut) },
    { label: "Sent", sort: (l) => l.sentOn, cell: (l) => el("span", { class: "d-nowrap", text: dayOf(l.sentOn) }) },
  ], p.lines, "Underwriters approached");
}

// What a menu of the brokerage's own list holds: those who write this asset in its state
// first, leaving out whoever has one of `lines`.
export function underwriterOptions({ asset, directory, lines = [], blank }) {
  // Without the asset or its state there is nothing to match on, so nobody is called likely.
  const { values, traits } = asset ? answersOf(asset) : { values: {}, traits: [] };
  const state = asset ? values.state || assetState(asset) : "";
  const type = asset && RISK_TYPES.includes(asset.type) ? asset.type : "other";
  const { matches } = state ? findMarkets(writingIn(directory, state), { type, value: asset.value, state, traits }) : { matches: [] };
  // Everyone is named with their approval in that state too.
  const everyone = directoryRows({ ...directory, companies: directory.companies.map((c) => approvalIn(c, state)) });
  const { fits, others } = candidates(matches, everyone, lines);
  const options = (list) => list.map(([v, t]) => el("option", { attrs: { value: v }, text: t }));
  return [
    el("option", { attrs: { value: "" }, text: blank }),
    fits.length ? el("optgroup", { attrs: { label: "Likely to take it, best first" } }, options(fits)) : null,
    others.length ? el("optgroup", { attrs: { label: fits.length ? "Others on your list" : "Your list" } }, options(others)) : null,
  ];
}

// Adds one of them to a placement.
function addForm({ p, asset, directory, redraw }) {
  if (!directory.ok) return el("p", { text: "Your underwriter list could not be loaded. Reload the page to add someone." });
  if (!directory.underwriters.length) return el("p", {}, [el("a", { attrs: { href: "#/desk/underwriter/new" }, text: "Add your underwriters" }), el("span", { text: " to the list first." })]);
  const pick = el("select", { class: "input", attrs: { id: "d-add" } }, underwriterOptions({ asset, directory, lines: p.lines, blank: "Choose an underwriter" }));
  const add = el("button", { class: "btn btn-primary", attrs: { type: "submit" }, text: "Add" });
  const form = el("form", { class: "d-addline" }, [el("div", { class: "field" }, [el("label", { class: "label", attrs: { for: "d-add" }, text: "Add an underwriter" }), pick]), add]);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (add.disabled) return;
    window.House.message(pick, pick.value ? "" : "Choose who to add.", { after: form });
    if (!pick.value) { pick.focus(); return; }
    const done = window.House.busy(add, "Adding…");
    const res = await addPlacementLine(p.id, pick.value);
    if (res.ok || res.taken) { redraw("#d-add"); return; }
    done();
    sayNotAdded(pick, res, form, pick.selectedOptions[0].text);
  });
  return form;
}

// Nothing on file says which quote a policy came from, so once a line is bound the asset's
// policies are all named, a next term too, and the broker sees whether it is filed already.
function onFile(p, asset) {
  if (!asset || !p.lines.some(isBound)) return null;
  const named = (asset.policies || []).flatMap(openTerms).map((x) => [x.line, x.carrier, x.effectiveDate && `from ${dayOf(x.effectiveDate)}`, policyStatusLabel(x).toLowerCase()].filter(Boolean).join(", "));
  return el("p", { class: "card-sub", text: `Policies on file for this asset: ${named.join("; ") || "none"}.` });
}

let drawing = 0; // two quick changes: only the later read lands
export async function renderPlacement(id, alive) {
  const turn = ++drawing;
  const [res, { clients }, directory, tree] = await Promise.all([loadPlacements(), loadClients(), loadDirectory(), refreshData()]);
  if (!alive() || turn !== drawing) return;
  const frame = { active: "pipeline", title: "Placement", back: { href: LIST, label: "Placements" } };
  // A save that ends after the broker has moved on must not count as the newest draw.
  // `next`: the control to go on from, since the one just used is drawn anew.
  const redraw = async (next) => {
    if (!alive()) return;
    const at = window.scrollY;
    await renderPlacement(id, alive);
    if (!alive() || !next) return;
    window.scrollTo(0, at);
    (document.querySelector(next) || document.querySelector("#d-close"))?.focus({ preventScroll: true });
  };
  if (!res.ok || !tree.ok) { deskPage(frame, [loadFailed(() => redraw())]); return; }
  const p = res.placements.find((x) => x.id === id);
  if (!p) { deskPage({ ...frame, title: "Placement not found" }, [emptyState({ title: "This placement is not on file.", text: "It may have been removed, or its client is no longer with this brokerage." })]); return; }
  const found = p.assetId ? findAsset(p.assetId) : null;
  const asset = found && found.asset;
  const client = clients.find((c) => c.id === p.owner);
  const sent = p.lines.some((l) => l.sentOn);

  const change = (btn, busy, run, said, ask) => btn.addEventListener("click", async () => {
    if (ask && !(await window.House.confirm({ ...ask, opener: btn }))) return;
    const done = window.House.busy(btn, busy);
    const out = await run();
    if (out.ok || out.stale) { window.House.toast(out.ok ? said : STALE); redraw("#d-close"); return; }
    done();
    window.House.toast(out.taken ? `${TAKEN} Close that one first.` : OFFLINE, { error: true });
  });
  const theirs = canStillChoose(p) && p.choice && p.lines.find((l) => l.id === p.choice.lineId && l.stage === "offered");
  const closeBtn = el("button", { class: "btn", attrs: { type: "button", id: "d-close" }, text: p.closedAt ? "Reopen" : "Close placement" });
  change(closeBtn, "Saving…", () => closePlacement(p, !p.closedAt), p.closedAt ? "Placement reopened." : "Placement closed.",
    theirs && { title: "Close this placement?", body: `The client chose ${theirs.company}. ${TOLD}`, confirm: "Close placement" });
  const removeBtn = sent ? null : el("button", { class: "btn", attrs: { type: "button" }, text: "Remove" });
  if (removeBtn) {
    removeBtn.addEventListener("click", async () => {
      if (!(await window.House.confirm({ title: `Remove the ${p.cover} placement?`, body: p.lines.length ? "Nothing has been sent yet. The underwriters added to it go too, with their notes. This cannot be undone." : "This cannot be undone.", confirm: "Remove", kind: "danger", opener: removeBtn }))) return;
      const done = window.House.busy(removeBtn, "Removing…");
      const out = await removePlaced("placements", p.id);
      done();
      if (out.ok) { window.House.toast("Placement removed."); if (alive()) leaveTo(LIST); } else window.House.toast("That was not removed. Reload the page and try again.", { error: true });
    });
  }

  const quoted = res.canShow && canStillChoose(p) ? p.lines.filter((l) => l.stage === "quoted" && !isExpired(l, today())) : [];
  const showBtn = quoted.length ? el("button", { class: "btn btn-primary", attrs: { type: "button", id: "d-show" }, text: "Show quotes to client" }) : null;
  if (showBtn) showBtn.addEventListener("click", async () => { if (await showToClient({ p, quoted, opener: showBtn })) { setButtonBusy(showBtn, "Updating…"); redraw("#d-show"); } });

  deskPage({
    ...frame, title: p.cover, sub: [p.assetName, client && client.name, `opened ${dateOf(p.openedAt)}`].filter(Boolean).join(" · "),
    actions: [asset ? el("a", { class: "btn", attrs: { href: `#/desk/asset/${asset.id}` }, text: "Open the asset" }) : null,
      asset && !p.closedAt ? el("a", { class: "btn", attrs: { href: `#/desk/finder?asset=${asset.id}&placement=${p.id}` }, text: "Market finder" }) : null, removeBtn, closeBtn].filter(Boolean),
  }, [
    el("p", { class: "d-stageline" }, [stageCell(p), el("span", { class: "card-sub", text: tallyText(p.lines) }), showBtn]),
    onFile(p, asset),
    p.lines.length ? linesTable({ p, asset, directory, redraw }) : emptyState({ title: "Nobody approached yet.", text: "Add the underwriters you want a quote from." }),
    p.closedAt ? null : addForm({ p, asset, directory, redraw }),
  ]);
}
