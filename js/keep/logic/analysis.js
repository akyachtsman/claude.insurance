// keep/logic/analysis.js — asset coverage analysis for the Keep.
// Reuses the shared rules engine (computeNeeds) for the broker-configurable,
// risk-based RECOMMENDED coverages; core "must have" coverages per asset type
// come from the catalog below. Pure + deterministic, so it's unit-testable.

import { computeNeeds } from "../../rules.js";
import { daysToNext, policyKind, policyPresentation, renews } from "./policies.js";

// How a policy on file proves a cover. `keys` are policy lines
// (policyPresentation's key) that can carry it. Where the line alone does not
// say so (an auto policy may be liability only), `line` or `label` must also
// match the policy's own words. `denied` names the row that, marked not carried,
// takes the cover off a line that would otherwise prove it (default: `label`).
// `parts` are covers that count only together: turning one down is enough.
// `unless` is another way to carry the cover, which stands when the first is turned down.
// `wide` covers follow the person or company, so a policy on another asset of the
// same entity counts too.
const DAMAGE_LIABILITY = /^(?!.*insured motorist).*property damage/i;
// Which rows of a policy are which cover, by their labels.
export const LABELS = {
  autoLiability: /^(?!.*insured motorist).*bodily injury|\bcsl\b|combined single|^liability/i,
  hull: /hull|physical|agreed value/i,
  boatLiability: /liabil|protection.{1,5}indemnity/i,
};
const UMBRELLA = /^(?:personal |commercial )?umbrella(?: liability)?$/i;
const PROOF = {
  dwelling: { keys: ["home", "dwelling", "condo"], denied: /dwelling|^building/i },
  "home-liability": { keys: ["home", "dwelling", "condo", "renters"], label: /liabil/i },
  "home-contents": { keys: ["home", "dwelling", "condo", "renters"], label: /personal property|contents|belongings/i },
  flood: { keys: ["flood"], denied: /building|dwelling|^flood/i },
  umbrella: { keys: ["umbrella"], wide: true, denied: UMBRELLA },
  "commercial-umbrella": { keys: ["umbrella"], wide: true, denied: UMBRELLA },
  "water-backup": { keys: ["home", "condo"], label: /water back|sewer|sump/i },
  "auto-liability": { keys: ["auto"], denied: LABELS.autoLiability, parts: [DAMAGE_LIABILITY] },
  "auto-physical": { keys: ["auto"], label: /collision|comprehensive|physical damage/i, parts: [/^(?!.*other than collision).*collision/i, /comprehensive|other than collision/i] },
  "watercraft-hull": { keys: ["watercraft"], label: LABELS.hull },
  "watercraft-liability": { keys: ["watercraft"], label: LABELS.boatLiability },
  "valuables-floater": { keys: ["valuables"], denied: /total scheduled/i, unless: /blanket|unscheduled/i },
  "general-liability": { keys: ["business", "liability"], line: /general liab|business ?owner|\bbop\b/i, label: /general liab/i },
  "commercial-property": { keys: ["business"], line: /commercial property|business ?owner|\bbop\b/i, label: /business personal property|commercial property|building|contents/i, parts: [/business personal property|contents/i] },
  "business-income": { keys: ["business"], line: /business income|business interruption/i, label: /business income|business interruption|loss of income/i },
  "commercial-auto": { keys: ["commercial-auto"], denied: /^(?!.*insured motorist).*bodily injury|\bcsl\b|combined single|^liability|auto liability/i, parts: [DAMAGE_LIABILITY] },
  "workers-comp": { keys: ["workers"], wide: true, denied: /worker/i },
  cyber: { keys: ["liability", "business", "other"], line: /cyber/i, label: /cyber/i, wide: true },
};

// Does this cover follow the person or company rather than one asset?
export function followsEntity(id) {
  return Object.prototype.hasOwnProperty.call(PROOF, id) && Boolean(PROOF[id].wide);
}

// A cover listed only to say it was turned down is not cover, and an endorsement
// can take a cover away as well as add one.
export const NOT_COVERED = /^\s*(-+|—|no|none|n\/?a|no cover|no coverage|excluded|not applicable|not carried|not covered|not included|not purchased|declined|rejected|waived|\$?0+(\.0+)?)\s*$/i;
export const TAKES_AWAY = /exclu|declin|reject|waive|not cover/i;

