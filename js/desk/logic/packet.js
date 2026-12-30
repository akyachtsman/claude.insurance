// desk/logic/packet.js — what goes to an underwriter about one asset: what is being
// asked for, the asset's facts, the client's answers and the policies on file. The page,
// the paper and the copied text are all drawn from the one packet built here.
// Pure (packet.test.mjs).
//
// It leaves the brokerage, so only what is named here goes in: never a policy number,
// what we think of the insurer, our advice on a limit, or the client's own words.
import { assetMeta } from "../../keep/logic/asset-meta.js";
import { analyzeAsset, awaitingRenewal, entityPolicies, hasEnded, isReplaced } from "../../keep/logic/analysis.js";
import { assetState } from "../../keep/logic/coverage-details.js";
import { formatPremium, isCarriedOver, policyKind, policyStatusLabel, renews } from "../../keep/logic/policies.js";
import { openTerms } from "../../keep/logic/terms.js";
import { REQUEST_KINDS, isPending } from "../../keep/logic/requests.js";
import { floodText, placeOf } from "../../keep/logic/place.js";
import { limitLines } from "../../keep/logic/schedule.js";
import { answerRows, answersOf, fieldsFor } from "../../keep/logic/underwriting.js";
import { RENEWAL_WINDOW, carries } from "./coverage.js";
import { dollars } from "./markets.js";
import { mailLink } from "./leads.js";

export const PACKET_LIMITS = { asked: 1000, note: 1500 };

// One item a line; a dash or bullet typed in front is dropped, since each is shown with one.
const linesOf = (text) => String(text || "").split("\n").map((l) => l.trim().replace(/^[-*•–]\s+/, "")).filter(Boolean);
const isChange = (r) => !r.kind || r.kind === "change" || !Object.hasOwn(REQUEST_KINDS, r.kind);
// Each term that runs or is still to come counts as a policy of its own here.
const onFile = (policies) => (policies || []).flatMap(openTerms);
const listed = (asset) => onFile(asset.policies).filter((p) => !p.replaced);

// Bound, and starting soon enough that nobody need quote the time until then.
const startsSoon = (p) => policyKind(p) === "pending" && p.effectiveInDays <= RENEWAL_WINDOW;

// A policy whose status or renewal date is not on file is read as running: the record lacks
// the word or the date, not the cover. The date given is past what counts as renewing.
const LATER = RENEWAL_WINDOW + 1;
const asRunning = (p) => ([null, "nostatus"].includes(policyKind(p)) ? { ...p, status: "active", renewalInDays: p.renewalInDays ?? LATER, undated: p.renewalInDays == null } : p);
const runs = (p) => carries(asRunning(p));

// Has another policy taken over from this one, or is one bound to?
const followed = (p, own, around) => {
  const others = (pool) => pool.filter((o) => o !== p && !(o.id && o.id === p.id)).map(asRunning);
  return isReplaced({ ...p, autoRenew: false }, others(own), others(around));
};
// Would `later`, had it not ended, carry what `p` did? An older term of the same cover.
const sameCover = (p, later) => isReplaced({ ...p, autoRenew: false }, [{ ...later, status: "active", effectiveInDays: null, renewalInDays: LATER }], []);

