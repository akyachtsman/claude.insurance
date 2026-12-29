// logic/life-events.js — pure: "Something changed". The client picks what happened in
// their life, answers a few questions, and `planFor` says what that changes in their
// records and what their broker is asked to do about it.
//
// A question: { key, label, kind, options, start, blank, required, when }. `kind` is one of
// underwriting.js's (state, choice, number, year) or text, note, money, share, date, many.
// `required` is what to say when it is blank; `when(values)` hides one that does not apply,
// and a hidden answer is never read. `past` refuses a day or year still to come. `start` is the answer it opens with,
// `least` the smallest number that can be, and `quiet(value)` leaves one that only says what
// is on file out of the request.
//
// What is on file already is never added again: an update that was cut off is finished by
// telling it once more, and `planFor` leaves out what the first time saved.
//
// `links`: the plan needs to know who owns what.
//
// ctx: { entities, relationships, today: "2026-12-29", businessKinds } — the kinds of business Add asset offers.

import { inForce } from "./analysis.js";
import { businessKind, homeForm } from "./coverage-details.js";
import { ENTITY_TYPE_GROUPS } from "./entity-types.js";
import { longDay, usd } from "./format.js";
import { parsePct, totalStake } from "./ownership.js";
import { policyPresentation } from "./policies.js";
import { NAME_MAX, parseMoney } from "./record-edit.js";
import { CONTEXT_MAX, MESSAGE_MAX, SUBJECT_MAX } from "./requests.js";
import { fieldsFor, readField, stateName } from "./underwriting.js";

const asked = (type, key) => fieldsFor(type).find((f) => f.key === key);
const same = (a, b) => (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();
const day = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return longDay(new Date(y, m - 1, d));
};

const allAssets = (ctx) => ctx.entities.flatMap((entity) => (entity.assets || []).map((asset) => ({ asset, entity })));
const findRow = (ctx, id) => allAssets(ctx).find((r) => r.asset.id === id) || null;
// [id, what the list shows, what the request says]. Of two with one name, the list numbers
// them, oldest first; the request points at the one meant, or says which it is.
const numbered = (rows) => rows.map(({ id, name }, i) => {
  const like = rows.filter((r) => same(r.name, name));
  return [id, like.length > 1 ? `${name} (${rows.slice(0, i + 1).filter((r) => same(r.name, name)).length})` : name, name];
});
const optionsOf = (rows) => numbered(rows.map((r) => r.asset));
const account = (ctx) => ctx.entities.find((e) => e.kind === "personal") || null;
const livePolicy = (asset, keys) => (asset.policies || []).find((p) => inForce(p) && keys.includes(policyPresentation(p).key)) || null;
const HOME_POLICY = ["home", "dwelling", "condo"];
// The policy that pays to rebuild a home or a commercial space, not one beside it.
const buildingPolicy = (asset) => (asset.policies || []).find((p) => {
  const line = p.line || "";
  if (!inForce(p) || /earthquake|flood|difference in conditions|wrap-?\s?around|personal property|contents|warranty/i.test(line)) return false;
  return asset.type === "home" ? HOME_POLICY.includes(policyPresentation(p).key)
    : !businessKind(line) && /property|building|package|owner|\bbop\b/i.test(line);
}) || null;

const NOTE = { key: "note", label: "Anything else your broker should know", kind: "note" };

// `like`: what is on file under that name. "Yes, the same" means the newest, so say so.
const onFile = (name, like) => `${name}${like.length > 1 ? `, the newest of the ${like.length} with that name,` : ""} is on file already and is not added again.`;
// A name can be on file and still mean someone or something new, so the form asks.
// `likes(ctx, v)`: what an event finds under the name typed, oldest first.
const THIS = "Yes", ANOTHER = "No, add another";
const askSame = (label, likes, ctx) => ({ key: "same", label, kind: "choice", options: [THIS, ANOTHER],
  required: "Say whether it is the same.", when: (v) => likes(ctx, v).length > 0, quiet: () => true });
const chosen = (likes, ctx, v) => (v.same === THIS ? likes(ctx, v).at(-1) || null : null);
const isCar = (asset) => asset.type === "auto" || asset.type === "commercial-auto";
const sameCars = (ctx, v) => ((ctx.entities.find((e) => e.id === v.owner) || {}).assets || [])
  .filter((a) => isCar(a) && a.id !== v.replaces && same(a.name, v.name));