// Does the policy say, in so many words, that it does not carry this cover? A row
// that does carry it wins over one that does not.
function denies(policy, rule) {
  const about = (words) => (policy.coverages || []).filter((c) => c && words.test(c.label || ""));
  if (rule.unless && about(rule.unless).some((c) => !NOT_COVERED.test(c.limit || ""))) return false;
  const allTurnedDown = (words) => {
    const rows = about(words);
    return rows.length > 0 && rows.every((c) => NOT_COVERED.test(c.limit || ""));
  };
  return [rule.denied || rule.label, ...(rule.parts || [])].filter(Boolean).some(allTurnedDown);
}

function shows(policy, rule) {
  if (denies(policy, rule)) return false;
  if (!rule.line && !rule.label) return true;
  if (rule.line && rule.line.test(policy.line || "")) return true;
  if (!rule.label) return false;
  return (policy.coverages || []).some((c) => c && rule.label.test(c.label || "") && !NOT_COVERED.test(c.limit || ""))
    || (policy.endorsements || []).some((e) => typeof e === "string" && rule.label.test(e) && !TAKES_AWAY.test(e));
}

// An umbrella policy, unless it is on file as carrying no umbrella cover.
export const isUmbrella = (policy) => policyPresentation(policy).key === "umbrella" && shows(policy, PROOF.umbrella);

// An automatic renewal usually happens before anyone records the new dates, so
// for a month past its date such a policy still counts, and the review asks the
// client to confirm it (standards.js). Not once another policy has taken over from
// it (`replaced`, from markReplaced), or its next term is on file and still to start: then
// it ended on its date.
const RENEWAL_GRACE_DAYS = 30;
export function awaitingRenewal(policy) {
  return policyKind(policy) === "exp" && Boolean(policy.autoRenew) && !policy.replaced && !(daysToNext(policy) > 0) && policy.renewalInDays > -RENEWAL_GRACE_DAYS;
}

export const inForce = (policy) => renews(policy) || awaitingRenewal(policy);

export function hasEnded(policy) {
  const k = policyKind(policy);
  return (k === "exp" || k === "ended") && !awaitingRenewal(policy);
}

// Is there a policy that is running, or may be? One whose status or dates are not on file
// may be, so its asset is not called uninsured.
export const insured = (asset) => (asset.policies || []).some((p) => !hasEnded(p) && policyKind(p) !== "pending");

// Is this cover in place, and on whose word? The policies on file decide; the
// hand-kept `held` list only fills in where they are silent.
//   policy  an in-force policy shows it          → in place
//   marked  only the `held` list says so         → in place
//   pending the policy that shows it has not started   → not in place
//   ended   the policy that carried it has ended       → not in place
//   unclear a policy shows it, but the records do not say it is in force → not in place
//   missing nothing on file                      → not in place
function coverBasis(id, asset, around) {
  const listed = (asset.held || []).includes(id);
  const rule = Object.prototype.hasOwnProperty.call(PROOF, id) ? PROOF[id] : null;
  if (!rule) return { basis: listed ? "marked" : "missing" };
  const pool = rule.wide ? [...new Set([...(asset.policies || []), ...around])] : asset.policies || [];
  const related = pool.filter((p) => rule.keys.includes(policyPresentation(p).key));
  const showing = related.filter((p) => shows(p, rule));
  const live = showing.find(inForce);
  if (live) return { basis: "policy", policy: live };
  // A policy in force that says it does not carry the cover is not silent.
  const held = listed && !related.some((p) => inForce(p) && denies(p, rule));
  // For a held cover, an ended policy of the right line is enough to doubt the
  // list even if it never spelled the cover out, unless that line is shared
  // between covers (`line`): an ended cyber policy says nothing about general
  // liability. The same goes for a policy that has not started.
  const kind = (p) => policyKind(p);
  const isPending = (p) => kind(p) === "pending";
  const doubting = (is) => showing.find(is) || (held && !rule.line ? related.find(is) : null);
  const ended = doubting(hasEnded);
  const pending = doubting(isPending);
  // A policy that may well be running: in force without showing this cover, or
  // with its status or renewal date not on file.
  const maybeLive = related.some((p) => inForce(p) || kind(p) === null || kind(p) === "nostatus");
  if (held && (maybeLive || !(ended || pending))) return { basis: "marked" };
  if (pending) return { basis: "pending", policy: pending };
  const unclear = showing.find((p) => !hasEnded(p));
  if (unclear && !ended) return { basis: "unclear", policy: unclear };
  if (ended) return { basis: "ended", policy: ended };
  // Not on the term in force, but on the renewal already filed.
  const renewal = pool.find((p) => daysToNext(p) > 0 && rule.keys.includes(policyPresentation(p.next).key) && shows(p.next, rule));
  return renewal ? { basis: "pending", policy: renewal.next } : { basis: "missing" };
}

