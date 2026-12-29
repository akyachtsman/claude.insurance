// keep/logic/place.js — where an asset is: the address the client gave, the point it
// stands on, its flood zone and its weather zones. Pure (place.test.mjs).
//
// It is kept in `attrs.uw.place`, with the other underwriting answers, so the client's
// broker reads it and the people a client shares their records with do not:
//   { address, state, lat, lng, zones: ["forecast/FLZ173", …], flood: { zone, risk } | null, at: "2026-12-28" }
// Only a looked-up address is kept: a typed one has no point to check.
// `said` and `saidState` hold the client's own flood answer and state from before it.

import { US_STATES } from "./underwriting.js";

export const PLACE_TYPES = ["home", "commercial-space", "business", "watercraft", "other"];
export const takesAddress = (asset) => PLACE_TYPES.includes(asset.type);

const ZONE = /^(forecast|county|fire)\/[A-Z]{2}[CZ]\d{3}$/;
// One state the Weather Service does not know fails the question for every client in it.
const LISTED = US_STATES.map(([code]) => code), STATES = new Set([...LISTED, "PR", "VI", "GU", "AS", "MP"]);
const RISKS = ["high", "near", "moderate", "unknown", "low", "unmapped"];

// The asset's place, or null for none or one that does not read as one.
export function placeOf(asset) {
  const p = asset && asset.attrs && asset.attrs.uw && asset.attrs.uw.place;
  if (!p || typeof p !== "object" || typeof p.address !== "string" || !p.address || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return null;
  const flood = p.flood && RISKS.includes(p.flood.risk) ? { zone: String(p.flood.zone || ""), risk: p.flood.risk } : null;
  return {
    address: p.address, state: STATES.has(p.state) ? p.state : "", lat: p.lat, lng: p.lng,
    zones: (Array.isArray(p.zones) ? p.zones : []).filter((z) => ZONE.test(z)), flood, at: String(p.at || ""),
  };
}

// "https://api.weather.gov/zones/forecast/FLZ173" → "forecast/FLZ173", or "" for another kind.
export function zoneOf(url) {
  const z = String(url || "").split("/").slice(-2).join("/");
  return ZONE.test(z) ? z : "";
}

// ── Flood zone ──────────────────────────────────────────────────────────────
// FEMA's rows for the point itself, and for 30 meters around it: the point is worked
// out from the street number, so a home at a zone's edge can land on either side.
const zoneRisk = (row) => {
  const zone = String(row.FLD_ZONE || "").trim();
  if (row.SFHA_TF === "T") return "high";
  if (zone !== "X") return "unknown"; // D, open water, not included
  return !row.ZONE_SUBTY || /minimal/i.test(row.ZONE_SUBTY) ? "low" : "moderate";
};
export function floodFrom(here, around) {
  const worst = (rows) => rows.map((r) => ({ zone: String(r.FLD_ZONE || "").trim(), risk: zoneRisk(r) }))
    .sort((a, b) => RISKS.indexOf(a.risk) - RISKS.indexOf(b.risk))[0];
  const at = worst(here), by = worst(around);
  if (!at) return by && by.risk === "high" ? { zone: "", risk: "near" } : { zone: "", risk: "unmapped" };
  return at.risk !== "high" && by && by.risk === "high" ? { zone: at.zone, risk: "near" } : at;
}

const RISK_TEXT = { high: "high risk", near: "next to a high-risk zone", moderate: "moderate risk", low: "low risk", unknown: "risk not studied by FEMA" };
export function floodText(flood) {
  if (!flood) return "Flood zone not checked";
  if (flood.risk === "unmapped") return "Not on FEMA's flood map";
  return `Flood zone${flood.zone ? ` ${flood.zone}` : ""}, ${RISK_TEXT[flood.risk]}`;
}

// The answer to "In a high-risk flood zone", where the map gives one. Beside such a zone,
// or at moderate risk, it stays unanswered, and flood cover is still suggested.
const floodAnswer = (flood) => ({ high: true, low: false }[flood && flood.risk]);

// The Census Bureau answers with its nearest address, which can be another street: "200 N
// Spring St" finds 200 S Spring St. Is the one found what was typed, word for word but for
// spelling? Only then is it taken without asking. A city, state or ZIP may be left out.
const SPELLED = {
  NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W", NORTHEAST: "NE", NORTHWEST: "NW", SOUTHEAST: "SE", SOUTHWEST: "SW",
  STREET: "ST", SAINT: "ST", AVENUE: "AVE", AV: "AVE", BOULEVARD: "BLVD", DRIVE: "DR", ROAD: "RD", LANE: "LN", COURT: "CT",
  PLACE: "PL", TERRACE: "TER", CIRCLE: "CIR", HIGHWAY: "HWY", PARKWAY: "PKWY", TRAIL: "TRL", SQUARE: "SQ", PLAZA: "PLZ",
  ALLEY: "ALY", CAUSEWAY: "CSWY", EXPRESSWAY: "EXPY", COVE: "CV", POINT: "PT", HEIGHTS: "HTS", FT: "FORT", MOUNT: "MT",
};
const wordsOf = (text) => text.toUpperCase().replace(/['.]/g, "").split(/[^A-Z0-9]+/).filter(Boolean).map((w) => SPELLED[w] || w);
const SIDE = /^[NS]?[EW]?$/;
export function isTyped(address, typed) {
  const [street, ...rest] = address.split(", "), [state, zip = ""] = (rest.pop() || "").split(" ");
  const named = (US_STATES.find(([code]) => code === state) || [])[1], road = wordsOf(street), city = rest.flatMap(wordsOf);
  let text = String(typed).trim().replace(/\b(\d{5})-\d{4}$/, "$1")
    .replace(UNIT, (_, kind, n) => (!kind && road.includes(n) ? ` ${n} ` : " "));
  if (named) text = text.replace(new RegExp(`\\b${named}(?=\\W*(\\d{5})?$)`, "i"), state);
  const parts = text.split(",").map(wordsOf), said = parts.flat(), withZip = Boolean(zip) && said.length > road.length && said.at(-1) === zip;
  // In order, and with the commas where they belong: "Dixie Hwy S, Miami" is not "Dixie Hwy, South Miami".
  const commas = parts.map((_, i) => parts.slice(0, i + 1).flat().length);
  const same = [city, []].some((c) => [[state], []].some((s) => {
    const tail = [...c, ...s, ...(withZip ? [zip] : [])], ends = [road.length, road.length + c.length, road.length + c.length + s.length, said.length];
    return (c.length || withZip) && said.join(" ") === [...road, ...tail].join(" ") && commas.every((at) => ends.includes(at));
  }));
  // With no comma and no ZIP, a side of town could be the street's or the city's.
  return same && (withZip || commas[0] === road.length || !SIDE.test(road.at(-1)));
}

// The Census Bureau finds the building and drops the unit, so the typed one is put back:
// ("400 S Pointe Dr, Miami Beach, FL 33139", "400 s pointe dr apt 4b") → "400 S Pointe Dr Apt 4B, Miami …"
const UNIT = /(?:\b(unit|apt|apartment|suite|ste)\b\.?|#)\s*#?\s*([a-z]{0,2}\d[\w-]*|ph|[a-z])(?![\w'])/gi;
// A number the Bureau kept is the road's, as in "US Highway #1".
export function withUnit(address, typed) {
  const [street, ...rest] = address.split(", "), road = street.toUpperCase().split(/\s+/).slice(1);
  const [, kind, number] = [...String(typed).matchAll(UNIT)].find(([, , n]) => !road.includes(n.toUpperCase())) || [];
  if (!number || street.match(UNIT)) return address;
  return [`${street} ${kind ? `${kind[0].toUpperCase()}${kind.slice(1).toLowerCase()} ` : "#"}${number.toUpperCase()}`, ...rest].join(", ");
}

const samePoint = (a, b) => a.lat === b.lat && a.lng === b.lng;
// The same address looked up again: what a service could not say this time stays as it was.
export function keepKnown(found, before) {
  if (!before || !samePoint(before, found)) return found;
  return { ...found, flood: found.flood || before.flood, ...(found.zones.length ? {} : { zones: before.zones, at: before.at }) };
}

// The asset's new `attrs` with this place, or without one (null). The state and the
// flood answer follow the address; an answer the map did not give is the client's own.
export function withPlace(attrs, place) {
  const next = { ...(attrs || {}) }, uw = { ...(next.uw || {}) };
  next.uw = uw;
  const old = uw.place, before = floodAnswer(old && old.flood);
  // The client's own answers from before any address, put back when the address's no longer hold.
  const said = old ? old.said : next.floodZone, saidState = old ? old.saidState : uw.state;
  if (place) uw.place = { ...place, ...(said === undefined ? {} : { said }), ...(saidState ? { saidState } : {}) };
  else delete uw.place;
  if (!place && old && (uw.state || "") === (LISTED.includes(old.state) ? old.state : "")) {
    if (saidState) uw.state = saidState;
    else delete uw.state;
  }
  // The other forms list the states only, so a territory is no answer to theirs.
  if (place && LISTED.includes(place.state)) uw.state = place.state;
  else if (place && place.state) delete uw.state;
  const now = floodAnswer(place && place.flood);
  // The map says what it said before, so an answer the client has changed since stands.
  if (place && old && samePoint(old, place) && now === before) return next;
  if (now !== undefined) next.floodZone = now;
  else if (before !== undefined && next.floodZone === before) {
    if (said === undefined) delete next.floodZone;
    else next.floodZone = said;
  }
  return next;
}
