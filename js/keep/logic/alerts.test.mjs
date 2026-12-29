import { test } from "node:test";
import assert from "node:assert/strict";
import { EVENTS_WATCHED, alertsAt, byEvent, costLines, covers, endOrder, readAlerts, stepsFor, stormMessage, untilText } from "./alerts.js";
import { findAsset } from "../fixtures/sample.mjs";
import { blanksIn } from "../../desk/logic/messages.js";

const NOW = Date.parse("2026-12-28T20:00:00Z");
const feature = (event, over = {}, geometry = null) => ({ geometry, properties: {
  id: event, event, status: "Actual", messageType: "Alert", ends: "2026-12-30T22:00:00-05:00", expires: "2026-12-28T23:00:00-05:00",
  affectedZones: ["https://api.weather.gov/zones/forecast/FLZ069"], ...over } });
const read = (...features) => readAlerts({ features }, NOW);
const NAPLES = { lat: 26.14, lng: -81.79, zones: ["forecast/FLZ069", "county/FLC021", "fire/FLZ069"] };
const square = (x, y, r) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r], [x - r, y - r]];

test("only real alerts still in force, for events that matter, are kept", () => {
  assert.equal(readAlerts({}, NOW), null, "an answer that is not one is not an all clear");
  assert.deepEqual(read().length, 0);
  assert.deepEqual(read(feature("Hurricane Warning"), feature("Wind Advisory"), feature("Flood Warning", { status: "Test" }), feature("Flood Watch", { messageType: "Cancel" })).map((a) => a.event), ["Hurricane Warning"]);
  assert.equal(read(feature("Flood Warning", { ends: "2026-12-28T14:00:00-05:00" })).length, 0, "ended an hour ago");
  // A hurricane warning has no end yet: it stands until the notice expires.
  assert.equal(read(feature("Hurricane Warning", { ends: null }))[0].ends, "");
  assert.equal(read(feature("Hurricane Warning", { ends: null, expires: "2026-12-28T14:00:00-05:00" })).length, 0);
});

test("a drawn area decides on its own; without one, the zones do", () => {
  const [zones] = read(feature("Hurricane Warning"));
  assert.equal(covers(zones, NAPLES), true);
  assert.equal(covers(zones, { ...NAPLES, zones: ["forecast/FLZ070"] }), false);
  assert.equal(covers(zones, { ...NAPLES, zones: ["fire/FLZ069"] }), false, "a fire zone with the same code is another zone");
  const at = (coordinates, type = "Polygon") => read(feature("Flash Flood Warning", { affectedZones: ["https://api.weather.gov/zones/county/FLC021"] }, { type, coordinates }))[0];
  assert.equal(covers(at([square(-81.79, 26.14, 0.1)]), NAPLES), true);
  assert.equal(covers(at([square(-80, 26.14, 0.1)]), NAPLES), false, "the county is named, but the area is elsewhere in it");
  assert.equal(covers(at([square(-81.79, 26.14, 0.2), square(-81.79, 26.14, 0.1)]), NAPLES), false, "inside a hole");
  assert.equal(covers(at([[square(-80, 26, 0.1)], [square(-81.79, 26.14, 0.1)]], "MultiPolygon"), NAPLES), true);
});

test("one line an event, warnings first, and no watch beside its own warning", () => {
  const later = feature("Flood Warning", { id: "later", ends: "2026-12-31T22:00:00-05:00" });
  const found = alertsAt(read(feature("Hurricane Watch"), feature("Storm Surge Watch"), feature("Flood Warning"), later, feature("Hurricane Warning")), NAPLES);
  assert.deepEqual(found.map((a) => a.event), ["Hurricane Warning", "Flood Warning", "Storm Surge Watch"]);
  assert.equal(found[1].id, "later");
  // 10 PM Central is after 10:30 PM Eastern.
  const central = feature("Flood Warning", { id: "central", ends: "2026-12-31T22:00:00-06:00" }), eastern = feature("Flood Warning", { id: "eastern", ends: "2026-12-31T22:30:00-05:00" });
  assert.equal(alertsAt(read(central, eastern), NAPLES)[0].id, "central");
  assert.deepEqual(alertsAt(read(feature("Red Flag Warning"), feature("Fire Weather Watch")), NAPLES).map((a) => a.event), ["Red Flag Warning"]);
  assert.equal(alertsAt(read(feature("Tropical Storm Warning"), feature("Extreme Wind Warning")), NAPLES)[0].event, "Extreme Wind Warning");
  assert.ok(endOrder("") > endOrder("2026-12-31T22:00:00-06:00"), "no end yet is the last to end");
});

test("the end is told by the clock where the property is", () => {
  assert.equal(untilText("2027-01-02T22:00:00-05:00"), "Sat, Jan 2, 10 PM");
  assert.equal(untilText("2027-01-02T08:30:00-08:00"), "Sat, Jan 2, 8:30 AM");
  assert.equal(untilText(""), "");
});

