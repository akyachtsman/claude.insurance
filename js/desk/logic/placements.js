// desk/logic/placements.js — a placement is one search for cover on one asset, with
// a line for each underwriter approached. Database rows ↔ the shape the pages use,
// where each stands, and what a broker typed → the row to save.
// Pure (placements.test.mjs).
import { money } from "./directory.js";
import { networkInfo } from "./markets.js";
import { isoDay } from "../../keep/logic/days.js";
import { quotedPremium } from "../../keep/logic/format.js";
import { OTHER, lineOptions } from "./policy-form.js";

// In order: a placement stands where its furthest line does. The database holds the
// same keys (placement_lines.stage).
export const STAGES = {
  ready: { label: "To send", pill: "" },
  sent: { label: "Sent", pill: "pill-info" },
  details: { label: "Wants details", pill: "pill-warning" },
  quoted: { label: "Quoted", pill: "pill-info" },
  offered: { label: "With client", pill: "pill-info" },
  bound: { label: "Bound", pill: "pill-success" },
  issued: { label: "Policy issued", pill: "pill-success" },
  declined: { label: "Declined", pill: "pill-danger" },
  not_taken: { label: "Not taken", pill: "" },
};
const KEYS = Object.keys(STAGES);
const ENDED = ["declined", "not_taken"];
const PRICED = ["quoted", "offered", "bound", "issued"];
// Sent and still waiting on somebody: what a bound line leaves behind.
export const WAITING = ["sent", "details", "quoted", "offered"];
export const stageOf = (key) => (Object.hasOwn(STAGES, key) ? STAGES[key] : { label: "", pill: "" });
export const isLive = (line) => !ENDED.includes(line.stage);
export const isBound = (line) => ["bound", "issued"].includes(line.stage);

export function lineFrom(row) {
  return {
    id: row.id, underwriterId: row.underwriter_id, name: row.underwriter_name, company: row.company_name, surplus: row.market === "surplus",
    stage: row.stage, stageAt: Date.parse(row.stage_at), sentOn: row.sent_on || "", answeredOn: row.answered_on || "",
    premium: row.premium == null ? null : Number(row.premium), period: row.premium_period, limits: row.limits, deductible: row.deductible,
    leavesOut: row.leaves_out, validUntil: row.valid_until || "", reason: row.reason, note: row.note, seen: row.updated_at,
  };
}
// `choiceRows` (public.quote_choices) oldest first: the newest of a placement is what the
// client wants now, with the premium they agreed to. `changed`: the terms are others since.
function choiceFrom(row, choiceRows, lines) {
  const c = choiceRows.filter((r) => r.placement_id === row.id).at(-1);
  const line = c && lines.find((l) => l.id === c.line_id);
  if (!line) return null;
  const then = { premium: Number(c.premium), period: c.premium_period, limits: c.limits, deductible: c.deductible, leavesOut: c.leaves_out, validUntil: c.valid_until || "" };
  return { lineId: line.id, at: Date.parse(c.chosen_at), premium: then.premium, period: then.period, changed: c.cover !== row.cover || Object.keys(then).some((k) => then[k] !== line[k]) };
}
export function placementsFrom(rows, lineRows, choiceRows = []) {
  const lines = new Map(rows.map((r) => [r.id, []]));
  for (const l of lineRows) if (lines.has(l.placement_id)) lines.get(l.placement_id).push(lineFrom(l));
  return rows.map((r) => ({
    id: r.id, owner: r.owner, assetId: r.asset_id, assetName: r.asset_name, requestId: r.request_id, cover: r.cover, note: r.note,
    openedAt: Date.parse(r.created_at), closedAt: r.closed_at ? Date.parse(r.closed_at) : null, seen: r.updated_at,
    // Furthest first, then who was approached first.
    lines: lines.get(r.id).sort((a, b) => rank(b) - rank(a) || a.stageAt - b.stageAt),
    choice: choiceFrom(r, choiceRows, lines.get(r.id)),
  }));
}
// How far along a stage is, for sorting: what ended comes before what is still going.
const PROGRESS = ["none", ...ENDED, ...KEYS.filter((k) => !ENDED.includes(k))];
export const stageRank = (key) => PROGRESS.indexOf(key);
const rank = (line) => stageRank(line.stage);

