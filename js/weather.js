// weather.js — the two public services asked from the browser: the National Weather
// Service (warnings, and which of its zones a point is in) and FEMA (flood zones).
// Neither needs a key, and neither is told who is asking for. Warnings are asked for by
// state and matched here (keep/logic/alerts.js), so checking them sends no address.
import { EVENTS_WATCHED, alertsAt, readAlerts } from "./keep/logic/alerts.js";
import { floodFrom, placeOf, zoneOf } from "./keep/logic/place.js";

const NWS = "https://api.weather.gov";
const FEMA = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query";
const WAIT = 12000;

// Both services drop a connection now and then, so each is asked twice. null: no answer.
async function ask(url) {
  for (let tries = 0; tries < 2; tries += 1) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(WAIT), referrerPolicy: "no-referrer" });
      if (res.ok) return await res.json();
      if (res.status < 500 && res.status !== 429) return null;
    } catch { /* asked again, then said to be missing */ }
  }
  return null;
}

async function zonesAt({ lat, lng }) {
  const got = await ask(`${NWS}/points/${lat.toFixed(4)},${lng.toFixed(4)}`);
  const p = (got && got.properties) || {};
  return [p.forecastZone, p.county, p.fireWeatherZone].map(zoneOf).filter(Boolean);
}

async function floodAt({ lat, lng }) {
  const rows = async (extra) => {
    const got = await ask(`${FEMA}?${new URLSearchParams({
      geometry: `${lng},${lat}`, geometryType: "esriGeometryPoint", inSR: "4326", spatialRel: "esriSpatialRelIntersects",
      outFields: "FLD_ZONE,ZONE_SUBTY,SFHA_TF", returnGeometry: "false", f: "json", ...extra,
    })}`);
    return got && Array.isArray(got.features) ? got.features.map((f) => f.attributes || {}) : null;
  };
  const [here, around] = await Promise.all([rows({}), rows({ distance: "30", units: "esriSRUnit_Meter" })]);
  return here && around ? floodFrom(here, around) : null;
}

const today = () => new Date().toISOString().slice(0, 10);

// A found address → the asset's place (keep/logic/place.js). What a service could not
// say is left out, and the page says it was not checked.
export async function describePlace(match) {
  const [zones, flood] = await Promise.all([zonesAt(match), floodAt(match)]);
  return { address: match.address, state: match.state, lat: match.lat, lng: match.lng, zones, flood, at: today() };
}

// ── Warnings now ────────────────────────────────────────────────────────────
const FRESH = 5 * 60000;
let last = { key: "", at: 0, alerts: null };
async function alertsIn(states) {
  const key = states.join(",");
  // One that has run out may have been replaced, so it is asked again, not just dropped.
  if (last.key === key && last.alerts && Date.now() - last.at < FRESH && last.alerts.every((a) => a.over > Date.now())) return last;
  const alerts = readAlerts(await ask(`${NWS}/alerts/active?area=${key}&event=${encodeURIComponent(EVENTS_WATCHED.join(","))}`));
  if (alerts) last = { key, at: Date.now(), alerts };
  return alerts ? last : null;
}

// The service redraws its zones about twice a year, so old ones are read again, for this
// visit only: a broker can't save them on a client's asset.
const STALE = 180 * 86400000, AT_ONCE = 5;
const reread = new Map();
async function zonesFor(place) {
  if (place.zones.length && Date.now() - Date.parse(place.at) < STALE) return { zones: place.zones, known: true };
  const key = `${place.lat},${place.lng}`;
  if (!reread.has(key)) {
    const zones = await zonesAt(place);
    if (zones.length) reread.set(key, zones);
  }
  // Old zones are still worth matching, but a miss against them proves nothing.
  return { zones: reread.get(key) || place.zones, known: reread.has(key) };
}

// → { ok, hits: Map(asset id → its alerts), unchecked, at (when they were read) }. `ok` is false when the warnings
// could not be read, which is never the same as there being none. `unchecked` counts the
// addresses whose state or zones are missing or too old, so that no hit there is not an all clear.
export async function stormWatch(assets) {
  const placed = assets.map((asset) => ({ asset, place: placeOf(asset) })).filter((x) => x.place);
  const hits = new Map(), states = [...new Set(placed.map((x) => x.place.state).filter(Boolean))].sort();
  if (!states.length) return { ok: true, hits, unchecked: placed.length, at: Date.now() };
  const read = await alertsIn(states);
  if (!read) return { ok: false, hits, unchecked: placed.length, at: Date.now() };
  let unchecked = 0;
  for (let i = 0; i < placed.length; i += AT_ONCE) {
    await Promise.all(placed.slice(i, i + AT_ONCE).map(async ({ asset, place }) => {
      const { zones, known } = await zonesFor(place);
      if (!known || !place.state) unchecked += 1;
      const found = alertsAt(read.alerts, { ...place, zones });
      if (found.length) hits.set(asset.id, found);
    }));
  }
  return { ok: true, hits, unchecked, at: read.at };
}
