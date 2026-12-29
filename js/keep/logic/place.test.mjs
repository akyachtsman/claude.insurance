import { test } from "node:test";
import assert from "node:assert/strict";
import { floodFrom, floodText, isTyped, keepKnown, placeOf, takesAddress, withPlace, withUnit, zoneOf } from "./place.js";
import { analyzeAsset } from "./analysis.js";
import { answersOf, attrsWith } from "./underwriting.js";
import { SETTINGS } from "../../test-settings.mjs";

const PLACE = { address: "1 Test Way, Naples, FL 34102", state: "FL", lat: 26.14, lng: -81.79, zones: ["forecast/FLZ069", "county/FLC021", "fire/FLZ069"], flood: { zone: "AE", risk: "high" }, at: "2026-12-28" };
const X = { FLD_ZONE: "X", ZONE_SUBTY: "AREA OF MINIMAL FLOOD HAZARD", SFHA_TF: "F" }, AE = { FLD_ZONE: "AE", ZONE_SUBTY: null, SFHA_TF: "T" };

test("a place is read back only when it has an address and a point", () => {
  assert.deepEqual(placeOf({ attrs: { uw: { place: PLACE } } }), PLACE);
  for (const place of [null, "1 Test Way", { ...PLACE, address: "" }, { ...PLACE, lat: "26" }]) assert.equal(placeOf({ attrs: { uw: { place } } }), null);
  assert.equal(placeOf({}), null);
  const odd = placeOf({ attrs: { uw: { place: { ...PLACE, state: "ZZ", zones: ["forecast/FLZ069", "x", 4], flood: { zone: "AE", risk: "dire" } } } } });
  assert.deepEqual([odd.state, odd.zones, odd.flood], ["", ["forecast/FLZ069"], null]);
});

test("only the address that was typed is taken without asking", () => {
  const spring = "200 S Spring St, Los Angeles, CA 90012", eighth = "735 8th St S, Naples, FL 34102", main = "100 Main St, Miami, FL 33101";
  const pointe = "400 S Pointe Dr, Miami Beach, FL 33139", us1 = "11911 US Hwy 1, North Palm Beach, FL 33408";
  for (const [found, typed] of [[spring, "200 south spring street, los angeles"], [eighth, "735 8th St S, Naples, FL 34102"], [eighth, "735 8th st s 34102"],
    [pointe, "400 South Pointe Drive Apt 4B, Miami Beach, FL"], [eighth, "735 8th St S, Unit S, Naples"], [pointe, "400 S Pointe Dr #1204 Miami Beach"], ["200 S Dixie Hwy, South Miami, FL 33143", "200 south dixie highway south miami florida"], [us1, "11911 US Highway #1, North Palm Beach, FL"],
    ["1 Broadway, San Diego, CA 92101", "1 broadway san diego ca"], ["1 Broadway, New York, NY 10004", "1 Broadway, New York, New York 10004-1007"],
    ["555 California St, San Francisco, CA 94104", "555 California Street, San Francisco, California"], ["175 5th St N, St Petersburg, FL 33701", "175 5th St North, Saint Petersburg, Florida 33701"], ["81868 SR A1A, St Mary's, FL 33036", "81868 sr a1a st marys fl"]]) assert.equal(isTyped(found, typed), true, typed);
  for (const [found, typed] of [[spring, "200 N Spring St, Los Angeles, CA 90012"], [spring, "200 spring st, los angeles"], [main, "100 N Main St, Miami, FL"], [main, "101 Main St, Miami, FL"],
    ["200 S Dixie Hwy, Miami, FL 33133", "200 Dixie Hwy, South Miami, FL"], ["200 Dixie Hwy S, Miami, FL 33133", "200 Dixie Hwy, South Miami, FL"],
    ["200 Dixie Hwy S, Miami, FL 33133", "200 Dixie Hwy South Miami FL"], ["100 Lake Way, North Palm Beach, FL 33408", "100 N Lake Way, Palm Beach, FL"], [main, "100 Main St, Tampa, FL"], [main, "100 Main St, Miami, FL 33102"], [main, "100 Elm St, Miami, FL 33101"], ["100 W Broadway, San Diego, CA 92101", "100 W Elm, San Diego"],
    ["9 State Rd 7, Margate, FL 33063", "9 State Rd 9, Margate"], [main, "100 Main St"], [main, "100 Main Ave, Miami, FL"],
    [main, "100 Old Main St, Miami, FL"], [main, "100 Main, Miami, FL"], ["111 NW 1st St, Miami, FL 33128", "111 NW 1st Ct, Miami, FL"], ["100 Ave B, New York, NY 10009", "100 Avenue A, New York, NY"]]) assert.equal(isTyped(found, typed), false, typed);
});