// Has something taken over from this ended policy? One line name can hold quite
// different products ("liability" is both general and cyber), so where the policy
// proves such a cover, every cover it proves must be carried by another policy.
// Lines no cover knows are compared by name when they share a catch-all key.
// An umbrella for the household does not take over from one for the business.
export const FOR_PERSONAL = /personal/i;
export const FOR_BUSINESS = /commercial|business/i;
const FOLLOWS_ENTITY = new Set(["umbrella", "workers"]);
const CATCH_ALL = new Set(["liability", "business", "other"]);
export function isReplaced(ended, own, around) {
  const key = (p) => policyPresentation(p).key;
  const name = (p) => String(p.line || "").trim().toLowerCase();
  const proves = (p, rule) => rule.keys.includes(key(p)) && shows(p, rule);
  // A policy that may have renewed is replaced only by one surely in force today:
  // not by one that has yet to start, nor by another whose renewal is unconfirmed.
  const unsure = awaitingRenewal(ended);
  const stands = (p) => (unsure ? inForce(p) && !awaitingRenewal(p) : inForce(p) || policyKind(p) === "pending");
  const standing = (pool) => pool.filter((p) => p !== ended && stands(p));
  const rules = Object.values(PROOF).filter((r) => r.line && proves(ended, r));
  if (rules.length) {
    return rules.every((r) => standing(r.wide ? [...own, ...around] : own).some((p) => proves(p, r)));
  }
  const pool = standing(FOLLOWS_ENTITY.has(key(ended)) ? [...own, ...around] : own);
  const says = (a, b) => FOR_PERSONAL.test(name(a)) && FOR_BUSINESS.test(name(b));
  const apart = (p) => key(p) === "umbrella" && (says(p, ended) || says(ended, p));
  return pool.some((p) => key(p) === key(ended) && !apart(p) && (!CATCH_ALL.has(key(ended)) || name(p) === name(ended)));
}

const covered = (b) => b.basis === "policy" || b.basis === "marked";

// Every policy held by an entity, for the `wide` covers.
export function entityPolicies(entity) {
  return ((entity && entity.assets) || []).flatMap((a) => a.policies || []);
}

// Said once, as the records load (supabase.js), so every page that asks whether a
// policy is in force gets the same answer. All are found before any is marked.
export function markReplaced(entities) {
  const replaced = entities.flatMap((e) => (e.assets || []).flatMap((a) =>
    (a.policies || []).filter((p) => awaitingRenewal(p) && isReplaced(p, a.policies, entityPolicies(e)))));
  for (const p of replaced) p.replaced = true;
  return entities;
}

// Staff and turnover, when recorded, raise the covers that depend on them.
const commercialProfile = (asset) => ({
  domain: "commercial",
  answers: {
    employee_count: { amount: Number((asset.attrs || {}).employees) || 0 },
    revenue: { amount: Number((asset.attrs || {}).revenue) || 0 },
  },
});