// ── Bought a car ────────────────────────────────────────────────────────────
const car = {
  id: "car", icon: "auto", label: "I bought a car", hint: "New or used, bought or leased",
  title: "You bought a car",
  why: "A car policy usually covers a car you have just bought for only a short time, sometimes a few days, before it has to be added.",
  needs: (ctx) => (ctx.entities.length ? null : { text: "A car needs an owner on file first.", href: "#/keep/add-entity", label: "Add entity" }),
  questions: (ctx) => {
    const cars = allAssets(ctx).filter((r) => isCar(r.asset));
    const me = account(ctx);
    return [
      { key: "name", label: "Year, make and model", kind: "text", placeholder: "2026 Honda CR-V", required: "Say which car it is." },
      { key: "owner", label: "Who owns it", kind: "choice", options: numbered(ctx.entities), start: (me || ctx.entities[0] || {}).id, required: "Choose who owns it." },
      { key: "date", label: "Day you got it", kind: "date", past: true, start: ctx.today, required: "Choose the day you got it." },
      { key: "paid", label: "How it is paid for", kind: "choice", options: ["Paid in full", "Financed", "Leased"] },
      { key: "value", label: "What it is worth (US dollars)", kind: "money" },
      { ...asked("auto", "state"), label: "State it is kept in" },
      cars.length ? { key: "replaces", label: "Does it replace a car on file?", kind: "choice", blank: "No, it is an extra car", options: optionsOf(cars) } : null,
      askSame("A car with this name is on file. Is it the same car?", sameCars, ctx),
    ];
  },
  likes: sameCars,
  plan: (ctx, v) => {
    const owner = ctx.entities.find((e) => e.id === v.owner);
    const work = owner.kind === "business";
    const there = chosen(sameCars, ctx, v);
    const old = v.replaces ? findRow(ctx, v.replaces) : null;
    // Which one, where several share its name. The new car is not counted: it may be saved already.
    const twins = old ? allAssets(ctx).map((r) => r.asset).filter((a) => isCar(a) && a !== there && same(a.name, old.asset.name)) : [];
    const which = twins.length > 1 ? `, number ${twins.indexOf(old.asset) + 1} of the ${twins.length} on file with that name` : "";
    const oldPolicy = old && livePolicy(old.asset, ["auto", "commercial-auto"]);
    // Only in front: the 2002 of "BMW 2002" is a model.
    const year = work ? "" : readField(asked("auto", "year"), (v.name.match(/^\d{4}\b/) || [])[0], Number(ctx.today.slice(0, 4))).value;
    const got = v.paid === "Leased" ? "leased" : "bought";
    const uw = { ...(v.state ? { state: v.state } : {}), ...(year ? { year } : {}) };
    const loan = v.paid === "Financed" || v.paid === "Leased";
    return {
      says: `I ${got} a car.`,
      changes: [there ? onFile(there.name, sameCars(ctx, v)) : `${v.name} is added to ${owner.name}.`],
      writes: [there ? null : { do: "asset", entityId: owner.id, type: work ? "commercial-auto" : "auto", name: v.name, meta: work ? "Commercial vehicle" : "Car, truck or SUV",
        value: v.value === "" ? null : v.value, facts: loan ? [v.paid] : [], attrs: Object.keys(uw).length ? { uw } : {} }],
      subject: `${got === "leased" ? "Leased" : "Bought"} a car: ${v.name}`,
      asks: [
        `Add this car to my ${work ? "company's vehicle" : "car"} policy, or start one, from the day I got it.`,
        "Check that the liability limits are still right, and what collision and comprehensive cost.",
        loan ? `The ${v.paid === "Leased" ? "leasing company" : "lender"} will need to be named on the policy. Quote gap cover too.` : null,
        old ? `It replaces ${old.asset.name}${which}${oldPolicy ? ` (${policyName(oldPolicy)})` : ""}. Please check with me before any cover on that one stops.` : null,
      ],
      policy: null, assetId: there ? there.id : null, entityId: owner.id, context: v.name,
    };
  },
};

