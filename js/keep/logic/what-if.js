// logic/what-if.js — pure: "what if this happened?" Which policy on file would
// respond to an event, and how a loss of a given size would split between it, an
// umbrella policy and the client.
//
// It reads only what is on file: a policy that is not in force pays nothing, and
// a limit or deductible that is missing or not an amount is said to be so, never
// guessed, and a cover listed as not carried pays nothing. The policy wording decides a real claim, and the page says that too.

import { NOT_COVERED, TAKES_AWAY, entityPolicies } from "./analysis.js";
import { policyKind, policyPresentation } from "./policies.js";

const inForce = (p) => ["ok", "warn"].includes(policyKind(p));
const isLine = (...keys) => (p) => keys.includes(policyPresentation(p).key);
const property = isLine("home", "dwelling", "condo");
const vehicle = isLine("auto", "commercial-auto");
const business = (p) => isLine("business", "liability", "other")(p) && !/cyber|employment|director|pollution|liquor/i.test(p.line || "");

const carried = (c) => !NOT_COVERED.test(c.limit || "");
// A wider policy that lists this cover by name, such as a home policy with an
// earthquake limit.
const listing = (line, re) => (p) => line(p) && (p.coverages || []).some((c) => re.test(c.label || "") && carried(c));

// The cover for hurting someone else, best row first. Uninsured motorist cover is
// for the client's own injuries, and property damage is not an injury.
const OTHERS_HURT = [/^(?!.*(insured motorist|\bUI?M\b)).*bodily.*(per|each) person/i, /^(?!.*(insured motorist|\bUI?M\b)).*bodily/i, /\bcsl\b|combined single/i, /^(?!.*(property damage|insured motorist)).*liability/i];
// An aggregate is the most for the whole year, not for one claim.
const NOT_PREMISES = "aggregate|cyber|breach|professional|errors|employ|pollution|liquor|auto|product|medical|fire|rented|umbrella|property damage";
const PREMISES = [/^(?!.*aggregate).*(general liab|bodily)/i, new RegExp(`^(?!.*(${NOT_PREMISES})).*(each|per) occurrence`, "i"), new RegExp(`^(?!.*(${NOT_PREMISES})).*liab`, "i")];

// Rows that share a word with the cover but are something else, such as "Building
// ordinance", "Boat trailer" or "Bodily injury and property damage", are left out.
const HOME_LIABILITY = [/personal liab|premises liab/i, /liab/i];
const DWELLING = /^(?!.*(ordinance|extended|increased|liab)).*(dwelling|building)/i;
const BELONGINGS = /personal property|contents|belongings/i;
const HULL = [/^(?!.*liab).*hull/i, /^(?!.*(liab|trailer|tow|assist|boater)).*(physical|agreed|boat|vessel)/i];
const BOAT_LIABILITY = [/^(?!.*(insured boat|pollution|spill)).*liab/i, /protection.{1,5}indemnity/i];
// The deductible for a business's own liability, which often names property damage too.
const PREMISES_DEDUCTIBLE = [/^(?!.*(professional|employ|pollution|liquor|auto)).*(general liab|bodily)/i, /^(?!.*(cyber|professional|employ|pollution|liquor|auto|property)).*liab/i];
const cyberPolicy = (p) => /cyber/i.test(p.line || "");
const PREMISES_PROPERTY = /^(?!.*(liab|property damage|bodily|rented|of others|ordinance)).*(property|contents|building)/i;
const LOST_INCOME = /^(?!.*(contingent|dependent)).*(business income|interruption|loss of income)/i;

