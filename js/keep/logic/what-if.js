// logic/what-if.js — pure: "what if this happened?" Which policy on file would
// respond to an event, and how a loss of a given size would split between it, an
// umbrella policy and the client.
//
// It reads only what is on file: a policy that is not in force pays nothing, and
// a limit or deductible that is missing or not an amount is said to be so, never
// guessed, and a cover listed as not carried pays nothing. The policy wording decides a real claim, and the page says that too.

import { FOR_BUSINESS, FOR_PERSONAL, NOT_COVERED, TAKES_AWAY, entityPolicies, inForce } from "./analysis.js";
import { policyPresentation } from "./policies.js";

const isLine = (...keys) => (p) => keys.includes(policyPresentation(p).key);
const property = isLine("home", "dwelling", "condo");
const vehicle = isLine("auto", "commercial-auto");
const business = (p) => isLine("business", "liability", "other")(p) && !/cyber|employment|director|pollution|liquor/i.test(p.line || "");

const carried = (c) => !NOT_COVERED.test(c.limit || "");
// A wider policy that lists this cover by name, such as a home policy with an
// earthquake limit.
const listing = (line, re) => (p) => line(p) && (p.coverages || []).some((c) => re.test(c.label || "") && carried(c));

const cyberPolicy = (p) => /cyber/i.test(p.line || "");

// ── Reading labels ──────────────────────────────────────────────────────────
// Labels are free text, and many share a word with a cover they are not: "Building
// ordinance", "Dog liability", "Theft of jewelry". So a label counts only when EVERY
// word in it is known: one of `names`, `also`, or a word that only frames a label. One
// with any other word is not used, and the page says the amount isn't on file.
const FRAME = "a declined rejected waived all and any by claim coverage cover covered damage each endorsement excluded excludes exclusion for from limit loss losses no not occurrence of on or per peril policy sub sublimit the to waiver".split(" ");
const whole = (names, also = []) => ({
  test: (text) => {
    const words = String(text).toLowerCase().match(/[a-z]+/g) || [];
    return words.some((w) => names.includes(w)) && words.every((w) => names.includes(w) || also.includes(w) || FRAME.includes(w));
  },
});
const not = (re, label) => ({ test: (text) => !re.test(text) && label.test(text) });

const FIRE = whole(["fire"], ["lightning"]);
// On a business policy "Fire damage" is the liability for premises it rents, so only
// a plain fire limit is the property's.
const BUSINESS_FIRE = not(/damage/i, FIRE);
const THEFT = whole(["theft", "burglary", "stolen"], ["personal", "property", "belongings", "contents"]);
const STORM = whole(["wind", "windstorm", "hurricane", "hurricanes", "storm"], ["hail", "hailstorm", "named", "tropical"]);
const BUILDING_WORDS = ["dwelling", "building", "buildings", "structure"];
const FLOOD = whole(["flood", "floods", "flooding"], BUILDING_WORDS);
const QUAKE = whole(["earthquake", "earthquakes", "quake"], ["earth", "movement", ...BUILDING_WORDS]);
const CYBER = whole(["cyber", "breach"], ["insurance", "data", "liability", "security", "privacy", "network", "response", "incident"]);

const DWELLING = whole(["dwelling", "building", "buildings"], ["home", "house", "main", "structure", "replacement", "cost", "value"]);
const BELONGINGS = whole(["personal", "contents", "belongings"], ["property", "household", "replacement", "cost", "value"]);
const PREMISES_PROPERTY = not(/property damage/i, whole(["building", "buildings", "property", "contents"], ["business", "commercial", "personal", "replacement", "cost", "value"]));
const LOST_INCOME = whole(["income", "interruption"], ["business", "extra", "expense", "expenses"]);
const HULL = [whole(["hull"], ["physical", "boat", "vessel", "watercraft", "agreed", "value", "machinery", "equipment", "motor", "engine"]),
  whole(["physical", "agreed", "boat", "vessel", "watercraft"], ["value"])];
