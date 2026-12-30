// keep/logic/inventory.js — pure: the home inventory. What a form saves, what the list
// adds up to against the policy's contents limit, and which things need a word with the
// broker. Unit-tested.
import { coverageDetails } from "./coverage-details.js";
import { isCarriedOver } from "./policies.js";
import { wholeUsd } from "./format.js";
import { parseMoney } from "./record-edit.js";
import { csvFile } from "./schedule.js";
import { limitAmounts } from "./standards.js";

export const ROOMS = ["Living room", "Dining room", "Kitchen", "Main bedroom", "Bedroom", "Bathroom", "Office", "Hall and closets", "Laundry", "Garage", "Attic or basement", "Patio and yard", "Storage unit"];
export const LIMITS = { room: 60, name: 120, notes: 500, quantity: 1000, value: 100_000_000, files: 10 };

// `capped`: a home policy limits what it pays for these, inside the contents limit. The
// kinds are the ones both states' regulators name (CAPPED_SOURCE is one of them).
export const KINDS = [
  { key: "furniture", label: "Furniture" },
  { key: "electronics", label: "Electronics" },
  { key: "appliances", label: "Appliances" },
  { key: "clothing", label: "Clothing" },
  { key: "kitchen", label: "Kitchenware" },
  { key: "tools", label: "Tools and sports gear" },
  { key: "jewelry", label: "Jewelry, watches and furs", capped: true },
  { key: "art", label: "Art", capped: true },
  { key: "collectibles", label: "Antiques and collectibles", capped: true },
  { key: "firearms", label: "Firearms", capped: true },
  { key: "silverware", label: "Silverware", capped: true },
  { key: "cash", label: "Cash and coins", capped: true },
  { key: "other", label: "Something else" },
];
export const CAPPED_SOURCE = { name: "California Department of Insurance", url: "https://www.insurance.ca.gov/01-consumers/105-type/95-guides/03-res/res-ins-guide.cfm" };
// With no limit on file, below this a kind is not worth a line. Ours, not a policy's.
const WORTH_ASKING = 1000;
export const kindLabel = (key) => (KINDS.find((k) => k.key === key) || KINDS[KINDS.length - 1]).label;

const plural = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const things = (n) => plural(n, "thing", "things");

// The room as the list already has it, so "garage" is not a second Garage.
export const sameRoom = (typed, known) => known.find((r) => r.toLowerCase() === typed.trim().toLowerCase()) || typed;

// What the form typed → the row to save, or which field is wrong and why.
export function itemRow({ name, room, kind, quantity, value, year, notes, apart }, thisYear = new Date().getFullYear()) {
  const wrong = (field, error) => ({ ok: false, field, error });
  const n = String(name || "").trim(), r = String(room || "").trim();
  if (!n) return wrong("name", "Say what it is.");
  if (!r) return wrong("room", "Name the room it is in.");
  const q = Number(String(quantity || "1").replaceAll(",", "").trim());
  if (!Number.isInteger(q) || q < 1 || q > LIMITS.quantity) return wrong("quantity", `Enter how many as a whole number, 1 to ${LIMITS.quantity.toLocaleString("en-US")}.`);
  const v = parseMoney(value);
  if (!v.ok || v.value > LIMITS.value) return wrong("value", "Enter the cost as a number, or leave it blank.");
  const y = String(year || "").trim();
  if (y && (!/^\d{4}$/.test(y) || Number(y) < 1700 || Number(y) > thisYear)) return wrong("year", `Enter the year with four digits, up to ${thisYear}, or leave it blank.`);
  return { ok: true, row: {
    name: n, room: r, kind, quantity: q, value_each: v.value == null ? null : Math.round(v.value * 100) / 100,
    bought_year: y ? Number(y) : null, notes: String(notes || "").trim(), insured_apart: Boolean(apart),
  } };
}

export const itemTotal = (item) => (item.valueEach == null ? null : item.valueEach * item.quantity);
const sum = (items) => items.reduce((t, i) => t + (itemTotal(i) || 0), 0);

// `contents` is what a contents limit has to cover: not what is insured on its own.
export function inventoryTotals(items) {
  const apart = items.filter((i) => i.apart);
  return {
    count: items.reduce((n, i) => n + i.quantity, 0),
    contents: sum(items.filter((i) => !i.apart)),
    apart: sum(apart), apartCount: apart.reduce((n, i) => n + i.quantity, 0),
    unvalued: items.reduce((n, i) => n + (i.valueEach == null ? i.quantity : 0), 0),
  };
}

// The list by room: the usual rooms in their usual order, then the client's own by name.
export function byRoom(items) {
  const rooms = new Map();
  for (const item of items) rooms.set(item.room, [...(rooms.get(item.room) || []), item]);
  const place = (room) => (ROOMS.includes(room) ? ROOMS.indexOf(room) : ROOMS.length);
  return [...rooms].map(([room, list]) => ({ room, items: list, total: sum(list), count: list.reduce((n, i) => n + i.quantity, 0) }))
    .sort((a, b) => place(a.room) - place(b.room) || a.room.localeCompare(b.room));
}