// ── Renovated ───────────────────────────────────────────────────────────────
const JOBS = [["space", "Added living space"], ["kitchen", "Kitchen or bathroom"], ["roof", "New roof"], ["systems", "Wiring, plumbing or heating"], ["pool", "Swimming pool"], ["solar", "Solar panels"], ["other", "Something else"]];
const buildings = (ctx) => allAssets(ctx).filter(({ asset }) => (asset.type === "home" && homeForm(asset) !== "renter")
  || (asset.type === "commercial-space" && !/^commercial equipment/i.test(asset.meta || "")));
const finished = (v) => v.status === "Finished";
const renovation = {
  id: "renovation", icon: "home", label: "I renovated", hint: "Finished, under way or planned",
  title: "You renovated",
  why: "Your policy pays to rebuild the property it knows about. Work that adds space or value can leave you short after a loss.",
  needs: (ctx) => (buildings(ctx).length ? null : { text: "Add the home or building first, then tell us about the work.", href: "#/keep/add-asset", label: "Add asset" }),
  questions: (ctx) => [
    { key: "asset", label: "Which property", kind: "choice", options: optionsOf(buildings(ctx)), required: "Choose the property." },
    { key: "status", label: "Where the work stands", kind: "choice", options: ["Finished", "Under way", "Planned"], required: "Say where the work stands." },
    { key: "jobs", label: "What was or will be done", kind: "many", options: JOBS, required: "Tick at least one." },
    { key: "cost", label: "What the work costs (US dollars)", kind: "money" },
    { key: "value", label: "What the property is worth now (US dollars)", kind: "money", when: finished },
    { ...asked("home", "area"), label: "Floor area now (square feet)", least: 1, when: (v) => finished(v) && v.jobs.includes("space") },
    { ...asked("home", "roof"), label: "Year the new roof went on", past: true, start: ctx.today.slice(0, 4), when: (v) => finished(v) && v.jobs.includes("roof") },
    { key: "empty", label: "Is it empty during the work?", kind: "choice", options: ["Yes", "No"], when: (v) => v.status === "Under way" || v.status === "Planned" },
  ],
  plan: (ctx, v) => {
    const { asset, entity } = findRow(ctx, v.asset);
    const policy = buildingPolicy(asset);
    const has = (job) => v.jobs.includes(job);
    const uw = { ...(v.area ? { area: v.area } : {}), ...(v.roof ? { roof: v.roof } : {}) };
    const worth = v.value !== undefined && v.value !== "";
    return {
      says: `${finished(v) ? "I renovated" : v.status === "Planned" ? "I'm planning to renovate" : "I'm renovating"} ${asset.name}.`,
      changes: [
        worth ? `${asset.name}: value becomes ${usd(v.value)}.` : null,
        uw.area ? `${asset.name}: floor area becomes ${uw.area.toLocaleString("en-US")} square feet.` : null,
        uw.roof ? `${asset.name}: roof last replaced in ${uw.roof}.` : null,
      ],
      writes: [
        worth ? { do: "update", assetId: asset.id, patch: { value: v.value } } : null,
        Object.keys(uw).length ? { do: "answers", assetId: asset.id, uw } : null,
      ],
      subject: `${finished(v) ? "Renovated" : v.status === "Planned" ? "Planning to renovate" : "Renovating"} ${asset.name}`,
      asks: [
        `Check that the ${asset.type === "home" ? "dwelling" : "building"} limit would still pay to rebuild it ${finished(v) ? "as it is now" : "once the work is done"}.`,
        finished(v) ? null : "Tell me whether the work itself, and the materials on site, need cover while it goes on.",
        v.empty === "Yes" ? "Tell me what my policy covers while nobody is there." : null,
        has("pool") ? "Check the liability limit with a pool, and whether an umbrella policy makes sense." : null,
        has("solar") ? "Check that the solar panels are covered." : null,
        has("roof") || has("systems") ? "Check whether the work lowers my premium." : null,
      ],
      policy, assetId: asset.id, entityId: entity.id, context: asset.name,
    };
  },
};

