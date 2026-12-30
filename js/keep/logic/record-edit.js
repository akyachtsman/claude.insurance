// keep/logic/record-edit.js — pure: what may be edited or deleted on an entity
// or an asset, and the values an edit saves. No DOM; unit-tested.

import { kindForType } from "./entity-types.js";

export const NAME_MAX = 120;

// "" → no value on file; otherwise a whole or decimal number of dollars, zero or more.
export function parseMoney(text) {
  const t = String(text == null ? "" : text).replace(/[$,\s]/g, "");
  if (t === "") return { ok: true, value: null };
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? { ok: true, value: n } : { ok: false };
}

export function assetPatch({ name, value, entityId }) {
  const n = (name || "").trim();
  if (!n) return { ok: false, field: "name", error: "Give this asset a name." };
  const v = parseMoney(value);
  if (!v.ok) return { ok: false, field: "value", error: "Enter the value as a number, or leave it blank." };
  if (!entityId) return { ok: false, field: "entity", error: "Choose which entity this belongs to." };
  return { ok: true, patch: { name: n, value: v.value, entity_id: entityId } };
}

// The account holder's own entity (`personal`) keeps its kind and has no type to
// choose. Only a business has an industry. A person has no owners, so one that
// is owned (`owned`) can't become a person until its owners are removed.
export function entityPatch(entity, { name, typeLabel, industry }) {
  const n = (name || "").trim();
  if (!n) return { ok: false, field: "name", error: "Give this entity a name." };
  if (entity.kind === "personal") return { ok: true, patch: { name: n } };
  // A type the picker does not list (an older record's), or none, is kept, with its kind.
  const kind = (typeLabel || "") === (entity.subtype || "") ? entity.kind : kindForType(typeLabel);
  if (entity.owned && kind === "person" && entity.kind !== "person") return { ok: false, field: "type", error: "A person can't have owners. Remove them with Edit owners first, then change the type." };
  return { ok: true, patch: { name: n, kind, subtype: typeLabel || null, industry: kind === "business" ? (industry || "").trim() || null : null } };
}

// Deleting an entity or asset deletes the policies under it, and those are the
// broker's records, not the client's. So a record with a policy is not deletable
// here: the answer says why.
export function assetDeletion(asset) {
  const n = (asset.policies || []).length;
  return n ? { ok: false, why: `${asset.name} has ${count(n, "policy", "policies")} on file, and deleting it would delete ${n === 1 ? "that record" : "those records"} too. Ask your broker to remove the ${n === 1 ? "policy" : "policies"} first.` }
    : { ok: true, ...(asset.type === "home" && { also: "Its home inventory, if you made one, goes with it. " }) };
}

// `shared`: how many assets of someone else in the account it is a co-owner of.
export function entityDeletion(entity, shared = 0) {
  if (entity.kind === "personal") return { ok: false, why: "This is your own entity, so your account needs it." };
  const n = entity.assets.reduce((t, a) => t + (a.policies || []).length, 0);
  if (n) return { ok: false, why: `${entity.name} holds assets with ${count(n, "policy", "policies")} on file, and deleting it would delete ${n === 1 ? "that record" : "those records"} too. Ask your broker to remove the ${n === 1 ? "policy" : "policies"} first.` };
  const a = entity.assets.length;
  const alone = shared ? `${count(shared, "asset", "assets")} owned with ${entity.name} will show one owner. ` : "";
  return { ok: true, also: alone + (a ? `Its ${count(a, "asset", "assets")} and its ownership links go with it${entity.assets.some((x) => x.type === "home") ? ", and so does any home inventory" : ""}. ` : "Its ownership links go with it. ") };
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