// Where a placement stands, in the words of its furthest line.
export function placementStage({ lines, choice }, today = isoDay(new Date())) {
  const live = lines.filter(isLive).sort((a, b) => rank(b) - rank(a))[0];
  // The broker's turn: the client has said which one they want.
  if (live && live.stage === "offered" && choice && !choice.changed && lines.some((l) => l.id === choice.lineId && l.stage === "offered" && !isExpired(l, today))) {
    return { key: "offered", label: "Client chose", pill: "pill-warning", since: choice.at };
  }
  if (live) return { key: live.stage, ...stageOf(live.stage), since: live.stageAt };
  if (!lines.length) return { key: "none", label: "Nobody approached", pill: "", since: null };
  const since = Math.max(...lines.map((l) => l.stageAt));
  return lines.every((l) => l.stage === "declined") ? { key: "declined", label: "Declined by all", pill: "pill-danger", since }
    : { key: "not_taken", ...STAGES.not_taken, since };
}
// Nothing more is coming, whether or not someone has closed it yet.
export const isDone = (placement) => ["issued", "not_taken"].includes(placementStage(placement).key);
// The open placement that speaks for an asset: what is under way, then what the
// underwriters said, then what has not begun. One that is over comes last, so it hides
// nothing that is still being placed.
const STANDING = ["issued", "not_taken", "none", "ready", "declined", "sent", "details", "quoted", "offered", "bound"];
export function furthest(placements) {
  const at = (p) => STANDING.indexOf(placementStage(p).key);
  return placements.filter((p) => !p.closedAt).sort((a, b) => at(b) - at(a))[0] || null;
}

export function tally(lines) {
  const n = (test) => lines.filter(test).length;
  return { sent: n((l) => l.sentOn), quoted: n((l) => l.premium != null), bound: n(isBound), declined: n((l) => l.stage === "declined") };
}
export function tallyText(lines) {
  const t = tally(lines);
  if (!t.sent) return lines.length ? `${lines.length} to send` : "";
  return [`${t.sent} approached`, t.quoted && `${t.quoted} quoted`, t.declined && `${t.declined} declined`].filter(Boolean).join(", ");
}

const yearly = (line) => (line.period === "mo" ? line.premium * 12 : line.premium);
export const premiumText = (line) => (line.premium == null ? "" : quotedPremium(line));
export const yearlyPremium = (line) => (line.premium == null ? null : yearly(line));
export const isExpired = (line, today) => ["quoted", "offered"].includes(line.stage) && Boolean(line.validUntil) && line.validUntil < today;
// The price to show for a placement: what was bound, else the lowest quote still good.
export function leadingQuote(lines, today) {
  const open = lines.filter((l) => PRICED.includes(l.stage) && !isExpired(l, today)), bound = open.filter(isBound);
  return (bound.length ? bound : open).sort((a, b) => yearly(a) - yearly(b))[0] || null;
}

export function agoText(at, now = Date.now()) {
  const days = Math.max(0, Math.floor((now - at) / 86400000));
  return days === 0 ? "today" : `${days} day${days === 1 ? "" : "s"}`;
}

// The stages a line can go to. A mistake can be put right, but one that was sent
// stays sent, one never sent is removed rather than ended, and one that was refused was
// never the client's to turn down.
export function stageChoices(line) {
  if (!line.sentOn) return KEYS.filter((k) => k !== "not_taken");
  return KEYS.filter((k) => k !== "ready" && !(k === "not_taken" && line.stage === "declined"));
}
// The day to offer for the underwriter's answer: the one on file, or none, while the
// answer is the same, else today. A quote carries on to the policy; a question and a refusal are
// answers of their own; Not taken is ours, so the answer under it is what they last gave:
// the quote if there is one. Only one day is kept, so a question asked after that quote
// leaves its own day here. It is a starting value, on screen to change.
const answerAt = (stage) => (PRICED.includes(stage) ? "quoted" : stage);
export function answerDay(line, stage, today) {
  const last = line.stage !== "not_taken" ? line.stage : line.premium != null ? "quoted" : line.answeredOn ? "details" : "sent";
  return answerAt(last) === answerAt(stage) ? line.answeredOn : today;
}
// What the form asks at a stage.
export function asks(stage) {
  if (stage === "ready") return [];
  if (PRICED.includes(stage)) return ["sentOn", "answeredOn", "premium", "period", "limits", "deductible", "leavesOut", "validUntil"];
  return stage === "declined" ? ["sentOn", "answeredOn", "reason"] : stage === "not_taken" ? ["sentOn", "reason"] : stage === "details" ? ["sentOn", "answeredOn"] : ["sentOn"];
}