// Medical and lost pay: "Workers compensation", "Statutory benefits".
const WORKERS = whole(["workers", "worker", "workmens", "workmen", "employee", "employees", "compensation", "comp", "statutory"], ["s", "benefits", "injury", "medical", "state", "law"]);
const VEHICLE = ["auto", "automobile", "vehicle", "car"];
const COLLISION = whole(["collision"], ["comprehensive", "comp", ...VEHICLE]);
const NOT_COLLISION = whole(["comprehensive", "comp", "other"], ["than", "collision", "theft", ...VEHICLE]);
const VEHICLE_DAMAGE = whole(["physical"], VEHICLE);

// The cover for hurting someone else, best row first: for one person, then for bodily
// injury, then liability of the `kind`. Property damage alone is not an injury, and an
// aggregate is the most for the whole year, not for one claim.
const liabilityFor = (...kind) => {
  const also = ["injury", "third", "party", ...kind];
  return [
    not(/^(?!.*person)/i, whole(["bodily"], [...also, "liability", "person"])),
    whole(["bodily"], [...also, "liability", "property", "person", "accident"]),
    whole(["liability"], [...also, "accident", "csl", "combined", "single"]),
    whole(["csl", "combined"], [...also, "single"]),
    whole(["occurrence"], [...also, "aggregate"]),
  ];
};
// Injury to someone else as a whole, which every liability event here is.
const BODILY = whole(["bodily"], ["injury", "liability", "person", "accident"]);
const anyOf = (labels) => ({ test: (text) => labels.some((l) => l.test(text)) });
const HOME_LIABILITY = liabilityFor("personal", "premises", "home", "homeowners", "family");
const OTHERS_HURT = liabilityFor("commercial", ...VEHICLE);
const BOAT_LIABILITY = [...liabilityFor("watercraft", "boat", "vessel", "marine", "personal"), whole(["indemnity"], ["protection"])];
const PREMISES = liabilityFor("general", "premises", "commercial", "public", "business");
// On a policy for one thing only, a label that names no cover is about that thing.
const PLAIN = whole(["deductible", "retention", "claim", "occurrence", "event"], ["self", "insured"]);
const PLAIN_LIMIT = whole(["limit", "claim", "occurrence", "event"], ["aggregate", "liability"]);
// The deductible for anything without one of its own.
const ALL_PERIL = not(/property damage/i, whole(["peril", "perils", "aop", "property", "deductible", "building", "dwelling"], ["other", "standard"]));