const WIND = /wind|hail|hurricane/i;
// Words that only frame an event's name: "Theft exclusion endorsement" is still about
// all theft, and "Theft of jewelry" or "Cosmetic hail exclusion" about a part of it.
const FRAME = "a declined rejected waived all and any by claim coverage cover covered damage each endorsement excluded excludes exclusion for from limit loss losses no not occurrence of on or per peril policy sub sublimit the to waiver".split(" ");
// Does a cover, deductible or endorsement name the whole event: one of `names`,
// and nothing beside it but `also` and the words above?
const whole = (names, also = []) => ({
  test: (text) => {
    const words = String(text).toLowerCase().match(/[a-z]+/g) || [];
    return words.some((w) => names.includes(w)) && words.every((w) => names.includes(w) || also.includes(w) || FRAME.includes(w));
  },
});
const FIRE = whole(["fire"], ["lightning"]);
// On a business policy "Fire damage" is the liability for premises it rents, so only
// a plain fire limit is the property's.
const BUSINESS_FIRE = { test: (text) => FIRE.test(text) && !/damage/i.test(text) };
const THEFT = whole(["theft", "burglary", "stolen"], ["personal", "property", "belongings", "contents"]);
const STORM = whole(["wind", "windstorm", "hurricane", "hurricanes"], ["hail", "hailstorm", "named", "storm", "tropical"]);
const FLOOD = whole(["flood", "floods", "flooding"]);
const QUAKE = whole(["earthquake", "earthquakes", "quake"], ["earth", "movement"]);
const CYBER = whole(["cyber", "breach"], ["data", "liability", "security"]);
const liabilityFor = (...kind) => whole(["liability", "bodily"], ["injury", "third", "party", ...kind]);
const COLLISION = /^(?!.*(other than collision|insured motorist)).*collision/i;
const NOT_COLLISION = /\bcomp\b|comprehensive|other than collision/i;
const VEHICLE_DAMAGE = /^(?!.*(hired|liab)).*physical damage/i;
const ALL_PERIL = /all.?(other.?)?peril|^property|^deductible|building/i;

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
    { id: "storm", label: "A hurricane or windstorm", line: [isLine("windstorm"), property], named: STORM, cover: [STORM, DWELLING], deductible: [/hurricane|wind|hail/i, ALL_PERIL], share: 0.25, wind: true },
    { id: "flood", label: "A flood", line: [isLine("flood"), listing(property, /flood/i)], named: FLOOD, cover: [/^(?!.*content).*flood/i, DWELLING], deductible: [/flood/i, /building/i, ALL_PERIL], share: 0.35, why: "Standard home policies exclude flooding. It takes a flood policy." },
    { id: "theft", label: "Belongings are stolen", line: [property, isLine("renters")], named: THEFT, cover: [THEFT, BELONGINGS], deductible: [THEFT, ALL_PERIL], start: 25000, max: 250000 },
    { id: "quake", label: "An earthquake", line: [(p) => /quake/i.test(p.line || ""), listing(property, /quake/i)], named: QUAKE, cover: [/quake/i, DWELLING], deductible: [/quake/i, /dwelling/i, ALL_PERIL], share: 0.35, why: "Standard home policies exclude earthquakes. It takes an earthquake policy." },
    { id: "injury", label: "Someone is hurt there and sues", line: [property, isLine("renters")], named: liabilityFor("personal", "premises", "home"), cover: HOME_LIABILITY, deductible: HOME_LIABILITY, liability: true, start: 750000, max: 3000000 },
  ],
  auto: [
    { id: "crash", label: "You cause a crash and someone is hurt", line: [vehicle], named: liabilityFor("auto", "automobile", "vehicle", "commercial"), cover: OTHERS_HURT, deductible: OTHERS_HURT, liability: true, start: 500000, max: 3000000 },
    { id: "damage", label: "It is damaged in a crash", line: [vehicle], named: whole(["collision"], ["auto", "vehicle"]), cover: [COLLISION, VEHICLE_DAMAGE], deductible: [COLLISION, VEHICLE_DAMAGE, /^deductible/i], share: 0.4, start: 15000, max: 80000 },
    { id: "stolen", label: "It is stolen, or damaged by hail", line: [vehicle], named: whole(["comprehensive", "comp", "theft"], ["auto", "vehicle"]), cover: [NOT_COLLISION, VEHICLE_DAMAGE], deductible: [NOT_COLLISION, VEHICLE_DAMAGE, /^deductible/i], share: 1, start: 30000, max: 80000 },
  ],
  watercraft: [
    { id: "damage", label: "It is damaged or sinks", line: [isLine("watercraft")], named: whole(["hull"], ["physical", "boat", "vessel"]), cover: HULL, deductible: [/hull|physical/i, ALL_PERIL], share: 0.5, start: 40000, max: 200000, why: "Most home policies cover a boat for very little, if at all." },
    { id: "injury", label: "Someone is hurt on the water", line: [isLine("watercraft")], named: liabilityFor("watercraft", "boat", "vessel", "marine", "personal"), cover: BOAT_LIABILITY, deductible: BOAT_LIABILITY, liability: true, start: 500000, max: 3000000 },
  ],
  valuables: [
    { id: "stolen", label: "They are lost or stolen", line: [isLine("valuables")], named: THEFT, every: true, deductible: [THEFT, ALL_PERIL], share: 1, start: 10000, max: 100000, why: "Home policies often stop at a few thousand dollars for jewelry and collectibles." },
  ],
  business: [
    { id: "fire", label: "A fire damages the premises", line: [business], named: BUSINESS_FIRE, cover: [BUSINESS_FIRE, PREMISES_PROPERTY], deductible: [BUSINESS_FIRE, ALL_PERIL], start: 150000, max: 1000000 },
    { id: "injury", label: "A customer is hurt and sues", line: [business], named: liabilityFor("general", "premises", "commercial", "public"), cover: PREMISES, deductible: PREMISES_DEDUCTIBLE, plain: [isLine("liability"), /^(deductible|self.insured|retention|(per|each|any one) (claim|occurrence))/i], liability: true, start: 750000, max: 4000000 },
    { id: "closed", label: "The business has to close for months", line: [business], named: whole(["income", "interruption"], ["business"]), cover: LOST_INCOME, deductible: [LOST_INCOME, /waiting/i], start: 60000, max: 500000 },
    { id: "worker", label: "An employee is hurt at work", line: [isLine("workers")], statutory: true, deductible: [/./], wide: true, start: 80000, max: 1000000, why: "Workers' compensation pays for this, and nearly every state requires it." },
    { id: "hack", label: "Customer data is stolen online", line: [cyberPolicy, listing(business, /cyber|data breach/i)], named: CYBER, cover: /cyber|breach/i, any: cyberPolicy, deductible: [/cyber|breach/i], plain: [cyberPolicy, /./], wide: true, start: 120000, max: 1000000, why: "General liability policies usually exclude data breaches." },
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

// The deductible an event meets: { amount, text }, null with none on file. `amount` is
// null when the one on file can't be worked out. A percentage with no amount beside it
// is of the building's limit, as property policies state it, even when wind has a
// limit of its own; "of the loss" is of the loss.
function deductibleFor(policy, event, limit, loss) {
  const plain = event.plain && event.plain[0](policy) ? [event.plain[1]] : [];
  // The event's own deductible stands even when it is unclear: the general one is
  // not what applies.
  // "Fire deductible" is the fire's, but a "Fire deductible waiver" endorsement is not
  // about the cover, so the word is dropped here and not in the names above.
  const about = (label) => String(label || "").replace(/(?!^)\bdeductible\b/gi, "");
  const row = [...(event.deductible || []), ...plain].map((re) => (policy.deductibles || []).find(([label]) => re.test(about(label)))).find(Boolean);
  if (!row) return null;
  const text = String(row[1] == null ? "" : row[1]), dollars = firstAmount(text), pct = text.match(/([\d.]+)\s*%/);
  const least = /minimum|\bmin\b|at least|greater|higher|not less/i.test(text), most = /maximum|\bmax\b|at most|up to|lesser|lower|not more/i.test(text);
  const ofAmount = /%\s*of\s*\$/.test(text), either = /\bor\b/i.test(text);
  // Beside a percentage, a plain amount is what it works out to: "2% ($18,400)".
  if (dollars != null && !(pct && (least || most || ofAmount || either))) return { amount: dollars, text };
  if (NOT_COVERED.test(text)) return { amount: 0, text };
  const building = (policy.coverages || []).find((c) => DWELLING.test(c.label || "") && firstAmount(c.limit));
  const base = ofAmount ? dollars : /\bloss|claim/i.test(text) ? loss : building ? firstAmount(building.limit) : limit;
  const share = pct && base != null ? Math.round((base * Number(pct[1])) / 100) : null;
  if (!least && !most && !(either && dollars != null)) return { amount: share, text };
  // One bound is applied. Two, one with no amount, or "2% or $1,000" are not guessed.
  if (share == null || dollars == null || ofAmount || least === most) return { amount: null, text };
  return { amount: least ? Math.max(share, dollars) : Math.min(share, dollars), text };
}

// The policy's row for this event, in the order the event asks. One that carries
// the cover wins over one that says it doesn't, and one that only says "Included"
// is under the next row's limit.
const included = (c) => /^\s*(included|covered|yes)\b/i.test(c.limit || "");
function coverRow(policy, event) {
  const matches = [].concat(event.cover || [], event.any && event.any(policy) ? /./ : []).flatMap((re) => (policy.coverages || []).filter((c) => re.test(c.label || "")));
  const has = matches.filter(carried);
  return has.find((c) => !included(c)) || has[0] || matches[0] || null;
}

const takenAway = (policy, re) => (policy.endorsements || []).some((e) => typeof e === "string" && re.test(e) && TAKES_AWAY.test(e));

// Does the policy turn this down: the event by name, in a row or an endorsement, or
// the cover it would come under?
function refuses(policy, event) {
  if (event.named) {
    const rows = (policy.coverages || []).filter((c) => event.named.test(c.label || ""));
    if (rows.length && !rows.some(carried)) return true;
    // An endorsement changes the policy, so it stands over a row that still lists the cover.
    if (takenAway(policy, event.named)) return true;
  }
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
      if (event.wind && wind && property(p) && !(p.deductibles || []).some(([l]) => WIND.test(l || "")) && !listing(property, STORM)(p)) continue;
      if (!inForce(p)) ended = ended || p;
      else if (refuses(p, event)) refused = refused || p;
      else if (!event.cover || coverRow(p, event)) return { policy: p, ended, refused };
      else silent = silent || p;
    }
  }
  return { policy: silent, ended, refused };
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