export const LIMITS = { limits: 300, deductible: 200, leavesOut: 500, reason: 500, note: 1000, cover: 120 };
// Back to Sent is a fresh ask: what they answered before no longer stands.
const NO_ANSWER = { answered_on: null, premium: null, limits: "", deductible: "", leaves_out: "", valid_until: null, reason: "" };
export const hasAnswer = (line) => Boolean(line.answeredOn || line.premium != null || line.reason);
const COLUMN = { sentOn: "sent_on", answeredOn: "answered_on", limits: "limits", deductible: "deductible", leavesOut: "leaves_out", validUntil: "valid_until", reason: "reason", period: "premium_period" };

// { ok, row } or { ok: false, field, error }. `today` and the days are "2026-12-29".
// What the stage does not ask about is left as it is on file.
export function lineRow(form, line, today) {
  const wrong = (field, error) => ({ ok: false, field, error });
  if (!stageChoices(line).includes(form.stage)) return wrong("stage", "Choose a stage.");
  const row = { stage: form.stage, note: String(form.note || "").trim(), ...(form.stage === "sent" ? NO_ANSWER : form.stage === "ready" || ENDED.includes(form.stage) ? {} : { reason: "" }) };
  for (const key of asks(form.stage)) {
    if (key === "premium") {
      const { value, error } = money(form.premium);
      if (error || value == null) return wrong("premium", error || "Enter the quoted premium.");
      if (value >= 1e8) return wrong("premium", "Enter a premium under 100,000,000.");
      row.premium = value;
    } else {
      const v = String(form[key] || "").trim();
      row[COLUMN[key]] = v || (key.endsWith("On") || key === "validUntil" ? null : "");
    }
  }
  if ("sent_on" in row && !row.sent_on) return wrong("sentOn", "Enter the day it was sent.");
  if (row.sent_on > today) return wrong("sentOn", "Choose today or an earlier day.");
  if (row.answered_on > today) return wrong("answeredOn", "Choose today or an earlier day.");
  // An answer already on file counts too: the database compares the whole row.
  const answered = "answered_on" in row ? row.answered_on : line.answeredOn;
  if (answered && row.sent_on > answered) return wrong("answered_on" in row ? "answeredOn" : "sentOn", "The answer can't be earlier than the day it was sent.");
  if (form.stage === "declined" && !row.reason) return wrong("reason", "Say why they declined.");
  return { ok: true, row };
}

export function coverError(cover) {
  const v = String(cover || "").trim();
  return !v ? "Say what cover you are placing." : v.length > LIMITS.cover ? `Keep this under ${LIMITS.cover} characters.` : "";
}
// What to suggest as the cover: what is missing, else a policy to renew, leaving out
// whatever this asset is already being placed for (`open`: its open placements).
export function suggestCover({ missing = [], asset, open = [] }) {
  const key = (t) => String(t || "").trim().toLowerCase();
  const placing = new Set(open.map((p) => key(p.cover)));
  return [...missing, ...(asset.policies || []).map((p) => p.line)].find((c) => c && !placing.has(key(c))) || "";
}

// Add a policy, filled in from a bound line (logic/policy-form.js, `prefill`). A cover is
// named freely, but the kind of policy decides which gaps it closes: it is filled in only
// when the cover is a kind on offer for this asset, and otherwise left for the broker. So is
// the insurer, unless `companies` (the brokerage's list) says the line's company is one: a
// wholesaler or a managing agent quotes on an insurer's behalf. `quote` is the line, which
// moves to Policy issued once the policy is filed.
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
export function policyHref(placement, line, type, companies) {
  const kind = lineOptions(type).map(([value]) => value).find((k) => k && k !== OTHER && same(k, placement.cover));
  const insurer = (companies || []).some((c) => c.kind === "insurer" && same(c.name, line.company));
  const about = { asset: placement.assetId, quote: line.id, ...(kind ? { line: kind } : {}), ...(insurer ? { carrier: line.company } : {}), ...(line.premium == null ? {} : { premium: String(line.premium), period: line.period }) };
  return `#/desk/policy/new?${new URLSearchParams(about)}`;
}

// Who could still be added, best first: the finder's matches, then everyone else on
// the list. `rows` are { underwriter, company }.
export function candidates(matches, everyone, lines) {
  const on = new Set(lines.map((l) => l.underwriterId));
  const free = (list) => list.filter((r) => !on.has(r.underwriter.id));
  const fits = free(matches), ids = new Set(fits.map((r) => r.underwriter.id));
  const text = (r) => [r.underwriter.id, `${r.underwriter.name}, ${r.company.name} (${networkInfo(r.company).label.toLowerCase()})`];
  return { fits: fits.map(text), others: free(everyone).filter((r) => !ids.has(r.underwriter.id)).map(text) };
}