// Per event: `line` picks the policies that respond, best first; `cover` finds
// the limit, a pattern or several tried in turn; `named` is the event in the
// policy's own words, which a policy can turn down while carrying the building;
// `deductible` the deductible, trying each pattern in turn, then `plain`, a pair of the
// policies that cover nothing else and the row they may give no name to; on the `any`
// policies any cover will do; `share` or `start` is
// where the slider begins and `max` where it ends, from the asset's value.
// `liability` events can reach an umbrella. `wide` ones are covered by a policy on any
// asset of the same owner, as in analysis.js. `why` is said when nothing responds.
const EVENTS = {
  home: [
    { id: "fire", label: "A fire", line: [property], named: FIRE, cover: [FIRE, DWELLING], deductible: [FIRE, ALL_PERIL], share: 0.35 },
    { id: "storm", label: "A hurricane or windstorm", line: [isLine("windstorm"), property], named: STORM, cover: [STORM, DWELLING], deductible: [STORM, ALL_PERIL], share: 0.25, wind: true },
    { id: "flood", label: "A flood", line: [isLine("flood"), listing(property, FLOOD)], named: FLOOD, cover: [FLOOD, DWELLING], deductible: [FLOOD, DWELLING, ALL_PERIL], share: 0.35, why: "Standard home policies exclude flooding. It takes a flood policy." },
    { id: "theft", label: "Belongings are stolen", line: [property, isLine("renters")], named: THEFT, cover: [THEFT, BELONGINGS], deductible: [THEFT, ALL_PERIL], start: 25000, max: 250000 },
    { id: "quake", label: "An earthquake", line: [(p) => /quake/i.test(p.line || ""), listing(property, QUAKE)], named: QUAKE, cover: [QUAKE, DWELLING], deductible: [QUAKE, DWELLING, ALL_PERIL], share: 0.35, why: "Standard home policies exclude earthquakes. It takes an earthquake policy." },
    { id: "injury", label: "Someone is hurt there and sues", line: [property, isLine("renters")], named: anyOf(HOME_LIABILITY), cover: HOME_LIABILITY, deductible: HOME_LIABILITY, liability: true, start: 750000, max: 3000000 },
  ],
  auto: [
    { id: "crash", label: "You cause a crash and someone is hurt", line: [vehicle], named: anyOf(OTHERS_HURT), cover: OTHERS_HURT, deductible: OTHERS_HURT, liability: true, start: 500000, max: 3000000 },
    { id: "damage", label: "It is damaged in a crash", line: [vehicle], named: anyOf([COLLISION, VEHICLE_DAMAGE]), cover: [COLLISION, VEHICLE_DAMAGE], deductible: [COLLISION, VEHICLE_DAMAGE, ALL_PERIL], share: 0.4, start: 15000, max: 80000 },
    { id: "stolen", label: "It is stolen, or damaged by hail", line: [vehicle], named: anyOf([NOT_COLLISION, VEHICLE_DAMAGE, whole(["theft"], VEHICLE)]), cover: [NOT_COLLISION, VEHICLE_DAMAGE], deductible: [NOT_COLLISION, VEHICLE_DAMAGE, ALL_PERIL], share: 1, start: 30000, max: 80000 },
  ],
  watercraft: [
    { id: "damage", label: "It is damaged or sinks", line: [isLine("watercraft")], named: anyOf(HULL), cover: HULL, deductible: [...HULL, ALL_PERIL], share: 0.5, start: 40000, max: 200000, why: "Most home policies cover a boat for very little, if at all." },
    { id: "injury", label: "Someone is hurt on the water", line: [isLine("watercraft")], named: anyOf(BOAT_LIABILITY), cover: BOAT_LIABILITY, deductible: BOAT_LIABILITY, liability: true, start: 500000, max: 3000000 },
  ],
  valuables: [
    { id: "stolen", label: "They are lost or stolen", line: [isLine("valuables")], named: THEFT, every: true, deductible: [THEFT, ALL_PERIL], share: 1, start: 10000, max: 100000, why: "Home policies often stop at a few thousand dollars for jewelry and collectibles." },
  ],
  business: [
    { id: "fire", label: "A fire damages the premises", line: [business], named: BUSINESS_FIRE, cover: [BUSINESS_FIRE, PREMISES_PROPERTY], deductible: [BUSINESS_FIRE, ALL_PERIL], start: 150000, max: 1000000 },
    { id: "injury", label: "A customer is hurt and sues", line: [business], named: anyOf(PREMISES), cover: PREMISES, deductible: PREMISES, plain: [isLine("liability"), PLAIN], liability: true, start: 750000, max: 4000000 },
    { id: "closed", label: "The business has to close for months", line: [business], named: LOST_INCOME, cover: LOST_INCOME, deductible: [LOST_INCOME, whole(["waiting"], ["period", "time", "hours", "business", "income", "interruption"])], start: 60000, max: 500000 },
    { id: "worker", label: "An employee is hurt at work", line: [isLine("workers")], named: WORKERS, statutory: true, deductible: [WORKERS], plain: [isLine("workers"), PLAIN], wide: true, start: 80000, max: 1000000, why: "Workers' compensation pays for this, and nearly every state requires it." },
    { id: "hack", label: "Customer data is stolen online", line: [cyberPolicy, listing(business, CYBER)], named: CYBER, cover: CYBER, any: [cyberPolicy, PLAIN_LIMIT], deductible: [CYBER], plain: [cyberPolicy, PLAIN], wide: true, start: 120000, max: 1000000, why: "General liability policies usually exclude data breaches." },
  ],
};
EVENTS["commercial-auto"] = EVENTS.auto;
EVENTS["commercial-space"] = EVENTS.business;

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
export const eventsFor = (asset) => (has(EVENTS, asset.type) ? EVENTS[asset.type] : []);