// ── A new driver ────────────────────────────────────────────────────────────
const NEW = "new";
const people = (ctx) => ctx.entities.filter((e) => e.kind === "person");
const isNew = (v) => v.who === undefined || v.who === NEW;
const samePeople = (ctx, v) => (isNew(v) ? people(ctx).filter((e) => same(e.name, v.name)) : []);
const driver = {
  id: "driver", icon: "user", label: "A teenager started driving", hint: "With a permit or a license",
  title: "A teenager started driving",
  why: "Insurers expect to hear about everyone in your home who drives. If one they were not told about has an accident, they can refuse the claim.",
  questions: (ctx) => {
    const known = people(ctx), cars = allAssets(ctx).filter((r) => r.asset.type === "auto");
    return [
      known.length ? { key: "who", label: "Who is driving", kind: "choice", options: [...numbered(known), [NEW, "Someone not on file yet"]], start: NEW, required: "Choose who is driving.", quiet: (who) => who === NEW } : null,
      { key: "name", label: "Their name", kind: "text", required: "Enter their name.", when: isNew },
      askSame("Someone with this name is on file. Is it the same person?", samePeople, ctx),
      { key: "relation", label: "They are your", kind: "choice", options: [["Child", "Son or daughter"], ["Sibling", "Brother or sister"], ["Other Family Member", "Another relative"]], start: "Child", required: "Choose how they are related to you.", when: isNew },
      { key: "age", label: "Their age", kind: "number", least: 1, max: 120, placeholder: "16" },
      { key: "license", label: "What they have", kind: "choice", options: ["Learner's permit", "Driver's license"], required: "Choose a permit or a license." },
      { key: "date", label: "Since", kind: "date", past: true, start: ctx.today },
      cars.length ? { key: "asset", label: "The car they drive most", kind: "choice", blank: "Not sure, or none of these", options: optionsOf(cars) } : null,
      { key: "away", label: "Away at school without a car?", kind: "choice", options: ["Yes", "No"] },
    ];
  },
  likes: samePeople,
  plan: (ctx, v) => {
    const known = isNew(v) ? chosen(samePeople, ctx, v) : people(ctx).find((e) => e.id === v.who);
    const name = known ? known.name : v.name;
    const row = v.asset ? findRow(ctx, v.asset) : null;
    const policy = row && livePolicy(row.asset, ["auto"]);
    return {
      says: `${name} ${v.license === "Driver's license" ? "started driving" : "is learning to drive"}.`,
      changes: [known ? (isNew(v) ? onFile(name, samePeople(ctx, v)) : null) : `${name} is added to your entities as a person.`],
      writes: [known ? null : { do: "entity", kind: "person", name, typeLabel: v.relation }],
      subject: `New driver: ${name}`,
      asks: [
        `Tell me whether ${name} has to be listed on my car policy now, and what it costs.`,
        "Check that the liability limits are high enough, and whether an umbrella policy makes sense.",
        `Tell me which discounts they could get, such as for good grades or driver training${v.away === "Yes" ? ", or for being away at school" : ""}.`,
      ],
      policy, assetId: row ? row.asset.id : null, entityId: known ? known.id : null, context: row ? row.asset.name : name,
    };
  },
};