export const CATALOG = {
  home: {
    must: [
      { id: "dwelling", title: "Dwelling (building)", why: "Rebuild cost for the structure itself", icon: "home" },
      { id: "home-liability", title: "Personal liability", why: "If someone is injured on your property", icon: "shield" },
      { id: "home-contents", title: "Personal property", why: "Your belongings inside the home", icon: "briefcase" },
    ],
    profile: (asset) => ({
      domain: "residential",
      answers: {
        home_status: { value: "own" },
        home_value: { amount: asset.value || 0 },
        flood_risk: { value: { true: "yes", false: "no" }[asset.attrs && asset.attrs.floodZone] || "unsure" },
      },
    }),
    recommend: new Set(["flood", "umbrella"]),
    icon: { flood: "flood", umbrella: "umbrella" },
    suggest: [
      { id: "water-backup", title: "Water backup endorsement", why: "Sewer/sump backup is not covered by default", icon: "flood" },
    ],
  },
  auto: {
    must: [
      { id: "auto-liability", title: "Auto liability", why: "Required in most states; covers injury or damage you cause", icon: "auto" },
      { id: "auto-physical", title: "Collision & comprehensive", why: "Repairs to your own vehicle — usually required while financed", icon: "auto" },
    ],
    recommend: new Set(),
  },
  watercraft: {
    must: [
      { id: "watercraft-hull", title: "Hull / physical damage", why: "Repair or replace the boat after damage or theft", icon: "boat" },
      { id: "watercraft-liability", title: "Watercraft liability", why: "Injury or damage you cause on the water", icon: "shield" },
    ],
    recommend: new Set(),
  },
  valuables: {
    must: [
      { id: "valuables-floater", title: "Scheduled personal property", why: "A floater covers high-value items above home-policy sub-limits", icon: "gem" },
    ],
    recommend: new Set(),
    suggest: [
      { id: "valuables-appraisal", title: "Keep appraisals current", why: "Re-appraise periodically so limits match value", icon: "spark" },
    ],
  },
  "commercial-space": {
    must: [
      { id: "general-liability", title: "General liability", why: "Third-party injury and property-damage claims", icon: "general-liability" },
      { id: "commercial-property", title: "Commercial property", why: "Equipment, fixtures and inventory at the space", icon: "commercial-property" },
    ],
    profile: commercialProfile,
    recommend: new Set(["workers-comp", "commercial-umbrella"]),
    suggest: [
      { id: "cyber", title: "Cyber liability", why: "If you take card payments or store customer data", icon: "cyber" },
    ],
  },
  "commercial-auto": {
    must: [
      { id: "commercial-auto", title: "Commercial auto", why: "Personal policies exclude business use of a vehicle", icon: "commercial-auto" },
    ],
    recommend: new Set(),
  },
  // An operating business (going concern) held by a company/entity — BOP-style.
  business: {
    must: [
      { id: "general-liability", title: "General liability", why: "Third-party injury and property-damage claims", icon: "general-liability" },
      { id: "business-income", title: "Business income", why: "Lost revenue if operations are interrupted", icon: "briefcase" },
      { id: "commercial-property", title: "Property & contents", why: "Equipment, fixtures and inventory", icon: "commercial-property" },
    ],
    profile: commercialProfile,
    recommend: new Set(["workers-comp", "commercial-umbrella"]),
    suggest: [
      { id: "cyber", title: "Cyber liability", why: "If you take card payments or store customer data", icon: "cyber" },
      { id: "workers-comp", title: "Workers' compensation", why: "Required once you have employees", icon: "workers-comp" },
    ],
  },
};

// A home its owner lets out. Its tenant's belongings are the tenant's to insure, and what
// can go wrong there happens to a tenant or a guest.
export const isRental = (asset) => /^\s*rental property\s*(?:·|$)/i.test(asset.meta || "");
const mustOf = (asset, must) => (asset.type !== "home" || !isRental(asset) ? must
  : must.filter((c) => c.id !== "home-contents").map((c) => (c.id === "home-liability" ? { ...c, why: "If a tenant or a guest is injured on the property" } : c)));

// The core covers an asset type must carry, or [] for a type with no entry.
export function mustHaveFor(type) {
  return Object.prototype.hasOwnProperty.call(CATALOG, type) ? CATALOG[type].must : [];
}