// What an umbrella policy may call the thing each kind of asset can be sued over.
const SUED_OVER = {
  home: /home|premises|residen|rental/i, auto: /^(?!.*motorist).*(auto|vehicle|motor)/i, "commercial-auto": /^(?!.*motorist).*(auto|vehicle|motor)/i,
  watercraft: /watercraft|boat|vessel|marine/i, business: /general|premises|business/i, "commercial-space": /general|premises|business/i,
};
const KIND_WORDS = {
  home: ["home", "premises", "residence", "rental"], auto: ["auto", "automobile", "vehicle", "motor"], "commercial-auto": ["auto", "automobile", "vehicle", "motor"],
  watercraft: ["watercraft", "boat", "vessel", "marine"], business: ["general", "premises", "business"], "commercial-space": ["general", "premises", "business"],
};
const isCommercial = (type) => /^(business|commercial)/.test(type);

// An umbrella is for the household or for the business, and it may turn down one
// kind of asset in a row or an endorsement while covering the rest.
function umbrellaReaches(policy, asset) {
  if (isCommercial(asset.type) ? /personal/i.test(policy.line) : /commercial|business/i.test(policy.line)) return false;
  const kind = SUED_OVER[asset.type];
  const rows = (policy.coverages || []).filter((c) => kind.test(c.label || ""));
  if (rows.length && !rows.some(carried)) return false;
  // Only an endorsement about all of it takes it away.
  return !takenAway(policy, whole(KIND_WORDS[asset.type], ["liability", "aircraft", "personal", "commercial", "owned"]));
}