test("the unit the client typed is put back on the building's address", () => {
  const found = "400 S Pointe Dr, Miami Beach, FL 33139", unit = (typed) => withUnit(found, typed);
  assert.equal(unit("400 s pointe dr apt 4b, miami beach fl"), "400 S Pointe Dr Apt 4B, Miami Beach, FL 33139");
  assert.equal(unit("400 S Pointe Dr #1204 Miami Beach"), "400 S Pointe Dr #1204, Miami Beach, FL 33139");
  assert.equal(unit("400 S Pointe Dr, Unit PH2, Miami Beach"), "400 S Pointe Dr Unit PH2, Miami Beach, FL 33139");
  for (const typed of ["400 s pointe dr miami beach fl", "400 Unity Way", "400 Suite Life Rd"]) assert.equal(unit(typed), found);
  // A road's number is not a unit.
  for (const [road, typed] of [["US Hwy 1", "US Highway #1"], ["State Rd 7", "State Rd #7"], ["County Rd 12", "county rd #12"]]) {
    const at = `12 ${road}, Miami, FL 33139`;
    assert.equal(withUnit(at, `12 ${typed}, miami`), at);
    assert.equal(withUnit(at, `12 ${typed} apt 12b, miami`), `12 ${road} Apt 12B, Miami, FL 33139`);
  }
  assert.equal(withUnit("12 Main St, Naples, FL", "12 main st #12"), "12 Main St #12, Naples, FL");
  assert.equal(unit("400 Ocean Rd #4"), "400 S Pointe Dr #4, Miami Beach, FL 33139");
  assert.equal(withUnit("1 Test Way Unit 3, Naples, FL", "1 test way unit 3"), "1 Test Way Unit 3, Naples, FL");
});

test("a car has no fixed address", () => {
  assert.equal(takesAddress({ type: "home" }), true);
  assert.equal(takesAddress({ type: "auto" }), false);
});

test("weather zones are named by kind and code", () => {
  assert.equal(zoneOf("https://api.weather.gov/zones/fire/CAZ362"), "fire/CAZ362");
  assert.equal(zoneOf("https://api.weather.gov/zones/coastal/AMZ651"), "");
  assert.equal(zoneOf(null), "");
});

test("the flood zone is the riskiest at the point, and says when a high-risk one is beside it", () => {
  assert.deepEqual(floodFrom([X, AE], [X, AE]), { zone: "AE", risk: "high" });
  assert.deepEqual(floodFrom([X], [X]), { zone: "X", risk: "low" });
  assert.deepEqual(floodFrom([X], [X, AE]), { zone: "X", risk: "near" });
  assert.deepEqual(floodFrom([{ ...X, ZONE_SUBTY: "0.2 PCT ANNUAL CHANCE FLOOD HAZARD" }], []), { zone: "X", risk: "moderate" });
  assert.deepEqual(floodFrom([{ FLD_ZONE: "D", SFHA_TF: "F" }], []), { zone: "D", risk: "unknown" });
  assert.equal(floodFrom([X, { FLD_ZONE: "D", SFHA_TF: "F" }], []).risk, "unknown", "part not studied is not low risk");
  assert.deepEqual(floodFrom([], []), { zone: "", risk: "unmapped" });
  assert.equal(floodText({ zone: "AE", risk: "high" }), "Flood zone AE, high risk");
  assert.equal(floodText({ zone: "X", risk: "near" }), "Flood zone X, next to a high-risk zone");
  assert.equal(floodText({ zone: "", risk: "unmapped" }), "Not on FEMA's flood map");
  assert.equal(floodText(null), "Flood zone not checked");
});

