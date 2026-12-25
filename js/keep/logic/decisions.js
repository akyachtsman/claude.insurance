// keep/logic/decisions.js — how a finding of the coverage review was settled: the
// client keeps things as they are ("declined"), or the broker says it is not
// needed ("dismissed"). The rows are append-only (outreach_decisions), so the
// latest one stands. Pure (decisions.test.mjs).
import { followsEntity } from "./analysis.js";

// A year on, the question is asked again: the yearly review is when lives change.
const STANDS_FOR_DAYS = 365;

// The group is part of the key, so turning down an optional cover says nothing
// about the same cover once it is needed.
export const findingKey = (f) => `${f.group}/${f.id}`;

// The decision that stands on one finding of a reviewed asset, or null. A cover
// that follows the household is settled for all of its assets at once.
export function decisionOn(item, f, decisions, now = Date.now()) {
  const assets = followsEntity(f.id) ? item.entity.assets.map((a) => a.id) : [item.asset.id];
  const key = findingKey(f);
  let last = null;
  for (const d of decisions || []) {
    if (d.finding === key && assets.includes(d.assetId) && (!last || d.at > last.at)) last = d;
  }
  return last && last.decision !== "reopened" && now - last.at < STANDS_FOR_DAYS * 86400000 ? last : null;
}

// The row that records a decision on one finding.
export function decisionRow(item, f, decision, reason = "") {
  return {
    owner: item.entity.owner, asset_id: item.asset.id, asset_name: item.asset.name.slice(0, 200),
    finding: findingKey(f).slice(0, 200), title: f.title.slice(0, 200), decision, reason: reason.trim().slice(0, 1000) || null,
  };
}
