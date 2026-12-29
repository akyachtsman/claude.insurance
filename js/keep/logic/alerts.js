// keep/logic/alerts.js — National Weather Service warnings: which of them matter for
// property cover, which assets they cover, and what each means for the client. Pure
// (alerts.test.mjs); js/weather.js does the asking.
import { awaitingRenewal, hasEnded } from "./analysis.js";
import { policyKind } from "./policies.js";
import { eventsFor, stormDeductible, whatIf } from "./what-if.js";

// The events watched, by what they threaten. Advisories and statements are left out:
// they are frequent, and nobody has to act on their cover because of one.
const KINDS = {
  hurricane: ["Extreme Wind Warning", "Hurricane Warning", "Hurricane Watch", "Typhoon Warning", "Typhoon Watch", "Tropical Storm Warning", "Tropical Storm Watch", "Storm Surge Warning", "Storm Surge Watch"],
  flood: ["Flood Warning", "Flood Watch", "Flash Flood Warning", "Flash Flood Watch", "Coastal Flood Warning", "Coastal Flood Watch"],
  fire: ["Fire Warning", "Red Flag Warning", "Fire Weather Watch"],
};
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([kind, events]) => events.map((e) => [e, kind])));
export const EVENTS_WATCHED = [...KIND_OF.keys()];
export const KIND_ICON = { hurricane: "alert", flood: "flood", fire: "alert" };

// "2027-01-02T22:00:00-05:00" → "Sat, Jan 2, 10 PM": the clock where the property is,
// which is what the service writes, whatever the reader's own time zone.
export function untilText(ends) {
  const m = /^(\d{4})-(\d\d)-(\d\d).(\d\d):(\d\d)/.exec(ends || "");
  if (!m) return "";
  const [y, mo, d, h, min] = m.slice(1).map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h, min)).toLocaleString("en-US", {
    timeZone: "UTC", weekday: "short", month: "short", day: "numeric", hour: "numeric", ...(min ? { minute: "2-digit" } : {}),
  }).replace(/\u202f/g, " ");
}

// End times carry the local offset, so they are ordered as moments; no end yet comes last.
export const endOrder = (ends) => (ends ? new Date(ends).toISOString() : "9999");

// The service's answer → the alerts in force: { id, event, kind, level, zones, shape, ends, over }.
// One with no end of its own stays until the notice expires; `ends` is then "",
// and `over` is that moment, in milliseconds.
export function readAlerts(json, now = Date.now()) {
  if (!json || !Array.isArray(json.features)) return null;
  return json.features.flatMap(({ geometry, properties: p }) => {
    if (!p || !KIND_OF.has(p.event) || p.status !== "Actual" || p.messageType === "Cancel") return [];
    const over = Date.parse(p.ends || p.expires || "");
    if (Number.isFinite(over) && over <= now) return [];
    return [{
      id: String(p.id || ""), event: p.event, kind: KIND_OF.get(p.event), level: /Watch$/.test(p.event) ? "watch" : "warning",
      zones: (p.affectedZones || []).map((z) => String(z).split("/").slice(-2).join("/")),
      shape: geometry && /^(Multi)?Polygon$/.test(geometry.type) ? (geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates) : null,
      ends: Date.parse(p.ends) ? p.ends : "", over: Number.isFinite(over) ? over : Infinity,
    }];
  });
}