test("saving a place keeps the other answers and answers the state and flood questions", () => {
  const attrs = { employees: 3, uw: { built: 1990, state: "CA", traits: ["coastal"] } };
  const next = withPlace(attrs, PLACE);
  assert.deepEqual(next, { employees: 3, floodZone: true, uw: { built: 1990, state: "FL", traits: ["coastal"], place: { ...PLACE, saidState: "CA" } } });
  assert.deepEqual(attrs, { employees: 3, uw: { built: 1990, state: "CA", traits: ["coastal"] } }, "the original is untouched");
  assert.equal(withPlace(next, { ...PLACE, flood: { zone: "X", risk: "low" } }).floodZone, false);
  // The next address's zone is not known: the old map answer goes with the old address.
  assert.equal("floodZone" in withPlace(next, { ...PLACE, flood: null }), false);
  assert.equal("floodZone" in withPlace(next, null), false);
  assert.equal("place" in withPlace(next, null).uw, false);
  assert.deepEqual(withPlace(next, { ...PLACE, state: "PR" }).uw.state, undefined, "a territory is not on the forms' list of states");
  // The client's own answer stays where the map has none.
  assert.equal(withPlace({ floodZone: true }, { ...PLACE, flood: null }).floodZone, true);
  assert.deepEqual(withPlace(undefined, null), { uw: {} });
  assert.equal(withPlace(withPlace({ uw: { state: "FL" } }, { ...PLACE, state: "PR" }), null).uw.state, "FL");
  // The state goes with the address, and one the client gave before it comes back.
  assert.equal("state" in withPlace(withPlace({}, PLACE), null).uw, false);
  assert.equal(withPlace(withPlace(withPlace({ uw: { state: "FL" } }, PLACE), { ...PLACE, lat: 34, state: "CA" }), null).uw.state, "FL");
  assert.equal(withPlace({ uw: { state: "TX", place: PLACE } }, null).uw.state, "TX", "answered again since");
  // What the client said before any address comes back with the address gone.
  for (const said of [true, false]) assert.equal(withPlace(withPlace(withPlace({ floodZone: said }, PLACE), { ...PLACE, lat: 26.2 }), null).floodZone, said);
});

test("the same address looked up again loses nothing a service could not say this time", () => {
  const now = { ...PLACE, zones: ["forecast/FLZ070"], flood: { zone: "X", risk: "low" }, at: "2027-01-05" };
  assert.deepEqual(keepKnown(now, PLACE), now);
  assert.deepEqual(keepKnown({ ...now, flood: null }, PLACE), { ...now, flood: PLACE.flood });
  assert.deepEqual(keepKnown({ ...now, zones: [] }, PLACE), { ...now, zones: PLACE.zones, at: PLACE.at }, "old zones keep their date");
  const other = { ...now, address: "2 Test Way", lat: 26.2, flood: null, zones: [] };
  assert.deepEqual(keepKnown(other, PLACE), other, "another address takes nothing from the last one");
  assert.deepEqual(keepKnown(other, null), other);
  // The client has said otherwise since, and the map has not changed its answer.
  const said = { ...withPlace({}, PLACE), floodZone: false };
  assert.equal(withPlace(said, { ...PLACE, at: "2027-01-05" }).floodZone, false);
  assert.equal(withPlace(said, { ...PLACE, address: "2 Test Way", lat: 26.2 }).floodZone, true);
});

test("a home in a high-risk zone with no flood policy is a gap", () => {
  const home = (flood) => ({ type: "home", value: 900000, policies: [], held: [], attrs: withPlace({}, { ...PLACE, flood }) });
  const flood = (asset) => analyzeAsset(asset, SETTINGS).recommended.find((c) => c.id === "flood");
  assert.equal(flood(home({ zone: "AE", risk: "high" })).status, "gap");
  assert.equal(flood(home({ zone: "X", risk: "low" })), undefined);
  assert.ok(flood(home({ zone: "X", risk: "near" })), "beside one, it is still suggested");
});

test("the Shop form keeps the place when it saves", () => {
  const asset = { type: "home", attrs: withPlace({}, PLACE) };
  const saved = attrsWith(asset, { ...answersOf(asset), values: { ...answersOf(asset).values, built: "1990" } });
  assert.deepEqual(saved.attrs.uw.place, PLACE);
  assert.equal(saved.attrs.floodZone, true);
});
