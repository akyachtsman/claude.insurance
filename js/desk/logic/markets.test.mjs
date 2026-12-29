import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ASSET_META } from "../../keep/logic/asset-meta.js";
import { NETWORK, RISK_TYPES, TRAITS, US_STATES, byApproval, directoryRows, dollars, filterDirectory, findMarkets, findUnderwriter, networkInfo, traitsFor } from "./markets.js";

const directory = JSON.parse(readFileSync(new URL("../../../content/markets.json", import.meta.url)));
const ids = (list) => list.map((m) => m.underwriter.id);

const small = {
  companies: [
    { id: "far", name: "Far", kind: "insurer", network: "none", states: ["CA"] },
    { id: "via", name: "Via", kind: "insurer", network: "partner", partner: "P", states: ["CA"] },
    { id: "near", name: "Near", kind: "insurer", network: "in", states: ["CA", "AZ"] },
  ],
  underwriters: [
    { id: "f", company: "far", name: "F", writes: ["home"], min: 1, max: 9e6, declines: [], welcomes: [], days: 1 },
    { id: "v", company: "via", name: "V", writes: ["home"], min: 1, max: 9e6, declines: [], welcomes: [], days: 1 },
    { id: "slow", company: "near", name: "Slow", writes: ["home"], min: 1, max: 9e6, declines: [], welcomes: [], days: 9 },
    { id: "fast", company: "near", name: "Fast", writes: ["home"], min: 1, max: 9e6, declines: ["wildfire"], welcomes: [], days: 2 },
    { id: "keen", company: "near", name: "Keen", writes: ["home"], min: 1, max: 9e6, declines: [], welcomes: ["wildfire"], days: 9 },
    { id: "boat", company: "near", name: "Boat", writes: ["watercraft"], min: 1, max: 9e6, declines: [], welcomes: [], days: 1 },
    { id: "ghost", company: "gone", name: "Ghost", writes: ["home"], min: 1, max: 9e6 },
  ],
};

test("the sample directory is usable: every reference resolves and every contact is a reserved one", () => {
  assert.equal(directory.sample, true);
  assert.equal(directoryRows(directory).length, directory.underwriters.length);
  const states = new Set(US_STATES.map(([k]) => k));
  for (const c of directory.companies) {
    assert.ok(NETWORK[c.network], `${c.id}: network`);
    assert.equal(Boolean(c.partner), c.network === "partner", `${c.id}: a partner is named exactly when there is one`);
    for (const s of c.states) assert.ok(states.has(s), `${c.id}: ${s}`);
  }
  for (const u of directory.underwriters) {
    assert.match(u.email, /@example\.com$/);
    assert.match(u.phone, /^\(555\) 010-01\d\d$/);
    assert.ok(u.min < u.max, u.id);
    for (const w of u.writes) assert.ok(RISK_TYPES.includes(w), `${u.id}: ${w}`);
    for (const k of u.declines) assert.ok(TRAITS[k].out, `${u.id}: ${k} needs a reason to show`);
    for (const k of u.welcomes) assert.ok(TRAITS[k].good, `${u.id}: ${k} needs a reason to show`);
  }
});

test("every asset type the app has can be described to the finder", () => {
  assert.deepEqual([...RISK_TYPES].sort(), Object.keys(ASSET_META).sort());
  for (const t of RISK_TYPES) for (const k of traitsFor(t)) assert.ok(TRAITS[k], `${t}: ${k}`);
});

test("every asset type has somebody on the sample list", () => {
  for (const type of RISK_TYPES) {
    assert.ok(findMarkets(directory, { type, state: "", value: "", traits: [] }).matches.length > 0, type);
  }
});

test("in network comes first, then a partner, then no route", () => {
  const { matches } = findMarkets(small, { type: "home", state: "CA", value: 500000, traits: [] });
  assert.deepEqual(ids(matches), ["fast", "keen", "slow", "v", "f"]);
});

test("inside a network level, someone who welcomes the difficulty beats someone faster", () => {
  const { matches, ruledOut } = findMarkets(small, { type: "home", state: "CA", value: 500000, traits: ["wildfire"] });
  assert.deepEqual(ids(matches), ["keen", "slow", "v", "f"]);
  assert.deepEqual(ids(ruledOut), ["fast"]);
  assert.deepEqual(ruledOut[0].outs, [TRAITS.wildfire.out]);
});