// The umbrella's limit for this kind of asset, or else its general one. Not the part
// of each loss it leaves to the client, the most for a year, or another kind's limit.
const ONE_KIND = /home|residen|rental|auto|vehicle|motor|watercraft|boat|vessel|marine|employ|professional/i;
function umbrellaLimit(policy, asset) {
  const rows = (policy.coverages || []).filter((c) => !/retention|retained|deductible|motorist/i.test(c.label || "") && !/^(?!.*occurrence).*aggregate/i.test(c.label || ""));
  const own = rows.filter((c) => SUED_OVER[asset.type].test(c.label || "") && carried(c) && !included(c));
  const general = rows.filter((c) => !ONE_KIND.test(c.label || ""));
  const row = own.length ? own.find((c) => firstAmount(c.limit)) : general.find((c) => firstAmount(c.limit));
  return row ? firstAmount(row.limit) : null;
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
    // One item without an amount leaves the total unknown.
    const amounts = rows.filter(carried).map((c) => firstAmount(c.limit));
    limit = amounts.length && amounts.every((n) => n != null) ? amounts.reduce((s, n) => s + n, 0) : null;
    limitText = limit == null ? "" : `$${limit.toLocaleString("en-US")} for everything listed`;
  } else {
    const row = coverRow(policy, event);
    if (row) {
      limitText = String(row.limit || "");
      limit = firstAmount(limitText);
      if (/acv|actual cash/i.test(limitText)) {
        limitText = "Actual cash value";
        limit = asset.value > 0 ? asset.value : null;
        note = "This pays what the vehicle is worth on the day, after wear and age.";
      }
    }
  }
  // Words such as "12 months" are not an amount, and never read as "no limit".
  if (limit == null && !event.statutory) {
    return { ...none, policy, limitText, pays: null, you: null, note: !limitText ? "The amount this policy pays for this isn't on file. Your broker can tell you."
      : note ? `${note} Add an estimated value to it to see an amount.`
        : `The limit on file is "${limitText}", not an amount. Your broker can tell you what it would pay.` };
  }

  const deductible = deductibleFor(policy, event, limit, loss);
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