// ── Renting out a home ──────────────────────────────────────────────────────
const rentable = (ctx) => allAssets(ctx).filter(({ asset }) => asset.type === "home" && homeForm(asset) !== "renter");
const RENTAL = "Rental property";
// The kinds that say the owner lives there. What sort of building it is stays on file.
const LIVED_IN = ["Home", "Vacation / second home"];
const rental = {
  id: "rental", icon: "commercial-property", label: "I'm renting out a home", hint: "To a tenant, or for short stays",
  title: "You're renting out a home",
  why: "A homeowners policy is written for the people who live there. Once you rent the home out, it may refuse a claim it would have paid before.",
  needs: (ctx) => (rentable(ctx).length ? null : { text: "There is no home of yours on file. Add the home first, then tell us about renting it out.", href: "#/keep/add-asset", label: "Add asset" }),
  questions: (ctx) => [
    { key: "asset", label: "Which home", kind: "choice", options: optionsOf(rentable(ctx)), required: "Choose the home." },
    { key: "part", label: "What you rent out", kind: "choice", options: ["The whole home", "Part of it, and I still live there"], required: "Say what you rent out." },
    { key: "stays", label: "Who stays there", kind: "choice", options: ["A tenant on a lease", "Guests for short stays", "Both"], required: "Say who stays there." },
    { key: "date", label: "From", kind: "date", start: ctx.today },
    { key: "rent", label: "Rent for a month (US dollars)", kind: "money" },
  ],
  plan: (ctx, v) => {
    const { asset, entity } = findRow(ctx, v.asset);
    const policy = buildingPolicy(asset);
    const whole = v.part === "The whole home", later = Boolean(v.date) && v.date > ctx.today;
    const already = homeForm(asset) === "landlord", turns = whole && !already;
    const rest = String(asset.meta || "").split("·").map((s) => s.trim()).filter((s) => s && !LIVED_IN.some((k) => same(k, s)));
    return {
      says: `${later ? "I'm going to rent" : "I'm renting"} out ${whole ? "" : "part of "}${asset.name}.`,
      changes: [turns && later ? `Nothing yet: ${asset.name} is still lived in until ${day(v.date)}. Come back here then to change it to a rental property.` : turns ? `${asset.name} becomes a rental property, and its list of covers shows what applies to a rental.` : null],
      writes: [turns && !later ? { do: "update", assetId: asset.id, patch: { meta: [RENTAL, ...rest].join(" · ") } } : null],
      subject: `Renting out ${whole ? "" : "part of "}${asset.name}`,
      asks: [
        "Tell me whether my policy still covers the home while it is rented, and quote a landlord policy if it does not.",
        "Include liability to the people staying there, and the rent I would lose after a fire.",
        v.stays === "A tenant on a lease" ? "Tell me whether to ask the tenant for renters insurance." : "Check that short stays are covered. Some landlord policies leave them out.",
      ],
      policy, assetId: asset.id, entityId: entity.id, context: asset.name,
    };
  },
};