const inRing = (ring, x, y) => ring.reduce((inside, [xi, yi], i) => {
  const [xj, yj] = ring[(i || ring.length) - 1];
  return (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi ? !inside : inside;
}, false);

// A drawn area is the alert's exact reach; its zones are then only the counties it touches.
export function covers(alert, place) {
  if (alert.shape) return alert.shape.some(([outer, ...holes]) => inRing(outer, place.lng, place.lat) && !holes.some((h) => inRing(h, place.lng, place.lat)));
  return alert.zones.some((z) => place.zones.includes(z));
}

// The alerts over one place, one for each event, warnings first.
const RANK = (a) => EVENTS_WATCHED.indexOf(a.event) + (a.level === "watch" ? 100 : 0);
const warningFor = (watch) => (watch === "Fire Weather Watch" ? "Red Flag Warning" : watch.replace(/Watch$/, "Warning"));
export function alertsAt(alerts, place) {
  const found = new Map();
  for (const a of alerts.filter((x) => covers(x, place))) {
    const had = found.get(a.event);
    if (!had || endOrder(a.ends) > endOrder(had.ends)) found.set(a.event, a);
  }
  // A watch adds nothing beside the warning for the same thing.
  return [...found.values()].filter((a) => a.level === "warning" || !found.has(warningFor(a.event)))
    .sort((a, b) => RANK(a) - RANK(b));
}

// ── What to do ──────────────────────────────────────────────────────────────
const OFFICIALS = "Follow your local officials first. If they tell you to leave, leave.";
const PHOTOS = "Photograph every room, the roof and the outside now, while nothing is damaged.";
const AFTER = "If there is damage, stop it getting worse, keep every receipt, and report it soon.";
const STEPS = {
  hurricane: [OFFICIALS, PHOTOS, "Close the shutters, bring in anything loose, and take your ID and policy papers with you.", AFTER],
  flood: [OFFICIALS, "Never walk or drive through flood water.", PHOTOS, "Move what matters upstairs or off the floor.", AFTER],
  fire: [OFFICIALS, "Have a bag packed and the car ready, facing out.", PHOTOS, "Clear leaves from the roof, the gutters and five feet around the walls, and avoid anything that makes a spark.", AFTER],
};
// Insurers stop selling and changing cover once a storm is on its way.
export const LOCKED = "Insurers usually stop new cover and changes once a hurricane or tropical storm watch is out.";
// One list for everything over a place, however many kinds: the first step stays first and
// the last stays last.
export function stepsFor(kinds) {
  const all = [...new Set([].concat(kinds).flatMap((k) => STEPS[k]))].filter((s) => s !== AFTER);
  return [...all, AFTER];
}

// ── What it would cost ──────────────────────────────────────────────────────
const usd = (n) => `$${n.toLocaleString("en-US")}`;
const deductibleText = (d) => (/\$/.test(d.text) || !d.amount ? d.text : `${usd(d.amount)} (${d.text})`);
// "Excluded" or "N/A" is not an amount, and may mean more than "nothing to pay".
const unread = (d) => d.amount === 0 && !/\d/.test(d.text);
const NO_FLOOD = "No flood policy on file. Home policies don't pay for flooding, and a new federal flood policy usually takes 30 days to start.";
const line = (label, text, ok = true) => ({ label, text, ok });
// A policy past its date that renews by itself counts as cover, and says it is not confirmed.
const unconfirmed = (policy) => (awaitingRenewal(policy) ? ", renewal not confirmed" : "");

// Why nothing pays: a policy in force that leaves it out says more than an old one.
function notCovered(label, { ended, refused }, what, none) {
  if (refused) return line(label, `The ${refused.line} policy leaves ${what} out.`, false);
  if (!ended) return line(label, none, false);
  const why = hasEnded(ended) ? "is no longer in force" : policyKind(ended) === "pending" ? "has not started yet" : "isn't confirmed as in force";
  return line(label, `The ${ended.line} policy ${why}.`, false);
}

function hurricaneLine(asset, entity) {
  const { policy, name, deductible, ...other } = stormDeductible(asset, entity);
  if (policy) return line(`${name} deductible`, (!deductible ? "Not on file" : unread(deductible) ? `Listed as "${deductible.text}"` : deductibleText(deductible)) + unconfirmed(policy), Boolean(deductible) && !unread(deductible));
  return notCovered("Wind cover", other, "wind", "No policy on file covers wind.");
}

function coverLine(id, label, what, asset, entity, none) {
  const event = eventsFor(asset).find((e) => e.id === id);
  // No loss yet, so a deductible that is a share of the loss keeps its own words.
  const { policy, limitText, deductible, ...other } = whatIf({ asset, entity, event, loss: null });
  if (!policy) return notCovered(label, other, what, none);
  const d = !deductible ? "" : unread(deductible) ? `, deductible listed as "${deductible.text}"` : `, ${deductibleText(deductible)} deductible`;
  return line(label, `${limitText || "Amount not on file"}${d}${unconfirmed(policy)}`);
}

// What the policies on file say about it, in words for the client and the broker alike:
// [{ label, text, ok }]. Homes only: the
// words on a business policy are too varied to state one line for them.
export function costLines(kinds, asset, entity) {
  if (!eventsFor(asset).some((e) => e.id === "storm")) return [];
  const any = (...ks) => ks.some((k) => [].concat(kinds).includes(k));
  return [
    any("hurricane") && hurricaneLine(asset, entity),
    any("hurricane", "flood") && coverLine("flood", "Flood cover", "flooding", asset, entity, NO_FLOOD),
    any("fire") && coverLine("fire", "Fire cover", "fire", asset, entity, "No home policy on file."),
  ].filter(Boolean);
}

// ── The broker's side ───────────────────────────────────────────────────────
// Board rows inside each event, worst event first: [{ event, kind, level, ends, rows }].
export function byEvent(rows, hits) {
  const groups = new Map();
  for (const row of rows) for (const hit of hits.get(row.asset.id) || []) {
    const g = groups.get(hit.event) || { event: hit.event, kind: hit.kind, level: hit.level, rows: [] };
    g.rows.push({ ...row, hit });
    groups.set(hit.event, g);
  }
  return [...groups.values()].sort((a, b) => RANK(a) - RANK(b));
}

// The message ready to send to the clients inside one event. {items} becomes each
// client's own properties. The day keeps a later storm from looking already sent.
export function stormMessage({ event, kind }, now = new Date()) {
  const day = now.toLocaleDateString("en-US", { month: "long", day: "numeric" });
  return {
    subject: `${event}, ${day}: what to do now`,
    body: ["Hello {first_name},", `The National Weather Service has issued ${/^[AEIOU]/.test(event) ? "an" : "a"} ${event} that covers:\n{items}`,
      `What to do:\n${stepsFor(kind).map((s) => `- ${s}`).join("\n")}`,
      ...(kind === "hurricane" ? [LOCKED] : []),
      "Open the property in your account to see the warning as it stands now. Reply here if you need me.",
      "{broker}"].join("\n\n"),
  };
}