// What to start the "Asking for" box with, one a line: the cover that is missing, what is
// about to renew and what ran out lately. With none, the asset is being taken to market
// as it stands. A policy whose successor is on file, bound or running, is not asked for. A
// request the client typed is not copied in: its words are theirs (openAsks shows it to
// the broker instead). `dayText` turns days from now into a date.
export function askedFor({ asset, entity, missing = [] }, dayText) {
  const own = listed(asset).map(asRunning), around = onFile(entityPolicies(entity)).map(asRunning);
  // The next term of `p` starts about when `p` renews. One that starts long before or after,
  // or nobody knows when, may be a second policy beside it: both are asked for.
  const next = (p) => (o) => p.renewalInDays != null && !p.undated && o.effectiveInDays != null && Math.abs(o.effectiveInDays - p.renewalInDays) < RENEWAL_WINDOW;
  const covers = (o) => policyKind(o) !== "pending" || startsSoon(o);
  const ranOut = (p) => hasEnded(p) && (policyKind(p) === "exp" || /laps|expir|renewed/i.test(p.status))
    && (p.renewalInDays == null || p.renewalInDays > -RENEWAL_WINDOW);
  const current = own.filter((p) => (carries(p) && !followed(p, own.filter(next(p)), around.filter(next(p))))
    || (ranOut(p) && !followed(p, own.filter(covers), around.filter(covers))));
  const when = (p) => {
    const d = p.renewalInDays;
    if (ranOut(p) && (d == null || d > 0)) return "no longer in force";
    return `${awaitingRenewal(p) ? "was due to renew" : !ranOut(p) ? "renews" : d === 0 ? "ends" : "ended"} ${dayText(d)}`;
  };
  const due = current.filter((p) => ranOut(p) || (p.renewalInDays != null && p.renewalInDays <= RENEWAL_WINDOW));
  // A gap left by one of these is that same cover.
  const lines = [...missing.filter((m) => !(m.policy && due.some((p) => ranOut(p) && sameCover(m.policy, p)))).map((m) => m.title), ...due.map((p) => `${p.line}, ${when(p)}`)];
  return [...new Set(lines.length ? lines : current.map((p) => p.line))].join("\n").slice(0, PACKET_LIMITS.asked);
}

// The cover an asset lacks, less any already bound and starting soon: its title, and the
// policy that carried it if one ended.
export function toFind({ asset, entity, settings }) {
  const read = { ...asset, policies: onFile(asset.policies).map(asRunning) };
  const { mustHave, recommended } = analyzeAsset(read, settings, onFile(entityPolicies(entity)).map(asRunning));
  return [...mustHave, ...recommended].filter((c) => c.status === "gap" && !(c.basis === "pending" && startsSoon(c.policy)))
    .map(({ title, policy }) => ({ title, policy }));
}
// Files on this asset's policies that are really there, for the broker to attach.
export const filesOn = (asset) => onFile(asset.policies).flatMap((p) => (p.documents || []).filter((d) => d.filed).map((doc) => ({ doc, line: p.line })));
export const openAsks = (requests) => requests.filter((r) => isPending(r.status) && isChange(r));

// What underwriters ask about this kind of asset that is not on file: questions nobody has
// answered, and what a policy that runs, or is about to, covers.
export function unanswered(asset) {
  const { values } = answersOf(asset);
  const uw = (asset.attrs || {}).uw || {};
  const bare = listed(asset).filter((p) => (runs(p) || policyKind(p) === "pending") && !limitLines(p).length);
  return [
    ...(asset.value == null ? ["Estimated value"] : []),
    ...fieldsFor(asset.type).filter((f) => values[f.key] === "" && !(f.key === "state" && assetState(asset))).map((f) => f.label),
    ...(Array.isArray(uw.traits) ? [] : ["The yes or no questions, such as past claims"]),
    ...new Set(bare.map((p) => `What the ${p.line} policy covers`)),
  ];
}

const status = (p) => (awaitingRenewal(p) ? "Due to have renewed, not confirmed" : renews(p) ? "In force" : policyStatusLabel(p));
const RANK = (p) => (runs(p) ? 0 : policyKind(p) === "pending" ? 1 : 2);

function policyPart(p, { named, premiums, dayText }) {
  const from = dayText(p.effectiveInDays), to = dayText(p.renewalInDays);
  // What a renewal copies from the term before it: with none of it on file, nothing was carried over.
  const cover = [
    ["Limits", limitLines(p).map((l) => `${l.label}: ${l.limit}`)],
    ["Deductibles", (p.deductibles || []).filter((d) => Array.isArray(d) && d[0] && d[1]).map(([k, v]) => `${k}: ${v}`)],
    ["Endorsements", (p.endorsements || []).filter((e) => typeof e === "string" && e.trim())],
  ];
  return {
    title: [p.line, p.carrier].filter(Boolean).join(", "),
    rows: [
      ["Status", status(p)],
      ["Term", from && to ? `${from} to ${to}` : from ? `From ${from}` : to ? `Until ${to}` : ""],
      ["Named insured", named ? p.namedInsured : ""],
      ["Cover", isCarriedOver(p) && cover.some(([, v]) => v.length) ? "Carried over from the last term, and not confirmed for this one yet" : ""],
      ...cover,
      ["Premium", premiums && runs(p) && p.premiumAmount != null ? formatPremium(p) : ""],
    ].filter(([, v]) => (Array.isArray(v) ? v.length : v)),
  };
}