// "$1M / $2M" → 1000000 (the first amount is per event), "2% ($18,400)" → 18400,
// "$180,000" → 180000; no amount → null.
export function firstAmount(text) {
  const m = String(text == null ? "" : text).match(/\$\s*([\d,]+(?:\.\d+)?)\s*(k|m|million)?\b/i);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] || "").toLowerCase();
  return Math.round(n * (unit === "k" ? 1e3 : unit ? 1e6 : 1));
}

// The most a limit pays for one event, or null when its words make the amount something
// else, such as "$10,000 per item", "$5,000 per month" or "80% of $500,000".
const LIMIT_WORDS = "a accident actual acv aggregate agreed amount and any bi bodily cash claim combined cost csl each event for home injury k limit liability loss m maximum max million occurrence of one or pd per person policy property damage replacement single stated the to total up value".split(" ");
const wordsIn = (text) => String(text || "").toLowerCase().match(/[a-z]+/g) || [];
const plainLimit = (text) => !/%/.test(text) && wordsIn(text).every((w) => LIMIT_WORDS.includes(w));
const limitAmount = (text) => (plainLimit(text) ? firstAmount(text) : null);

// The deductible row this names. "Fire deductible" is the fire's, but a "Fire deductible
// waiver" endorsement is not about the cover, so the word is dropped only here.
const deductibleRow = (policy, re) => (policy.deductibles || []).find(([label]) => re.test(String(label || "").replace(/(?!^)\bdeductible\b/gi, "")));

// Words beside a percentage that don't say what it is a percentage of.
const PERCENT_WORDS = "a amount any applies at but by coverage each event greater higher hurricane is least less lesser limit lower max maximum min minimum more most named not occurrence of or per policy hail quake earthquake flood storm subject than the to up whichever wind with".split(" ");
const DEDUCTIBLE_WORDS = ["deductible", "retention", "self", "insured", "all", "other", "peril", "perils", "flat"];

