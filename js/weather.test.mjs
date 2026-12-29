import { test } from "node:test";
import assert from "node:assert/strict";
import { stormWatch } from "./weather.js";

const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const home = (id, lat, over = {}) => ({ id, attrs: { uw: { place: { address: "1 Test Way", state: "FL", lat, lng: -81.79, zones: ["forecast/FLZ069"], at: day(1), ...over } } } });
const warning = (zone) => ({ features: [{ geometry: null, properties: { id: "w", event: "Hurricane Warning", status: "Actual", messageType: "Alert", ends: null, expires: "2099-01-01T00:00:00Z", affectedZones: [`https://api.weather.gov/zones/forecast/${zone}`] } }] });
// `points` is the zone the service puts every point in now, or null when it does not answer.
function service(alerts, points) {
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const body = String(url).includes("/points/") ? points && { properties: { forecastZone: `https://api.weather.gov/zones/forecast/${points}` } } : alerts;
    return body ? { ok: true, status: 200, json: async () => body } : { ok: false, status: 503 };
  };
  return asked;
}

// The answer about warnings is kept for five minutes, so each test uses its own state.
test("old zones are read again, and when they can't be, the property counts as unchecked", async () => {
  const old = { at: day(200), state: "GA" };
  service(warning("FLZ070"), null);
  const missed = await stormWatch([home("a", 26.1, old)]);
  assert.deepEqual([missed.ok, missed.hits.size, missed.unchecked], [true, 0, 1]);
  service(null, "FLZ070");
  const found = await stormWatch([home("a", 26.1, old)]);
  assert.deepEqual([[...found.hits.keys()], found.unchecked], [["a"], 0]);
});

test("fresh zones ask for the state's warnings and nothing about the address", async () => {
  const asked = service(warning("FLZ069"), null);
  const { hits, unchecked } = await stormWatch([home("a", 26.1), home("b", 26.2, { zones: ["forecast/FLZ001"] })]);
  assert.deepEqual([[...hits.keys()], unchecked, asked.length], [["a"], 0, 1]);
  assert.match(asked[0], /alerts\/active\?area=FL&/);
});

test("a warning that has run out is asked about again, not shown from memory", async () => {
  const soon = warning("FLZ069"), place = { state: "SC" };
  soon.features[0].properties.ends = new Date(Date.now() + 60).toISOString();
  service(soon, null);
  const first = await stormWatch([home("a", 26.1, place)]);
  assert.equal(first.hits.size, 1);
  const asked = service(warning("FLZ070"), null);
  assert.equal((await stormWatch([home("a", 26.1, place)])).at, first.at, "kept, with the time it was read");
  await new Promise((r) => setTimeout(r, 80));
  assert.equal((await stormWatch([home("a", 26.1, place)])).hits.size, 0);
  assert.equal(asked.length, 1);
});

test("no answer about warnings is not an all clear", async () => {
  service(null, null);
  assert.equal((await stormWatch([home("a", 26.1, { state: "AL" })])).ok, false);
  assert.equal((await stormWatch([home("a", 26.1, { state: "" })])).unchecked, 1, "no state to ask about");
  assert.equal((await stormWatch([{ id: "x", attrs: {} }])).ok, true, "nothing has an address, so there was nothing to ask");
});