// ── Formed a company ────────────────────────────────────────────────────────
const HOLDS = "holds";
const COMPANY_TYPES = ENTITY_TYPE_GROUPS.find((g) => g.kind === "business").types;
const works = (v) => Boolean(v.does) && v.does !== HOLDS;
const SPACES = { "From home": [], "Space it leases": ["Leased space"], "Space it owns": ["Owned space"], "No fixed place": [] };
const sameFirms = (ctx, v) => ctx.entities.filter((e) => e.kind === "business" && same(e.name, v.name));
const company = {
  id: "company", icon: "briefcase", label: "I formed a company", hint: "An LLC, a corporation or a partnership",
  title: "You formed a company", links: true,
  why: "Your personal policies usually do not cover a company's claims, and what it owns has to be insured in its own name.",
  questions: (ctx) => [
    { key: "name", label: "Company name", kind: "text", required: "Enter the company's name." },
    askSame("A company with this name is on file. Is it the same company?", sameFirms, ctx),
    { key: "type", label: "Type", kind: "choice", options: COMPANY_TYPES, required: "Choose its type." },
    { key: "does", label: "What it does", kind: "choice", options: [[HOLDS, "Only holds property or investments"], ...ctx.businessKinds.map((k) => [k, k])], required: "Choose what it does." },
    account(ctx) ? { key: "share", label: "Your share (%)", kind: "share", start: "100" } : null,
    { key: "date", label: "Formed on", kind: "date", past: true, start: ctx.today },
    { ...asked("business", "state") },
    { ...asked("business", "employees"), when: works },
    { ...asked("business", "revenue"), when: works },
    { key: "space", label: "Where it works", kind: "choice", options: Object.keys(SPACES), when: works },
    { key: "vehicles", label: "Does it use vehicles for work?", kind: "choice", options: ["Yes", "No"], when: works },
  ],
  likes: sameFirms,
  plan: (ctx, v) => {
    const me = account(ctx);
    const there = chosen(sameFirms, ctx, v);
    const firm = there && (there.assets || []).find((a) => a.type === "business");
    const run = works(v), share = v.share ? `${v.share}%` : null, by = share ? ` (${share})` : "";
    const owners = there ? ctx.relationships.filter((r) => r.to === there.id) : [];
    const stake = me && owners.find((r) => r.from === me.id), mine = !me || Boolean(stake);
    // Shares cannot add up to more than 100: Edit owners would refuse them.
    const held = totalStake(owners.map((r) => ({ pct: r.stake }))), full = !mine && held + (v.share || 0) > 100;
    const owned = mine || full;
    const attrs = { ...(typeof v.employees === "number" ? { employees: v.employees } : {}), ...(typeof v.revenue === "number" ? { revenue: v.revenue } : {}), ...(v.state ? { uw: { state: v.state } } : {}) };
    return {
      says: `I formed ${v.name}.`,
      // The broker reads the share that is on file once this is done, whatever was typed.
      said: { share: (stake ? parsePct(stake.stake) : full ? null : v.share) || "" },
      changes: [
        there ? onFile(there.name, sameFirms(ctx, v)) : `${v.name} is added to your entities${me ? `, owned by ${me.name}${by}` : ""}.`,
        there && !owned ? `${me.name} is added as its owner${by}.` : null,
        stake && share && parsePct(stake.stake) !== v.share ? `Your share on file${stake.stake ? `, ${stake.stake},` : ""} stays as it is. Change it under Edit owners on ${there.name}'s page.` : null,
        full ? `Your share is not added: other owners on file hold ${held}% already. Change it under Edit owners on ${there.name}'s page.` : null,
        run && !firm ? "Its business is added as an asset, and checked for the cover it should carry." : null,
      ],
      writes: [
        there ? null : { do: "entity", kind: "business", name: v.name, typeLabel: v.type, industry: run ? v.does : null },
        owned ? null : { do: "owner", from: me.id, to: there ? there.id : null, stake: share },
        run && !firm ? { do: "asset", entityId: there ? there.id : null, type: "business", name: v.name, meta: v.does, value: null, facts: SPACES[v.space] || [], attrs } : null,
      ],
      subject: `New company: ${v.name}`,
      asks: [
        run ? "Quote general liability, and tell me what else a business like this needs." : "Check that the policies on everything it holds name the company as the insured.",
        run && v.employees > 0 ? "Tell me what workers' compensation my state requires, and set it up." : null,
        v.space === "Space it leases" ? "Check what the lease says I must insure, and cover what is inside." : v.space === "Space it owns" ? "Cover the building and what is inside." : v.space === "From home" ? "Tell me what my home policy leaves out when I work from home." : null,
        v.vehicles === "Yes" ? "Tell me whether the vehicles need a commercial policy." : null,
      ],
      policy: null, assetId: run && firm ? firm.id : null, entityId: there ? there.id : null, context: v.name,
    };
  },
};

export const LIFE_EVENTS = [car, renovation, driver, rental, company];
export const lifeEvent = (id) => LIFE_EVENTS.find((e) => e.id === id) || null;
export const questionsOf = (event, ctx) => [...event.questions(ctx).filter(Boolean), NOTE];
// What must be on file before this event can be told, or null.
export const missingFor = (event, ctx) => (event.needs ? event.needs(ctx) : null);

const policyName = (p) => [p.line, p.carrier].filter(Boolean).join(", ");
const pairs = (options) => options.map((o) => (Array.isArray(o) ? o : [o, o]));
export const optionsFor = (q) => (q.options ? pairs(q.options) : []);

// The questions that apply to these answers.
export const applies = (questions, values) => questions.filter((q) => !q.when || q.when({ jobs: [], ...values }));

function readOne(q, raw) {
  if (q.kind === "many") return { value: optionsFor(q).map(([k]) => k).filter((k) => (raw || []).includes(k)) };
  const text = String(raw == null ? "" : raw).trim();
  if (q.kind === "text") return text.length > NAME_MAX ? { error: `Use ${NAME_MAX} characters or fewer.` } : { value: text };
  if (q.kind === "note") return { value: text };
  if (q.kind === "money") {
    const m = parseMoney(text);
    return m.ok ? { value: m.value == null ? "" : m.value } : { error: "Enter an amount, such as 25,000." };
  }
  if (q.kind === "share") {
    const n = parsePct(text);
    return n == null ? { value: "" } : n >= 1 && n <= 100 ? { value: n } : { error: "Enter a share from 1 to 100." };
  }
  // A year typed with two digits arrives as 0026.
  if (q.kind === "date") return text === "" || /^(19|2\d)\d\d-\d\d-\d\d$/.test(text) ? { value: text } : { error: "Choose a day, with all four digits of the year." };
  if (q.kind === "choice") return text === "" || optionsFor(q).some(([k]) => k === text) ? { value: text } : { error: "Choose one from the list." };
  const read = readField(q, text);
  return read.error && q.placeholder ? { error: `Enter a number, such as ${q.placeholder}.` } : read;
}

