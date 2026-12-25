// keep/logic/attention.js — what the home page asks the client to look at.
// Pure and unit-tested (attention.test.mjs). The problems are the Coverage
// review's own findings (standards.js), so nothing can be wrong there and fine
// here. Added to them are the renewals that need no action yet.
import { assetStatus, awaitingRenewal, entityPolicies, hasEnded, inForce } from "./analysis.js";
import { renewalBand } from "./policies.js";
import { reviewEntities } from "./standards.js";

// Most urgent first. `confirm` renews by itself but has no new dates on file;
// `renewing` is in force and due inside 60 days.
const ORDER = ["lapsed", "confirm", "expiring", "uninsured", "gaps", "limit", "renewing"];

// [{ kind, asset, policy?, gaps?: [title], title? }]. Policy kinds carry
// `policy` (once each, under the asset it is filed with), missing cover carries
// `gaps`, and a limit that is too low carries its finding's `title`.
export function attentionItems(entities, settings) {
  const out = [];
  const listed = new Set();
  const owner = new Map((entities || []).flatMap((e) => e.assets || [])
    .flatMap((a) => (a.policies || []).map((p) => [p, a])));
  const addPolicy = (kind, policy) => {
    if (listed.has(policy)) return;
    listed.add(policy);
    out.push({ kind, asset: owner.get(policy), policy });
  };

  for (const { entity, asset, findings } of reviewEntities(entities, settings).items) {
    const around = entityPolicies(entity);
    const gaps = [];
    for (const f of findings) {
      const policy = f.policyId ? around.find((p) => p.id === f.policyId) : null;
      if (f.group === "consider") continue;
      // Cover lost with a policy that ended is that policy's row, not a second one.
      if (policy && hasEnded(policy)) addPolicy("lapsed", policy);
      else if (f.group === "missing") gaps.push(f.title);
      else if (policy && f.id === `renew-${policy.id}`) addPolicy(awaitingRenewal(policy) ? "confirm" : "expiring", policy);
      else out.push({ kind: "limit", asset, title: f.title });
    }
    if (gaps.length) {
      const bare = assetStatus(asset, settings, around).label === "Not insured";
      out.push({ kind: bare ? "uninsured" : "gaps", asset, gaps });
    }
  }
  for (const policy of owner.keys()) {
    if (inForce(policy) && renewalBand(policy.renewalInDays)) addPolicy("renewing", policy);
  }

  // Within a kind, the nearest renewal first; the rest keep the review's order.
  const due = (i) => (i.policy && i.policy.renewalInDays != null ? i.policy.renewalInDays : 0);
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || due(a) - due(b));
}

// Assets of a kind the review has no standard for. They can't be on the list, so
// whoever shows the list must say they were not checked.
export function uncheckedAssets(entities, settings) {
  return reviewEntities(entities, settings).items.filter((i) => !i.analyzed).length;
}
