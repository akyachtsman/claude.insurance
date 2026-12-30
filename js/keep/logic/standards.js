// keep/logic/standards.js — the minimum standard an asset's cover is held to,
// and what falls short of it. Pure: no DOM, no dates beyond the day offsets the
// adapter supplies. The Coverage review page and the prefilled request read it.
//
// Three groups, and the first equals the "Coverage gaps" count everywhere else:
//   missing   a cover this asset should carry is not in place (analyzeAsset gaps)
//   fix       cover exists, but it has ended, ends soon, or is below the standard
//   consider  worth asking about; not a shortfall
import { LABELS, analyzeAsset, awaitingRenewal, entityPolicies, hasEnded, inForce, isReplaced, isUmbrella, mustHaveFor } from "./analysis.js";
import { blankText, coOwnerCheck, unnamedText } from "./co-owner.js";
import { wholeUsd } from "./format.js";
import { daysToNext, firstTerm, isRenewed, nextTermText, policyPresentation, termsOf } from "./policies.js";
import { CONTEXT_MAX, SUBJECT_MAX } from "./requests.js";

// The house minimums. Starting figures: a broker overrides any of them with
// `rule_settings.settings.standards.<key>`.
export const STANDARD_DEFAULTS = {
  homeLiability: 300000,
  autoPerPerson: 100000,
  autoPerAccident: 300000,
  autoSingleLimit: 300000,
  boatLiability: 300000,
  // What an umbrella insurer usually asks for underneath it.
  underlyingAutoPerPerson: 250000,
  underlyingAutoPerAccident: 500000,
  underlyingAutoSingleLimit: 300000,
  underlyingHomeLiability: 300000,
  underlyingBoatLiability: 300000,
  floodProgramBuilding: 250000,
  renewalNoticeDays: 30,
};

// A cleared or malformed setting falls back rather than becoming a zero minimum.
export function standardsFrom(settings) {
  const own = (settings && settings.standards) || {};
  const out = {};
  for (const [key, fallback] of Object.entries(STANDARD_DEFAULTS)) {
    const v = own[key];
    const n = typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN;
    out[key] = Number.isFinite(n) && n > 0 ? n : fallback;
  }
  return out;
}