// `around` is the rest of the entity's policies (entityPolicies), so an umbrella
// or workers' compensation policy filed under another asset still counts.
// Each cover carries `basis` (see coverBasis) and, where one decided it, `policy`.
export function analyzeAsset(asset, settings, around = []) {
  // hasOwnProperty, not CATALOG[asset.type]. assets.type is free text the client
  // controls, and CATALOG["constructor"] returns Object's constructor — truthy,
  // so the `!cat` guard passed and `cat.must.map` threw. That TypeError took out
  // the Keep landing page, My Entities AND entity detail (all call entitySummary),
  // not just the one asset's page.
  const cat = Object.prototype.hasOwnProperty.call(CATALOG, asset.type) ? CATALOG[asset.type] : null;
  if (!cat) return { mustHave: [], recommended: [], gaps: 0 };
  const rate = (cover, otherwise) => {
    const b = coverBasis(cover.id, asset, around);
    return { ...cover, ...b, status: covered(b) ? "in-place" : otherwise };
  };

  const mustHave = mustOf(asset, cat.must).map((c) => rate(c, "gap"));

  const recommended = [];
  if (cat.profile && cat.recommend && cat.recommend.size) {
    const needs = computeNeeds(cat.profile(asset), settings || {});
    for (const n of needs) {
      if (!cat.recommend.has(n.id)) continue;
      recommended.push(rate({
        id: n.id,
        title: n.title,
        why: n.why,
        icon: (cat.icon && cat.icon[n.id]) || n.id,
        // An ADVISORY need is not a gap. rules.js flags the flood need raised
        // from "unsure" flood risk as advisory ("It's worth checking your flood
        // risk"); scoring it "gap" put it in the red alert treatment, the
        // asset page's missing-cover panel, the landing "Coverage gaps" tile and the
        // per-entity "Open gaps" metric, identical to a genuinely missing core
        // coverage. The home profile has no "no" path for flood risk (an asset
        // with attrs:{} yields "unsure") and `held` is broker-written only, so
        // every client-created home carried a gap the client could not clear.
        //
        // Keyed on `advisory`, NOT on priority: umbrella is medium too, but it
        // fires on a value that actually crossed the broker's threshold, so it
        // is a real gap and stays one. cat.suggest already uses "suggested".
      }, n.advisory ? "suggested" : "gap"));
    }
  }
  for (const s of cat.suggest || []) {
    if (recommended.some((r) => r.id === s.id)) continue; // already raised as a need
    recommended.push(rate(s, "suggested"));
  }

  const gaps = [...mustHave, ...recommended].filter((c) => c.status === "gap").length;
  return { mustHave, recommended, gaps };
}

// Roll an asset's analysis into one card status.
export function assetStatus(asset, settings, around) {
  const { mustHave, recommended, gaps } = analyzeAsset(asset, settings, around);
  // No catalog entry for this asset type — we can't assess coverage, so don't
  // claim it's "Protected" (a false green). Surface it as unassessed instead.
  if (!mustHave.length && !recommended.length) return { cls: "rec", icon: "spark", label: "Not analyzed", gaps: 0 };
  const mustGaps = mustHave.filter((c) => c.status === "gap").length;
  if (mustHave.length && mustGaps === mustHave.length) return { cls: "gap", icon: "alert", label: "Not insured", gaps };
  if (gaps > 0) return { cls: "gap", icon: "alert", label: `${gaps} gap${gaps > 1 ? "s" : ""} found`, gaps };
  const recs = recommended.filter((c) => c.status === "suggested").length;
  if (recs > 0) return { cls: "rec", icon: "spark", label: `${recs} recommendation${recs > 1 ? "s" : ""}`, gaps: 0 };
  return { cls: "ok", icon: "check", label: "Protected", gaps: 0 };
}

// Aggregate counts for an entity card/header.
export function entitySummary(entity, settings) {
  let inPlace = 0, gaps = 0;
  const around = entityPolicies(entity);
  for (const asset of entity.assets) {
    const { mustHave, recommended } = analyzeAsset(asset, settings, around);
    for (const c of [...mustHave, ...recommended]) {
      if (c.status === "in-place") inPlace += 1;
      if (c.status === "gap") gaps += 1;
    }
  }
  return { assets: entity.assets.length, inPlace, gaps };
}