test("state and size rule out, and say why", () => {
  const { matches, ruledOut } = findMarkets(small, { type: "home", state: "AZ", value: 1e7, traits: [] });
  assert.equal(matches.length, 0);
  assert.ok(ruledOut.every((m) => m.outs.includes("Stops at $9,000,000")));
  assert.ok(ruledOut.find((m) => m.underwriter.id === "f").outs.includes("Not available in Arizona"));
  assert.ok(!ruledOut.find((m) => m.underwriter.id === "slow").outs.some((o) => /Arizona/.test(o)));
});

test("the ends of a size range are inside it", () => {
  const one = { companies: [small.companies[2]], underwriters: [{ ...small.underwriters[2], min: 100, max: 200 }] };
  const fits = (value) => findMarkets(one, { type: "home", state: "CA", value, traits: [] }).matches.length === 1;
  assert.deepEqual([99, 100, 200, 201].map(fits), [false, true, true, false]);
});

test("what was not asked is reported, never counted as a pass", () => {
  const { matches } = findMarkets(small, { type: "home", state: "", value: "", traits: [] });
  assert.deepEqual(matches[0].unchecked, ["state", "insured value"]);
  assert.deepEqual(matches[0].goods, []);
});

test("a trait of another asset type rules nobody out", () => {
  const { matches } = findMarkets(small, { type: "home", state: "CA", value: 5, traits: ["charter"] });
  assert.equal(matches.length, 5);
});

test("someone who never writes the asset type is not listed as a near miss", () => {
  const { matches, ruledOut } = findMarkets(small, { type: "home", state: "CA", value: 5, traits: [] });
  assert.ok(![...ids(matches), ...ids(ruledOut)].includes("boat"));
});

test("an underwriter with no company on file is left out", () => {
  assert.ok(!directoryRows(small).some((r) => r.underwriter.id === "ghost"));
  assert.equal(findUnderwriter(small, "ghost"), null);
});

test("the list filters by name, company, network and what they write", () => {
  const rows = directoryRows(small);
  const names = (f) => filterDirectory(rows, f).map((r) => r.underwriter.id);
  assert.deepEqual(names({ query: " VIA " }), ["v"]);
  assert.deepEqual(names({ network: "none" }), ["f"]);
  assert.deepEqual(names({ type: "watercraft" }), ["boat"]);
  assert.equal(names({}).length, 6);
});

test("an unknown network status reads as no route, inherited names included", () => {
  assert.equal(networkInfo({ network: "constructor" }), NETWORK.none);
  assert.equal(networkInfo(null), NETWORK.none);
});

test("dollars", () => {
  assert.equal(dollars(2500000), "$2,500,000");
  assert.equal(dollars(0), "$0");
  assert.equal(dollars(null), "");
  assert.equal(dollars("abc"), "");
});

test("the list comes in parts, approved first, and an unknown status is not approved", () => {
  const row = (id, network) => ({ underwriter: { id }, company: { network } });
  const parts = byApproval([row("a", "none"), row("b", "in"), row("c", "constructor"), row("d", "partner")]);
  assert.deepEqual(parts.map((p) => [p.key, p.rows.map((r) => r.underwriter.id)]), [["in", ["b"]], ["partner", ["d"]], ["none", ["a", "c"]]]);
});

test("equal matches run by who answers fastest, no time on file last, then by name; near misses by fewest reasons", () => {
  const u = (id, over) => ({ id, company: "c", name: id, writes: ["home"], ...over });
  const d = { companies: [{ id: "c", name: "C", kind: "insurer", network: "in", states: ["CA"] }, { id: "o", name: "O", kind: "insurer", network: "in", states: ["AZ"] }],
    underwriters: [u("unknown"), u("Bea", { days: 3 }), u("Abe", { days: 3 }), u("quick", { days: 1 }),
      u("two", { company: "o", max: 5 }), u("one", { max: 5 }), u("also", { max: 5 })] };
  const { matches, ruledOut } = findMarkets(d, { type: "home", state: "CA", value: 100 });
  assert.deepEqual(ids(matches), ["quick", "Abe", "Bea", "unknown"]);
  assert.deepEqual(ids(ruledOut), ["also", "one", "two"]);
  assert.deepEqual(matches[0].goods, [], "no value range on file is not a point in favour");
});