// The dollar amounts in a limit written as text: "$250K / $500K" → [250000,
// 500000]. "ACV", "12 months" and "2%" hold none. Bare small numbers split by a
// slash are the usual auto shorthand, so "100/300" is thousands.
export function limitAmounts(text) {
  const t = String(text == null ? "" : text);
  const short = t.match(/^\s*(\d{2,3})\s*\/\s*(\d{2,3})(?:\s*\/\s*\d{2,3})?\s*$/);
  if (short) return [Number(short[1]) * 1000, Number(short[2]) * 1000];
  const out = [];
  for (const m of t.matchAll(/(\$)?\s*(\d[\d,]*(?:\.\d+)?)\s*(million|mm|m|thousand|k)?(?![a-z\d%])/gi)) {
    if (!m[1] && !m[3] && !m[2].includes(",")) continue;
    const unit = (m[3] || "").toLowerCase();
    const n = Number(m[2].replace(/,/g, "")) * (unit.startsWith("m") ? 1e6 : unit ? 1e3 : 1);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

const key = (p) => policyPresentation(p).key;
// A deductible listed among the covers is not a limit.
const rows = (p) => (p.coverages || []).filter((c) => c && typeof c.label === "string" && !/deductible/i.test(c.label));

// Which half of a split limit a row with one amount states, if it says.
const PER_PERSON = /person/i;
const PER_ACCIDENT = /accident|occurrence/i;
const part = (c) => {
  const words = `${c.label} ${c.limit}`;
  const person = PER_PERSON.test(words), accident = PER_ACCIDENT.test(words);
  return c.amounts.length !== 1 || person === accident ? null : person ? "person" : "accident";
};

// The first limit on an in-force policy of one of `lines` whose label matches. A
// split limit recorded as two rows comes back as one, in per-person,
// per-accident order.
function findLimit(policies, lines, label) {
  for (const policy of policies) {
    if (!inForce(policy) || !lines.includes(key(policy))) continue;
    const matches = rows(policy).filter((c) => label.test(c.label))
      .map((c) => ({ label: c.label, limit: c.limit, recommended: c.recommended, amounts: limitAmounts(c.limit) })).filter((c) => c.amounts.length);
    if (!matches.length) continue;
    const person = matches.find((c) => part(c) === "person"), accident = matches.find((c) => part(c) === "accident");
    if (part(matches[0]) && person && accident) {
      const [a, b] = [person.amounts[0], accident.amounts[0]];
      return { policy, rows: [person, accident], limit: `${wholeUsd(a)} per person and ${wholeUsd(b)} per accident`, amounts: [a, b] };
    }
    const { limit, amounts } = matches[0];
    return { policy, rows: [matches[0]], limit, amounts, part: part(matches[0]) };
  }
  return null;
}

// The minimum for each of a liability limit's amounts. A split auto limit ("$100K / $300K")
// is compared part by part. One auto amount is the single limit only where the
// label says so; otherwise it is read as the per-person part, the lower bar,
// unless it is labelled as the per-accident one.
function minimums(found, min) {
  if (!min.person) return [min.single];
  if (found.amounts.length > 1) return [min.person, min.accident];
  if (/csl|combined|single/i.test(`${found.rows[0].label} ${found.limit}`)) return [min.single];
  return [found.part === "accident" ? min.accident : min.person];
}
const below = (found, min) => minimums(found, min).some((m, i) => found.amounts[i] < m);

// What the broker wrote on those rows, where it asks for more than the minimum:
// one finding must not hide the higher figure.
function higherAdvice(found, min) {
  const mins = minimums(found, min);
  const higher = found.rows.filter((c, i) => limitAmounts(c.recommended).some((w, k) => w > mins[i + k]));
  if (!higher.length) return "";
  return ` Your broker recommends ${higher.map((c) => higher.length > 1 ? `${c.recommended} for ${c.label}` : c.recommended).join(" and ")}.`;
}

const LIABILITY = {
  home: { lines: ["home", "dwelling", "condo", "renters"], label: /personal liability|^liability/i, what: "Personal liability" },
  auto: { lines: ["auto"], label: LABELS.autoLiability, what: "Auto liability" },
  watercraft: { lines: ["watercraft"], label: LABELS.boatLiability, what: "Boat liability" },
};

function liabilityMinimum(type, s, underUmbrella) {
  if (type === "home") return { single: underUmbrella ? s.underlyingHomeLiability : s.homeLiability };
  if (type === "watercraft") return { single: underUmbrella ? s.underlyingBoatLiability : s.boatLiability };
  return underUmbrella
    ? { single: s.underlyingAutoSingleLimit, person: s.underlyingAutoPerPerson, accident: s.underlyingAutoPerAccident }
    : { single: s.autoSingleLimit, person: s.autoPerPerson, accident: s.autoPerAccident };
}
const minimumText = (m) => m.person ? `${wholeUsd(m.person)} per person and ${wholeUsd(m.accident)} per accident` : wholeUsd(m.single);

const finding = (group, id, title, why, policy) => ({ group, id, title, why, policyId: policy ? policy.id : null });

const after = (p) => (nextTermText(p) ? ` ${nextTermText(p)}` : "");
const WHY_NOT = {
  ended: (c) => `The ${c.policy.line} policy that covered this has ended.${after(c.policy)}`,
  pending: (c) => `The ${c.policy.line} policy that covers this starts in ${c.policy.effectiveInDays} day${c.policy.effectiveInDays === 1 ? "" : "s"}.`,
  unclear: (c) => `The records don't say whether the ${c.policy.line} policy is in force.`,
};

// Everything that falls short on one asset. `around` is the entity's policies.
export function reviewAsset(asset, settings, around = []) {
  const s = standardsFrom(settings);
  const policies = asset.policies || [];
  const analysis = analyzeAsset(asset, settings, around);
  const covers = [...analysis.mustHave, ...analysis.recommended];
  const out = [];

  // A cover not in place, with the policy on file that explains why, if one does.
  const absent = (group, c) => ({
    ...finding(group, c.id, c.title, `${WHY_NOT[c.basis] ? `${WHY_NOT[c.basis](c)} ` : ""}${c.why}`, c.policy), basis: c.basis,
  });
  for (const c of covers.filter((x) => x.status === "gap")) out.push(absent("missing", c));

  // An ended policy nothing replaced, unless a missing cover already says so.
  const live = policies.filter(inForce);
  const told = new Set(out.map((f) => f.policyId).filter(Boolean));
  for (const p of policies.filter(hasEnded)) {
    if (told.has(p.id) || isReplaced(p, policies, around)) continue;
    out.push(finding("fix", `ended-${p.id}`, `${p.line} has ended`,
      nextTermText(p) ? `It is no longer in force.${after(p)} Ask whether you can be covered until then.`
        : "It is no longer in force and no other policy on file replaces it. Renew it, or confirm you no longer need it.", p));
  }
  for (const p of live) {
    if (awaitingRenewal(p)) {
      out.push(finding("fix", `renew-${p.id}`, `Confirm that ${p.line} renewed`,
        "It is set to renew automatically and its renewal date has passed, but the new dates are not on file.", p));
    } else if (p.renewalInDays <= s.renewalNoticeDays && !isRenewed(p) && nextTermText(p)) {
      out.push(finding("fix", `gap-${p.next.id}`, `${p.line} ends before its next term starts`,
        `It ends in ${p.renewalInDays} day${p.renewalInDays === 1 ? "" : "s"}.${after(p)} There is no cover between the two.`, p));
    } else if (!p.autoRenew && p.renewalInDays <= s.renewalNoticeDays && !isRenewed(p)) {
      out.push(finding("fix", `renew-${p.id}`, `${p.line} ends soon`,
        `It ends in ${p.renewalInDays} day${p.renewalInDays === 1 ? "" : "s"} and is not set to renew automatically, so the cover stops unless it is renewed.`, p));
    }
  }

  out.push(...amountFindings(asset, live, s));
  out.push(...liabilityFindings(asset, live, around, s));

  // Marked in place by hand, with no policy on file that shows it.
  const marked = covers.filter((c) => c.basis === "marked" && c.id !== "valuables-appraisal");
  if (marked.length) {
    const covers = marked.map((c) => c.title).join(", ");
    out.push({ ...finding("fix", "no-policy", "Marked in place, but not on a policy we hold",
      `No policy on file shows: ${covers}. Ask your broker to add the policy, or to confirm the cover.`), covers });
  }

  for (const c of covers.filter((x) => x.status === "suggested")) out.push(absent("consider", c));

  return {
    findings: out,
    inPlace: covers.filter((c) => c.status === "in-place").map((c) => c.title),
    analyzed: covers.length > 0,
  };
}

// What a valuables policy schedules in all: its own total where it states one,
// otherwise the items added up.
function scheduledFor(policy) {
  const items = rows(policy).map((c) => ({ total: /\btotal\b|aggregate/i.test(c.label), amount: limitAmounts(c.limit)[0] || 0 }))
    .filter((c) => c.amount);
  const totals = items.filter((c) => c.total).map((c) => c.amount);
  return totals.length ? Math.max(...totals) : items.reduce((sum, c) => sum + c.amount, 0);
}

// Limits against what the asset is worth.
function amountFindings(asset, live, s) {
  const out = [];
  const value = Number(asset.value) || 0;
  if (asset.type === "home") {
    const d = findLimit(live, ["home", "dwelling"], /dwelling/i);
    if (value && d && d.amounts[0] < value) {
      // Value includes the land and rebuild cost does not, so a small shortfall
      // is a question; below 80% many policies also cut what they pay on a claim.
      const far = d.amounts[0] < value * 0.8;
      out.push(finding(far ? "fix" : "consider", "limit-dwelling", "Dwelling limit is below the home's value",
        `The policy covers ${d.limit} and the value on file is ${wholeUsd(value)}. The right limit is the cost to rebuild, so ask for a rebuild estimate.`, d.policy));
    }
    // An excess flood policy adds to the first one.
    const floods = live.map((p) => findLimit([p], ["flood"], /building|dwelling/i)).filter(Boolean);
    const f = floods[0];
    const flood = floods.reduce((sum, x) => sum + x.amounts[0], 0);
    const covers = floods.length > 1 ? `The flood policies cover ${wholeUsd(flood)}` : f && `The flood policy covers ${f.limit}`;
    const need = (d && d.amounts[0]) || value;
    if (f && need) {
      const cap = Math.min(need, s.floodProgramBuilding);
      if (flood < cap) {
        out.push(finding("fix", "limit-flood", "Flood limit is below the home's value",
          `${covers} for the building, and up to ${wholeUsd(cap)} is available from the federal program.`, f.policy));
      } else if (flood < need) {
        out.push(finding("consider", "excess-flood", "Excess flood cover",
          `${covers} for the building, less than the home's ${wholeUsd(need)}. The federal program stops at ${wholeUsd(s.floodProgramBuilding)}; excess flood covers the rest.`, f.policy));
      }
    }
  }
  if (asset.type === "watercraft" && value) {
    const h = findLimit(live, ["watercraft"], LABELS.hull);
    if (h && h.amounts[0] < value) {
      out.push(finding("fix", "limit-hull", "Hull limit is below the boat's value",
        `The policy covers ${h.limit} and the value on file is ${wholeUsd(value)}.`, h.policy));
    }
  }
  if (asset.type === "valuables" && value) {
    const floaters = live.filter((p) => key(p) === "valuables");
    const total = floaters.reduce((sum, p) => sum + scheduledFor(p), 0);
    if (total && total < value) {
      out.push(finding("fix", "limit-valuables", "Scheduled items are below their value",
        `Items are scheduled for ${wholeUsd(total)} in all and the value on file is ${wholeUsd(value)}. Ask for a new appraisal if it is out of date.`, floaters[0]));
    }
  }
  return out;
}

// Liability against the house minimum, what an umbrella needs under it, and any
// higher figure the broker wrote on the policy. One finding per policy line.
function liabilityFindings(asset, live, around, s) {
  const out = [];
  const seen = new Set();
  const rule = Object.prototype.hasOwnProperty.call(LIABILITY, asset.type) ? LIABILITY[asset.type] : null;
  const found = rule && findLimit(live, rule.lines, rule.label);
  if (found) {
    const umbrella = around.some((p) => isUmbrella(p) && inForce(p));
    const min = liabilityMinimum(asset.type, s, false);
    const under = liabilityMinimum(asset.type, s, true);
    if (below(found, min)) {
      // Every higher figure is named here, so meeting our minimum is not
      // mistaken for meeting them all.
      const base = minimums(found, min);
      const more = umbrella && minimums(found, under).some((m, i) => m > base[i]);
      const alsoUnder = more ? ` With your umbrella, its insurer usually asks for ${minimumText(under)} underneath.` : "";
      out.push(finding("fix", "limit-liability", `${rule.what} is below our minimum`,
        `The policy covers ${found.limit}. We look for at least ${minimumText(min)}.${alsoUnder}${higherAdvice(found, more ? under : min)}`, found.policy));
    } else if (umbrella && below(found, under)) {
      out.push(finding("fix", "limit-liability", `${rule.what} is too low for the umbrella`,
        `The policy covers ${found.limit}. Umbrella insurers usually ask for ${minimumText(under)} underneath, and you would pay the difference yourself.${higherAdvice(found, under)}`, found.policy));
    }
    if (out.length) found.rows.forEach((c) => seen.add(`${found.policy.id}|${c.label}`));
  }
  for (const p of live) {
    // A decision about it outlives the term, and the place of the row, so the id is made of
    // the first term and the row's label.
    const first = firstTerm(p).id, ids = new Map();
    rows(p).forEach((c) => {
      const label = String(c.label || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80), n = (ids.get(label) || 0) + 1;
      ids.set(label, n);
      const want = limitAmounts(c.recommended), have = limitAmounts(c.limit);
      if (!want.length || !have.length || !want.some((w, k) => have[k] != null && have[k] < w) || seen.has(`${p.id}|${c.label}`)) return;
      out.push(finding("fix", `recommended-${first}-${label}${n > 1 ? `-${n}` : ""}`, `${c.label} is below the recommended limit`,
        `The policy covers ${c.limit}. Your broker recommends ${c.recommended}.`, p));
    });
  }
  return out;
}

const GROUP_WEIGHT = { missing: 100, fix: 10, consider: 1 };
const weigh = (findings) => findings.reduce((n, f) => n + GROUP_WEIGHT[f.group], 0);

// Every asset of every entity, worst first, plus what only shows when a whole
// household is looked at together.
export function reviewEntities(entities, settings) {
  const items = [];
  const totals = { missing: 0, fix: 0, consider: 0, assets: 0, met: 0 };
  for (const entity of entities || []) {
    const around = entityPolicies(entity);
    for (const asset of entity.assets || []) {
      const review = reviewAsset(asset, settings, around);
      review.findings.push(...householdFindings(entity, asset, around, review.findings, settings), ...coOwnerFindings(entity, asset));
      const met = review.analyzed && !review.findings.some((f) => f.group !== "consider");
      items.push({ entity, asset, ...review, met });
      totals.assets += 1;
      if (met) totals.met += 1;
      for (const f of review.findings) totals[f.group] += 1;
    }
  }
  items.sort((a, b) => weigh(b.findings) - weigh(a.findings));
  return { items, totals };
}

// Several vehicles raise the case for an umbrella even when no home does. Shown
// once, on the first vehicle.
function householdFindings(entity, asset, around, findings, settings) {
  const min = Number(((settings || {}).residential || {}).umbrellaVehicleCount);
  const autos = (entity.assets || []).filter((a) => a.type === "auto");
  if (!(min > 0) || autos.length < min || autos[0] !== asset) return [];
  // One that has not started counts: the client has already bought it.
  if (around.some((p) => isUmbrella(p) && (!hasEnded(p) || daysToNext(p) > 0))) return [];
  const homeAsks = (entity.assets || []).some((a) => analyzeAsset(a, settings, around).recommended.some((c) => c.id === "umbrella"));
  if (homeAsks || findings.some((f) => f.id === "umbrella")) return [];
  return [finding("consider", "umbrella", "Umbrella insurance",
    `${autos.length} vehicles raise the chance of a claim larger than one policy pays. An umbrella adds liability cover above all of them.`)];
}

// Something a couple owns together, on a policy that names only one of them. It is about
// who the policy protects, not what it covers, so it says "may": many forms take in a
// spouse who lives there without naming them.
export const CO_OWNER = "co-owner";
function coOwnerFindings(entity, asset) {
  const check = coOwnerCheck(asset, entity);
  if (!check) return [];
  const one = (policies) => (policies.length === 1 ? policies[0] : null);
  if (check.unnamed.length) {
    return [finding("fix", CO_OWNER, "A policy may not name both owners",
      `${check.owners.join(" and ")} own this together. ${unnamedText(check)} Some policies also cover a spouse who lives with you, so ask whether yours does or whether the name should be added.`, one(check.unnamed.map((u) => u.policy)))];
  }
  if (!check.blank.length) return [];
  return [finding("consider", CO_OWNER, "Check that the policy names both owners",
    `${check.owners.join(" and ")} own this together. ${blankText(check)}`, one(check.blank))];
}

// The request a client sends about one finding, looked up again by its id so the
// link carries ids only. `context` names the finding, and stays the same when the
// client rewrites the subject or a day count moves, so an open request can be
// matched to it (askedAbout).
export function requestFor(item, findingId) {
  const { asset } = item;
  const f = findingId ? item.findings.find((x) => x.id === findingId) : null;
  if (!f) return { subject: `Review cover for ${asset.name}`.slice(0, SUBJECT_MAX), message: "", context: asset.name.slice(0, CONTEXT_MAX), policyId: null };
  const ask = f.basis === "pending" ? "Can I be covered until then?"
    : f.group === "missing" ? "I'd like to add this cover."
    : f.group === "fix" ? "Please help me put this right."
      : "I'd like to know whether this makes sense for me, and what it would cost.";
  return {
    subject: `${f.title}: ${asset.name}`.slice(0, SUBJECT_MAX),
    message: `From my coverage review of ${asset.name}:\n\n${f.title}. ${f.why}\n\n${ask}`,
    context: `${f.title} · ${asset.name}`.slice(0, CONTEXT_MAX),
    policyId: f.policyId,
  };
}

// Two policies of one line give findings with the same words, so where both the
// finding and the request name a policy, it must be the same one.
export function askedAbout(item, findingId, openRequests) {
  const { context, policyId } = requestFor(item, findingId);
  // Asked about one term, it is asked about the next.
  const policy = policyId && item.entity.assets.flatMap((a) => a.policies || []).find((p) => p.id === policyId);
  const ids = policy ? termsOf(policy).map((p) => p.id) : [policyId];
  return (openRequests || []).some((r) => r.assetId === item.asset.id && r.context === context
    && (!policyId || !r.policyId || ids.includes(r.policyId)));
}

// The standard in words, one row per asset type, for the "How we check" table.
export function standardRows(settings) {
  const s = standardsFrom(settings);
  const must = (type) => mustHaveFor(type).map((c) => c.title).join(", ");
  const auto = liabilityMinimum("auto", s, false);
  return [
    { type: "home", carries: `${must("home")}. Belongings are left out for a home you rent out. Flood in a flood zone, and an umbrella above the value your broker sets`,
      limits: `Dwelling at the cost to rebuild. Liability at least ${wholeUsd(s.homeLiability)}` },
    { type: "auto", carries: must("auto"), limits: `Liability at least ${minimumText(auto)}` },
    { type: "watercraft", carries: must("watercraft"), limits: `Hull at the boat's value. Liability at least ${wholeUsd(s.boatLiability)}` },
    { type: "valuables", carries: must("valuables"), limits: "Scheduled at the full value of the items" },
    { type: "commercial-space", carries: `${must("commercial-space")}. Workers' compensation with staff`, limits: "Any higher limit your broker recommends" },
    { type: "commercial-auto", carries: must("commercial-auto"), limits: "Any higher limit your broker recommends" },
    { type: "business", carries: `${must("business")}. Workers' compensation with staff`, limits: "Any higher limit your broker recommends" },
  ];
}