// The deductible an event meets: { amount, text }, null with none on file. `amount` is
// null when the one on file can't be worked out. A percentage with no amount beside it
// is of the building's limit, as property policies state it, even when wind has a
// limit of its own; "of the loss" is of the loss.
function deductibleFor(policy, event, limit, loss) {
  const plain = event.plain && event.plain[0](policy) ? [event.plain[1]] : [];
  // The event's own deductible stands even when it is unclear: the general one is
  // not what applies.
  const row = [...(event.deductible || []), ...plain].map((re) => deductibleRow(policy, re)).find(Boolean);
  if (!row) return null;
  const text = String(row[1] == null ? "" : row[1]), dollars = firstAmount(text), pct = text.match(/([\d.]+)\s*%/);
  const known = (amount) => ({ amount, text }), unknown = known(null), has = (re) => re.test(text);
  if (NOT_COVERED.test(text)) return known(0);
  // Only simple forms are read: one amount and one percentage at most, not added up.
  // Any other wording is unknown, never guessed.
  const count = (re) => (text.match(re) || []).length;
  if (count(/\$/g) > 1 || count(/%/g) > 1) return unknown;
  // "$100 per day" is not what one event costs.
  if (!pct) return wordsIn(text).every((w) => [...LIMIT_WORDS, ...PERCENT_WORDS, ...DEDUCTIBLE_WORDS].includes(w)) ? known(dollars) : unknown;
  if (has(/\bplus\b|\+|\band\b|in addition/i)) return unknown;

  // What it is a percentage of: the loss, the building, or an amount written after
  // "of". Anything else it names, such as "10% of personal property", is not known.
  const building = (policy.coverages || []).find((c) => DWELLING.test(c.label || "") && limitAmount(c.limit));
  const words = wordsIn(text).filter((w) => !PERCENT_WORDS.includes(w));
  const only = (list) => words.every((w) => list.includes(w));
  const ofAmount = has(/%\s*of\s*\$/);
  const base = ofAmount ? dollars : words.length && only(["loss", "losses", "claim"]) ? loss
    : !only([...BUILDING_WORDS, "replacement", "cost"]) ? null
      : building ? limitAmount(building.limit) : words.length ? null : limit;
  const share = base == null ? null : Math.round((base * Number(pct[1])) / 100);
  const least = has(/minimum|\bmin\b|at least|greater|higher|not less/i), most = has(/maximum|\bmax\b|at most|up to|lesser|lower|not more/i);
  const bounded = least || most || has(/\bor\b/i);
  if (dollars == null || ofAmount) return bounded ? unknown : known(share);
  if (bounded) return share == null || least === most ? unknown : known(least ? Math.max(share, dollars) : Math.min(share, dollars));
  // "$10,000 (2% of dwelling)" says what it works out to. So does "2% ($18,400)", but
  // the amount in "2% of dwelling ($500,000)" is what the percentage is of.
  if (has(/\$[^$%]*\([^$%]*%/)) return known(dollars);
  if (!has(/%[^$%]*[(=:]\s*\$/)) return unknown;
  if (share != null && (dollars === share || dollars === base)) return known(share);
  return has(/%\s*of\b/i) || words.length ? unknown : known(dollars);
}

// The policy's row for this event, in the order the event asks. One that carries
// the cover wins over one that says it doesn't, and one that only says "Included"
// is under the next row's limit.
const included = (c) => /^\s*(included|covered|yes)\b/i.test(c.limit || "");
function coverRow(policy, event) {
  const matches = [].concat(event.cover || [], event.any && event.any[0](policy) ? event.any[1] : []).flatMap((re) => (policy.coverages || []).filter((c) => re.test(c.label || "")));
  const has = matches.filter(carried);
  return has.find((c) => !included(c)) || has[0] || matches[0] || null;
}

const takenAway = (policy, re) => (policy.endorsements || []).some((e) => typeof e === "string" && re.test(e) && TAKES_AWAY.test(e));

// Is everything with this label turned down? An endorsement changes the policy, so it
// stands over a row that still lists the cover.
function turnsDown(policy, label) {
  const rows = (policy.coverages || []).filter((c) => label.test(c.label || ""));
  return (rows.length > 0 && !rows.some(carried)) || takenAway(policy, label);
}

// Does the policy turn this down: the event by name, or the cover it would come under?
function refuses(policy, event) {
  if (event.named && turnsDown(policy, event.named)) return true;
  if (event.liability && turnsDown(policy, BODILY)) return true;
  if (event.every && noSchedule(policy)) return true;
  const row = coverRow(policy, event);
  return Boolean(row) && !carried(row);
}

// The policy that responds: the first that lists the cover, or else the first that
// might and says nothing about it. Also the closest one that would have: one that
// has ended, or one that turns this down.
function responding(asset, entity, event) {
  const own = asset.policies || [];
  const all = event.wide ? [...new Set([...own, ...entityPolicies(entity)])] : own;
  const wind = all.some(isLine("windstorm"));
  let ended = null, refused = null, silent = null;
  for (const line of event.line) {
    for (const p of all.filter(line)) {
      // With a separate wind policy on file, a home policy covers wind only if
      // it names wind itself.
      if (event.wind && wind && property(p) && !deductibleRow(p, STORM) && !listing(property, STORM)(p)) continue;
      if (!inForce(p)) ended = ended || p;
      else if (refuses(p, event)) refused = refused || p;
      else if (!event.cover || coverRow(p, event)) return { policy: p, ended, refused };
      else silent = silent || p;
    }
  }
  return { policy: silent, ended, refused };
}

// The deductible a storm meets, for a warning to state before one arrives:
// { policy, ended, refused, name, deductible }. A policy may list one for wind and hail
// and another for hurricanes: the hurricane's comes first, and `name` says which it is.
// `deductible` is null when the policy has none for wind of its own.
export function stormDeductible(asset, entity) {
  const event = eventsFor(asset).find((e) => e.id === "storm");
  if (!event) return null;
  const { policy, ended, refused } = responding(asset, entity, event);
  const rows = ((policy && policy.deductibles) || []).filter((r) => deductibleRow({ deductibles: [r] }, STORM));
  const named = (re) => rows.find(([label]) => re.test(label));
  const mine = named(/hurricane/i) || named(/named storm/i) || rows[0];
  const own = policy && (isLine("windstorm")(policy) || mine);
  const name = !own || (mine && /hurricane/i.test(mine[0])) ? "Hurricane" : mine && /named storm/i.test(mine[0]) ? "Named storm" : "Wind";
  const row = own && coverRow(policy, event);
  const only = mine ? { ...policy, deductibles: [mine] } : policy;
  return { policy, ended, refused, name, deductible: own ? deductibleFor(only, event, row ? limitAmount(row.limit) : null, null) : null };
}

// Where the slider starts and ends for this asset.
export function lossRange(asset, event) {
  const value = asset.value > 0 ? asset.value : null;
  const max = event.share && value ? value : event.max || 500000;
  const start = event.share && value ? value * event.share : event.start || max * 0.3;
  const step = max > 1000000 ? 25000 : max > 100000 ? 5000 : 500;
  const round = (n) => Math.max(step, Math.round(n / step) * step);
  return { step, start: round(start), max: round(max) };
}

// What an umbrella policy may call the kind of asset someone can be sued over.
const AUTO = ["auto", "autos", "automobile", "vehicle", "vehicles", "motor"], PREMISES_WORDS = ["general", "premises", "business"];
const KIND_WORDS = {
  home: ["home", "homeowners", "premises", "residence", "residential", "rental"], auto: AUTO, "commercial-auto": AUTO,
  watercraft: ["watercraft", "boat", "boats", "vessel", "marine"], business: PREMISES_WORDS, "commercial-space": PREMISES_WORDS,
};
// All of that kind, and not a part of it such as "Watercraft racing liability".
const ofKind = (type) => whole(KIND_WORDS[type], ["liability", "aircraft", "personal", "commercial", "owned"]);
const isCommercial = (type) => /^(business|commercial)/.test(type);

const GENERAL = anyOf([whole(["umbrella", "excess"], ["personal", "commercial", "general", "liability", "combined", "single"]), ...liabilityFor("personal", "commercial", "general", "umbrella", "excess")]);

// An umbrella is for the household or for the business, and it may turn down injuries
// altogether, or one kind of asset while covering the rest.
function umbrellaReaches(policy, asset) {
  if ((isCommercial(asset.type) ? FOR_PERSONAL : FOR_BUSINESS).test(policy.line)) return false;
  return ![ofKind(asset.type), GENERAL, BODILY].some((label) => turnsDown(policy, label));
}

// The umbrella's limit for this kind of asset, or else its general one. Not the part
// of each loss it leaves to the client, the most for a year, or another kind's limit.
function umbrellaLimit(policy, asset) {
  const rows = policy.coverages || [];
  const own = rows.filter((c) => ofKind(asset.type).test(c.label || "") && carried(c) && !included(c));
  const general = rows.filter((c) => GENERAL.test(c.label || ""));
  const row = own.length ? own.find((c) => limitAmount(c.limit)) : general.find((c) => limitAmount(c.limit));
  return row ? limitAmount(row.limit) : null;
}

// What a schedule of valuables pays for all of it: the row for the whole schedule where
// there is one, or else its items added up. A limit for each item, two such rows, or an
// item without an amount leaves it unknown.
const WHOLE_SCHEDULE = whole(["total", "schedule", "scheduled", "blanket", "aggregate", "combined", "limit", "property", "articles", "items", "valuables"], ["personal", "value", "overall", "amount"]);
function scheduledLimit(rows) {
  const totals = rows.filter((c) => WHOLE_SCHEDULE.test(c.label || ""));
  const amounts = (totals.length ? totals : rows).map((c) => limitAmount(c.limit));
  if (!amounts.length || totals.length > 1 || amounts.includes(null) || rows.some((c) => /(per|each|any one|single) /i.test(`${c.label} ${c.limit} `))) return null;
  return amounts.reduce((sum, n) => sum + n, 0);
}

// "Total scheduled: Not covered", with no priced item beside it. Turning down only the
// blanket part says nothing about an item listed without its amount.
function noSchedule(policy) {
  const rest = (policy.coverages || []).filter(carried);
  return turnsDown(policy, WHOLE_SCHEDULE) && !rest.some((c) => limitAmount(c.limit) != null) && (rest.every(included) || !turnsDown(policy, /blanket/i));
}

// → { policy, ended, refused, umbrella, limit, limitText, deductible, pays, umbrellaPays, you, note }
// `you` is null when a policy or an umbrella responds, or may, but what it pays isn't an
// amount on file; `pays` or `umbrellaPays` is null too, for the one that isn't known.
export function whatIf({ asset, entity, event, loss }) {
  const { policy, ended, refused } = responding(asset, entity, event);
  const none = { policy: null, ended, refused, umbrella: null, limit: null, limitText: "", deductible: null, pays: 0, umbrellaPays: 0, you: loss, note: event.why || "" };
  if (!policy) return none;
  const rows = policy.coverages || [];
  let limit = null, limitText = "", note = "";
  if (event.statutory) {
    limitText = "Set by state law";
  } else if (event.every) {
    limit = scheduledLimit(rows.filter(carried));
    limitText = limit == null ? "" : `$${limit.toLocaleString("en-US")} for everything listed`;
  } else {
    const row = coverRow(policy, event);
    if (row) {
      limitText = String(row.limit || "");
      limit = limitAmount(limitText);
      if (/acv|actual cash/i.test(limitText) && plainLimit(limitText)) {
        // An amount beside it is the most it pays, however much the asset is worth.
        if (limit == null) limitText = "Actual cash value";
        limit = asset.value > 0 ? Math.min(asset.value, limit == null ? Infinity : limit) : null;
        note = "This pays what the vehicle is worth on the day, after wear and age.";
      }
    }
  }
  const deductible = deductibleFor(policy, event, limit, loss);
  // Words such as "12 months" are not an amount, and never read as "no limit".
  if (limit == null && !event.statutory) {
    return { ...none, policy, limitText, deductible, pays: null, you: null, note: !limitText ? "The amount this policy pays for this isn't on file. Your broker can tell you."
      : note ? `${note} Add an estimated value to it to see an amount.`
        : `The limit on file is "${limitText}", not an amount. Your broker can tell you what it would pay.` };
  }

  if (deductible && deductible.amount == null) {
    return { ...none, policy, limit, limitText, deductible, pays: null, you: null, note: `The deductible on file is "${deductible.text}", not an amount. Your broker can tell you what is left to pay.` };
  }
  const first = Math.min(loss, deductible ? deductible.amount : 0);
  const after = loss - first;
  const pays = event.statutory ? after : Math.min(after, limit);
  let you = loss - pays, umbrellaPays = 0, umbrella = null;
  if (event.liability && you > first) {
    const all = (entity ? entity.assets : [asset]).flatMap((a) => a.policies || []).filter((p) => isLine("umbrella")(p) && inForce(p));
    const umbrellas = all.filter((p) => umbrellaReaches(p, asset));
    if (all.length && !umbrellas.length) note = "Your umbrella policy is not counted: what is on file says it doesn't cover this.";
    const top = (p) => umbrellaLimit(p, asset);
    umbrella = umbrellas.find((p) => top(p) != null) || umbrellas[0] || null;
    if (umbrella && top(umbrella) == null) {
      const usd = (n) => `$${n.toLocaleString("en-US")}`;
      return { ...none, policy, umbrella, limit, limitText, pays, umbrellaPays: null, you: null, note: `Your ${policy.line} policy would pay ${usd(pays)}. The limit of your umbrella policy isn't on file, so how much of the other ${usd(you - first)} it would pay isn't known.` };
    }
    // The deductible stays the client's: an umbrella pays above the policy's limit.
    umbrellaPays = umbrella ? Math.min(you - first, top(umbrella)) : 0;
    you -= umbrellaPays;
  }
  return { policy, ended, refused, umbrella, limit, limitText, deductible, pays, umbrellaPays, you, note };
}