export function findItems(items, text) {
  const words = String(text || "").toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => {
    const hay = `${i.name} ${i.room} ${kindLabel(i.kind)} ${i.notes}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// ── What the policy pays for belongings ─────────────────────────────────────
// Read by the same rules as the asset page's coverage list, so the two never disagree.
// `amount` is set only for one plain dollar figure in force; `text` is what to show, and
// `unconfirmed` says whether "all" or "some" of it is still a renewal's last term's. A figure
// with a condition ("$10,000 jewelry", "$1,500 per item") is one kind's limit, or not a total.
const PLAIN = /^\s*\$?\s*[\d,]+(?:\.\d+)?\s*(?:[km]|million)?\s*(?:limit|total)?\s*$/i;
const CONTENTS = "home.personal_property", SPECIAL = "home.special_limits";
export function contentsCover(asset, defs, around = []) {
  const panel = { state: "", asset: "home", top: [{ key: CONTENTS }, { key: SPECIAL }] };
  const rows = coverageDetails(asset, { defs, panel, around }).bands.flatMap((b) => b.rows);
  const read = (key) => {
    const row = rows.find((r) => r.key === key) || { status: "none", value: "", from: [] };
    const amounts = row.status === "carried" && PLAIN.test(row.value) ? limitAmounts(row.value) : [];
    const policy = row.from[0] ? row.from[0].policy : null, old = row.status === "carried" ? row.from.filter((f) => isCarriedOver(f.policy)).length : 0;
    return { status: row.status, text: row.value, amount: amounts.length === 1 ? amounts[0] : null, policy, unconfirmed: !old ? "" : old === row.from.length ? "all" : "some" };
  };
  return { contents: read(CONTENTS), special: read(SPECIAL) };
}

// What to raise with the broker, most important first: belongings worth more than the
// contents limit, then each capped kind above the policy's special limit, or worth
// asking about where that limit is not on file.
export function inventoryNotices(items, cover) {
  // In whole dollars, as they are shown: a few cents over is not "$0 over".
  const contents = Math.round(inventoryTotals(items).contents), { amount } = cover.contents, cap = cover.special.amount;
  const out = [];
  if (amount != null && contents > amount) out.push({ id: "over", total: contents, limit: amount, by: contents - amount });
  for (const { key, capped } of KINDS) {
    if (!capped) continue;
    const total = Math.round(sum(items.filter((i) => i.kind === key && !i.apart)));
    if (cap != null ? total > cap : total >= WORTH_ASKING) out.push({ id: "capped", kind: key, total, limit: cap });
  }
  return out;
}

// The words of a request about one kind of notice; the client reads and sends it.
export const askSubject = ([first], asset) => `${first.id === "over" ? "A higher contents limit" : "Insuring things by name"}: ${asset.name}`;
export function askWords(notices, asset) {
  const [first] = notices;
  if (first.id === "over") return `My belongings at ${asset.name} would cost about ${wholeUsd(first.total)} to replace, and my contents limit is ${wholeUsd(first.limit)}. What would a higher limit cost?`;
  return `At ${asset.name} I have ${notices.map((n) => `${kindLabel(n.kind).toLowerCase()} worth about ${wholeUsd(n.total)}`).join("; ")}. How much does my policy pay for these, and what would it cost to insure them by name?`;
}

// Marks each file that `links` shows was never stored: a page closed while one was going up
// leaves its row, and that must not read as a photo kept. No links means nothing is known.
export const withStored = (items, links) => (!links ? items : items.map((i) => ({ ...i, files: i.files.map((f) => ({ ...f, missing: !links.has(f.path) })) })));
export const filesKept = (item, kind) => item.files.filter((f) => !f.missing && (!kind || f.kind === kind));

export function inventoryCsv(groups) {
  const head = ["Room", "Item", "Kind", "How many", "Cost to replace one ($)", "Total ($)", "Year bought", "Make, model, serial number", "Insured on its own", "Photos", "Receipts"];
  const files = (item, kind) => filesKept(item, kind).length;
  return csvFile([head, ...groups.flatMap((g) => g.items.map((i) => [
    g.room, i.name, kindLabel(i.kind), i.quantity, i.valueEach, itemTotal(i), i.year, i.notes, i.apart ? "Yes" : "No", files(i, "photo"), files(i, "receipt"),
  ]))]);
}

// ── Files ───────────────────────────────────────────────────────────────────
export const PHOTO_SIDE = 1600;
export const PDF_MAX = 5 * 1024 * 1024;
// The size a photo is sent at: its long side at most `side`, never made larger.
export function fitWithin(width, height, side = PHOTO_SIDE) {
  const by = Math.min(1, side / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) };
}