// The answers for a second try, once `before` has become `now`: a name that came on file since
// the first is what that one added.
export const resume = (event, before, now, typed) => (event.likes && event.likes(now, typed).length > event.likes(before, typed).length
  ? { ...typed, same: THIS } : typed);

// The form as typed → { ok, values, errors }. Only what applies is read, and a question the
// form did not have, because of what is on file since, has the answer it opens with.
export function readAnswers(event, ctx, typed) {
  const values = {}, errors = {}, questions = questionsOf(event, ctx);
  const raw = { ...Object.fromEntries(questions.map((q) => [q.key, q.start])), ...typed };
  for (const q of applies(questions, raw)) {
    const { value, error } = readOne(q, raw[q.key]);
    if (error) errors[q.key] = error;
    else if (q.past && q.kind === "year" && value > Number(ctx.today.slice(0, 4))) errors[q.key] = "Enter this year or an earlier one.";
    else if (q.past && q.kind === "date" && value > ctx.today) errors[q.key] = "Choose today or an earlier day.";
    else if (q.least && value !== "" && value < q.least) errors[q.key] = `Enter ${q.least} or more.`;
    else if (q.required && !value.length) errors[q.key] = q.required;
    else values[q.key] = value;
  }
  return { ok: !Object.keys(errors).length, values, errors };
}

function shown(q, value) {
  if (q.kind === "money" || q.key === "revenue") return usd(value);
  if (q.kind === "date") return day(value);
  if (q.kind === "share") return `${value}%`;
  if (q.kind === "number") return value.toLocaleString("en-US");
  if (q.kind === "many") return optionsFor(q).filter(([k]) => value.includes(k)).map(([, t]) => t).join(", ");
  if (q.kind === "state") return stateName(value);
  if (!q.options) return String(value);
  const [, text, plain] = optionsFor(q).find(([k]) => k === value);
  return plain || text;
}

// Complete answers → { changes: [sentence…], writes: [step…], request }. The steps run in
// order; a later one may use what an earlier one made (views/changed-view.js), and so may
// the request, whose own ids are then left out. The request reads the same whether or not
// the records are on file already, so `alreadySent` can tell it was sent.
export function planFor(event, ctx, values) {
  const p = event.plan(ctx, values);
  const said = { ...values, ...p.said };
  const answers = applies(questionsOf(event, ctx), values)
    .filter((q) => q.kind !== "note" && !(q.quiet && q.quiet(said[q.key])) && said[q.key] !== "" && said[q.key] !== undefined)
    .map((q) => `- ${q.label.replace(" (US dollars)", "")}: ${shown(q, said[q.key])}`);
  if (p.policy) answers.push(`- Policy on file: ${policyName(p.policy)}`);
  const message = [
    p.says,
    answers.join("\n"),
    ["Please:", ...p.asks.filter(Boolean).map((a) => `- ${a}`)].join("\n"),
    values.note,
  ].filter(Boolean).join("\n\n");
  return {
    changes: p.changes.filter(Boolean),
    writes: p.writes.filter(Boolean),
    request: {
      subject: p.subject.slice(0, SUBJECT_MAX), message: message.slice(0, MESSAGE_MAX),
      policyId: p.policy ? p.policy.id : null, assetId: p.assetId || null, entityId: p.entityId || null,
      context: (p.policy ? `${p.policy.line} · ${p.context}` : p.context).slice(0, CONTEXT_MAX),
    },
  };
}

// The request that already says this about the same records, from today or yesterday, or
// undefined. Whatever the broker has decided since, it arrived. Any other answer, a date
// included, makes it a new request: the broker must never miss a correction.
export const alreadySent = (requests, request) => requests.find((r) => Math.abs(r.createdInDays) <= 1
  && ["subject", "message", "policyId", "assetId", "entityId"].every((k) => r[k] === request[k]));