test("a home in a hurricane warning sees its deductible, and what is missing", () => {
  const { asset, entity } = findAsset("home-marina");
  const lines = (over, kind = "hurricane") => { const a = { ...asset, ...over }; return costLines(kind, a, { ...entity, assets: [a] }); };
  const live = asset.policies.map((p) => (p.id === "wind-marina" ? { ...p, renewalInDays: 100 } : p));
  assert.deepEqual(lines({ policies: live }), [
    { label: "Hurricane deductible", text: "2% ($18,400)", ok: true },
    { label: "Flood cover", text: "$250,000, $2,000 deductible", ok: true },
  ]);
  const set = (id, over) => live.map((p) => (p.id === id ? { ...p, ...over } : p));
  assert.equal(lines({ policies: set("wind-marina", { deductibles: [["Hurricane", "2%"]] }) })[0].text, "$18,400 (2%)");
  assert.deepEqual(lines({})[0], { label: "Wind cover", text: "The Windstorm policy is no longer in force.", ok: false });
  assert.deepEqual(lines({ policies: asset.policies.slice(0, 2) })[0], { label: "Wind cover", text: "The Homeowners (HO-3) policy leaves wind out.", ok: false });
  assert.equal(lines({ policies: set("wind-marina", { renewalInDays: -5, autoRenew: true }) })[0].text, "2% ($18,400), renewal not confirmed");
  assert.equal(lines({ policies: set("flood-marina", { renewalInDays: -5, autoRenew: true }) })[1].text, "$250,000, $2,000 deductible, renewal not confirmed");
  // The hurricane's own comes before one for wind and hail, and each keeps its name.
  const rows = (...deductibles) => { const l = lines({ policies: [{ ...asset.policies[0], endorsements: [], deductibles }] })[0]; return `${l.label}: ${l.text}`; };
  assert.equal(rows(["Wind/hail", "$2,500"], ["Hurricane", "5%"]), "Hurricane deductible: $46,000 (5%)");
  assert.equal(rows(["Wind/hail", "$2,500"], ["Named storm", "$9,000"]), "Named storm deductible: $9,000");
  assert.equal(rows(["Hurricane", "Excluded"]), 'Hurricane deductible: Listed as "Excluded"');
  assert.equal(lines({ policies: [{ ...asset.policies[0], endorsements: [], deductibles: [["Hurricane", "N/A"]] }] })[0].ok, false);
  assert.equal(rows(["Hurricane", "$0"]), "Hurricane deductible: $0");
  assert.equal(rows(["All-peril", "$5,000"], ["Wind/hail", "$2,500"]), "Wind deductible: $2,500");
  // Not in force is not always ended.
  assert.equal(lines({ policies: set("flood-marina", { effectiveInDays: 10 }) })[1].text, "The Flood (NFIP) policy has not started yet.");
  assert.equal(lines({ policies: set("flood-marina", { status: "" }) })[1].text, "The Flood (NFIP) policy isn't confirmed as in force.");
  // A policy in force that leaves it out is not "no policy", and says more than an old one.
  const bare = { ...asset.policies[0], coverages: [{ label: "Dwelling", limit: "$900,000" }, { label: "Fire", limit: "Excluded" }] };
  assert.equal(lines({ policies: [{ ...bare, id: "old", renewalInDays: -90 }, bare] }, "fire")[0].text, "The Homeowners (HO-3) policy leaves fire out.");
  // Only a general deductible on file: it is not called the hurricane one.
  const home = [{ ...asset.policies[0], endorsements: [] }];
  assert.deepEqual(lines({ policies: home })[0], { label: "Hurricane deductible", text: "Not on file", ok: false });
  assert.match(lines({ policies: home })[1].text, /^No flood policy on file/);
  assert.equal(lines({ policies: set("flood-marina", { deductibles: [["Flood", "10% of loss"]] }) })[1].text, "$250,000, 10% of loss deductible");
  assert.equal(lines({ policies: [{ ...asset.policies[0], coverages: [{ label: "Dwelling", limit: "Replacement cost" }] }] }, "fire")[0].text, "Replacement cost, $5,000 deductible", "a limit in words does not hide the deductible");
  assert.deepEqual(lines({ policies: [] }).map((l) => l.ok), [false, false]);
  assert.deepEqual(lines({}, "fire"), [{ label: "Fire cover", text: "$920,000, $5,000 deductible", ok: true }]);
  assert.deepEqual(lines({}, ["hurricane", "flood"]).map((l) => l.label), ["Wind cover", "Flood cover"], "a flood watch adds no second line");
  assert.deepEqual(costLines("hurricane", findAsset("tesla-my").asset, entity), []);
});

test("every event has steps, and the message leaves only the blanks the desk fills", () => {
  for (const [a] of EVENTS_WATCHED.map((e) => read(feature(e)))) {
    assert.ok(stepsFor(a.kind).length > 3);
    const m = stormMessage(a, new Date(2026, 11, 28));
    assert.equal(m.subject, `${a.event}, December 28: what to do now`);
    assert.ok(!/ a [AEIOU]/.test(m.body));
    assert.deepEqual(blanksIn(m.subject + m.body).sort(), ["broker", "first_name", "items"]);
    assert.ok(m.body.length < 2000);
  }
});

test("two kinds at once make one list, with nothing twice", () => {
  const both = stepsFor(["hurricane", "flood"]);
  assert.equal(new Set(both).size, both.length);
  assert.match(both[0], /officials/);
  assert.match(both.at(-1), /receipt/);
  assert.ok(both.length < stepsFor("hurricane").length + stepsFor("flood").length);
});

test("the desk sees each event with the assets inside it", () => {
  const [hurricane, flood] = read(feature("Hurricane Warning"), feature("Flood Watch"));
  const rows = [{ asset: { id: "a" } }, { asset: { id: "b" } }, { asset: { id: "c" } }];
  const groups = byEvent(rows, new Map([["a", [flood]], ["b", [hurricane, flood]]]));
  assert.deepEqual(groups.map((g) => [g.event, g.rows.map((r) => r.asset.id)]), [["Hurricane Warning", ["b"]], ["Flood Watch", ["a", "b"]]]);
});
