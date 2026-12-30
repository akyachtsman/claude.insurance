// desk/logic/coverage.js — the coverage board: every client asset with what
// covers it, what is missing, when it renews and where it is in underwriting.
// Pure (coverage.test.mjs).
import { analyzeAsset, assetStatus, entityPolicies, hasEnded, inForce } from "../../keep/logic/analysis.js";
import { coOwnerCheck } from "../../keep/logic/co-owner.js";
import { lastTerm, policyKind, renews } from "../../keep/logic/policies.js";
import { REQUEST_STAGES, isPending } from "../../keep/logic/requests.js";
import { isChange, stageTitle } from "./pipeline.js";
import { furthest, isDone, placementStage } from "./placements.js";

export const RENEWAL_WINDOW = 60;

const stageIndex = (status) => REQUEST_STAGES.findIndex((s) => s.key === status);

// The requests about an asset. Its owner's only: the database does not check that
// a request names an asset its sender owns.
export function requestsFor(asset, entity, requests) {
  return requests.filter((r) => r.assetId === asset.id && Boolean(entity) && r.owner === entity.owner);
}

// The asset's stage is the furthest any of its open requests has reached. A claim or
// a proof of insurance is not underwriting: the pipeline and the asset's page show it.
function openWork(asset, entity, requests) {
  return requestsFor(asset, entity, requests).filter((r) => isPending(r.status) && isChange(r.kind))
    .sort((a, b) => stageIndex(b.status) - stageIndex(a.status))[0] || null;
}

// The next renewal among policies still in force; an ended one is counted, never
// shown as an upcoming renewal, and one whose next term is on file renews when that does.
function renewal(policies) {
  const days = policies.filter(renews).map((p) => lastTerm(p).renewalInDays).filter((d) => d != null);
  return { days: days.length ? Math.min(...days) : null, ended: policies.filter(hasEnded).length };
}

// Active on file, renewal date or not.
export const carries = (p) => inForce(p) || policyKind(p) === null;

const URGENCY = { "Not insured": 0 };
function urgency(row) {
  if (row.status.label in URGENCY) return URGENCY[row.status.label];
  if (row.status.gaps > 0) return 1;
  if (row.ended > 0) return 2;
  if (row.renewsInDays != null && row.renewsInDays <= RENEWAL_WINDOW) return 3;
  return 4;
}

const stageShown = (work, placement) => {
  const { label, pill } = work ? { label: stageTitle(work.status), pill: "pill-warning" } : placement ? placementStage(placement) : { label: "", pill: "" };
  return { stage: label, stagePill: pill };
};

export function coverageRow({ asset, entity, client, requests = [], placements = [], settings }) {
  const around = entityPolicies(entity);
  const status = assetStatus(asset, settings, around);
  const { mustHave, recommended } = analyzeAsset(asset, settings, around);
  const { days, ended } = renewal(asset.policies || []);
  const work = openWork(asset, entity, requests);
  const open = placements.filter((p) => p.assetId === asset.id && !p.closedAt), placement = furthest(open);
  // Once something was sent, what the underwriters said speaks for the asset, "Declined by
  // all" included, until the policy is issued or the last line ends as not taken. Before
  // and after that the client's request does.
  const out = open.some((p) => p.lines.some((l) => l.sentOn) && !isDone(p));
  const insurers = [...new Set((asset.policies || []).filter(carries).map((p) => p.carrier).filter(Boolean))];
  const row = {
    asset, entity: entity || null, client: client || null,
    status, missing: [...mustHave, ...recommended].filter((c) => c.status === "gap").map((c) => c.title),
    insurers, renewsInDays: days, ended, joint: coOwnerCheck(asset, entity),
    work, placement, ...stageShown(work && !out ? work : null, placement),
  };
  row.urgency = urgency(row);
  return row;
}

export function coverageBoard({ entities = [], clients = [], requests = [], placements = [], settings } = {}) {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const rows = entities.flatMap((entity) => (entity.assets || []).map((asset) =>
    coverageRow({ asset, entity, client: byId.get(entity.owner), requests, placements, settings })));
  const soon = (r) => (r.renewsInDays == null ? Infinity : r.renewsInDays);
  return rows.sort((a, b) => a.urgency - b.urgency
    || (soon(a) === soon(b) ? 0 : soon(a) - soon(b))
    || a.asset.name.localeCompare(b.asset.name));
}

// A placement whose policy was issued is done, even before a broker closes it.
const inUnderwriting = (r) => Boolean(r.work || (r.placement && !isDone(r.placement)));

// The four counts over the board, which are also its filters.
export const BOARD_FILTERS = [
  { key: "gaps", label: "Missing cover", test: (r) => r.status.gaps > 0 },
  { key: "renewals", label: `Renew within ${RENEWAL_WINDOW} days`, test: (r) => r.renewsInDays != null && r.renewsInDays <= RENEWAL_WINDOW },
  { key: "ended", label: "Cover ended", test: (r) => r.ended > 0 },
  { key: "working", label: "In underwriting", test: inUnderwriting },
];

export function filterBoard(rows, { query = "", filter = "", clientId = "" } = {}) {
  const f = BOARD_FILTERS.find((x) => x.key === filter);
  const q = query.trim().toLowerCase();
  return rows.filter((r) => (!f || f.test(r))
    && (!clientId || (r.client && r.client.id === clientId))
    && (!q || [r.asset.name, r.asset.meta, r.entity && r.entity.name, r.client && r.client.name, ...r.insurers]
      .some((s) => String(s || "").toLowerCase().includes(q))));
}

// One line per client for the Clients page.
export function clientSummaries(clients, rows) {
  return clients.map((client) => {
    const mine = rows.filter((r) => r.client && r.client.id === client.id);
    const days = mine.map((r) => r.renewsInDays).filter((d) => d != null);
    return {
      client, assets: mine.length,
      missing: mine.filter((r) => r.status.gaps > 0).length,
      working: mine.filter(inUnderwriting).length,
      renewsInDays: days.length ? Math.min(...days) : null,
    };
  }).sort((a, b) => b.missing - a.missing || a.client.name.localeCompare(b.client.name));
}