// { title, to, byline, parts: [{ title, items?, rows?, text?, policies? }] }. A row's
// value is text, or a list of lines. `named` and `premiums` are the broker's choices.
export function buildPacket({ asset, entity, client, to, asked, start, note, named, premiums, broker, prepared }, dayText) {
  // The client's own first entity is called "Me": their name says it.
  const owner = entity && entity.kind !== "personal" ? entity.name : "";
  // An ended policy that another in force took over from is history, not a lapse.
  const own = listed(asset), running = own.filter(runs), around = onFile(entityPolicies(entity)).filter(runs);
  const policies = own.filter((p) => !hasEnded(asRunning(p)) || !followed(p, running, around)).sort((a, b) => RANK(a) - RANK(b)).map((p) => policyPart(p, { named, premiums, dayText }));
  const place = placeOf(asset);
  const items = linesOf(asked), words = String(note || "").trim();
  return {
    title: asset.name,
    to: to ? [to.underwriter.name, to.company.name].filter((v, i, all) => v && all.indexOf(v) === i).join(", ") : "",
    byline: `Prepared ${prepared} by ${[broker.name, broker.firm, broker.email].filter(Boolean).join(", ")}`,
    parts: [
      ...(items.length || start || words ? [{ title: "Asking for", items, rows: start ? [["Cover to start", start]] : [], text: words }] : []),
      { title: "About the asset", rows: [
        ...(named ? [["Client", client && client.named && client.name], ["Owned by", owner]] : []),
        ["Industry", entity && entity.industry],
        ["Type", assetMeta(asset.type).label], ["Kind", asset.meta], ["Address", place && place.address], ["FEMA map", place && place.flood && floodText(place.flood)], ["Estimated value", dollars(asset.value)],
        ...answerRows(asset),
        ["On file", (asset.facts || []).map(String)],
      ].filter(([, v]) => (Array.isArray(v) ? v.length : v)) },
      { title: "Policies on file", policies, text: policies.length ? "" : "No policy on file." },
    ],
  };
}

export function packetText(packet) {
  const row = ([k, v]) => (Array.isArray(v) ? [`${k}:`, ...v.map((l) => `- ${l}`)].join("\n") : `${k}: ${v}`);
  const block = (lines) => lines.filter(Boolean).join("\n");
  return [
    block([`Submission: ${packet.title}`, packet.to && `For ${packet.to}`, packet.byline]),
    ...packet.parts.flatMap((p) => [
      block([p.title.toUpperCase(), ...(p.items || []).map((i) => `- ${i}`), ...(p.rows || []).map(row)]),
      p.text, ...(p.policies || []).map((x) => block([x.title, ...x.rows.map(row)])),
    ]),
  ].filter(Boolean).join("\n\n");
}

// A letter that opens in the broker's own email, addressed and ready for the saved PDF
// to be attached; a web page cannot attach it. Null without an address that works.
export function packetEmail({ asset, to, asked, broker }) {
  const link = to && mailLink(to.underwriter.email);
  if (!link) return null;
  // Some mail programs cut a link off at about 2,000 characters. A long list stays on the PDF.
  const all = linesOf(asked), asks = encodeURIComponent(all.join("\n")).length > 1000 ? [] : all;
  const body = [
    "Hello,",
    `Our submission for ${asset.name} is attached.${asks.length ? " We are asking for:" : ""}`,
    asks.map((a) => `- ${a}`).join("\n"),
    "Please tell me if you need anything else to quote.",
    [broker.name, broker.firm].filter(Boolean).join("\n"),
  ].filter(Boolean).join("\n\n");
  return `${link}?subject=${encodeURIComponent(`Submission: ${asset.name}`)}&body=${encodeURIComponent(body.replace(/\n/g, "\r\n"))}`;
}
