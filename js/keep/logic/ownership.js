// keep/logic/ownership.js — pure helpers for entity ownership stakes.
// An ownership row is { ownerId, role, pct } where pct is a string/number
// percentage (or blank for "no stake", e.g. a trustee). No DOM; unit-tested.

export const OWNERSHIP_ROLES = ["Owner", "Managing member", "Member", "Trustee", "Beneficiary"];

// Parse a percentage input. "" / null → null (no stake); a number → that number;
// anything non-numeric → NaN (invalid).
export function parsePct(v) {
  if (v == null) return null;
  const s = String(v).trim().replace(/%$/, "");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

// Sum of the valid numeric stakes (blanks/invalid count as 0), without what the
// arithmetic leaves over: 1.37 + 67.01 + 31.62 is a hair above 100.
export function totalStake(rows) {
  const sum = rows.reduce((t, r) => {
    const n = parsePct(r.pct);
    return t + (Number.isFinite(n) ? n : 0);
  }, 0);
  return Math.round(sum * 1e6) / 1e6;
}

// Validate the ownership rows before saving. Ownership is optional (no rows is
// fine); each row needs an owner; stakes are 1–100 and can't total over 100.
export function validateOwnership(rows) {
  if (!rows.length) return { ok: true };
  for (const r of rows) {
    if (!r.ownerId) return { ok: false, error: "Pick an owner for each ownership row." };
    const n = parsePct(r.pct);
    if (Number.isNaN(n)) return { ok: false, error: "Enter a valid percentage (or leave it blank)." };
    if (n != null && (n < 1 || n > 100)) return { ok: false, error: "Each stake must be between 1% and 100%." };
  }
  // Reject the SAME owner twice. Only the 100% total was checked, so two rows
  // naming one owner validated and both inserted (entity_relationships has no
  // unique (from,to) constraint) — the cap-table bar then listed that owner
  // twice and the map drew two edges for one relationship. The add-entity form
  // builds every row's <select> from the same owner list with no exclusion, so
  // clicking "Add owner" twice leaves both rows on the same default owner.
  const seen = new Set();
  for (const r of rows) {
    if (seen.has(r.ownerId)) return { ok: false, error: "That owner is already listed — combine the rows into one stake." };
    seen.add(r.ownerId);
  }
  const total = totalStake(rows);
  if (total > 100) return { ok: false, error: `Total stake is ${total}% — it can't exceed 100%.` };
  return { ok: true };
}

// Format a parsed stake back to a "NN%" string for storage, or null.
export function stakeLabel(pct) {
  const n = parsePct(pct);
  return (n != null && !Number.isNaN(n)) ? `${n}%` : null;
}

// Who would be owned, directly or through others, by `entityId`: none of them
// can also be its owner, or the chain would never end.
export function ownedBelow(relationships, entityId) {
  const below = new Set(), queue = [entityId];
  while (queue.length) {
    const from = queue.pop();
    for (const r of relationships) {
      if (r.from !== from || below.has(r.to)) continue;
      below.add(r.to);
      queue.push(r.to);
    }
  }
  return below;
}

// What to store after editing the owners of one entity. `before` are its stored
// relationships [{ id, from, role, stake }]; `rows` are the form's, each with the
// `id` it came from, if any. A row given a different owner keeps its record.
export function ownershipChanges(before, rows) {
  const kept = new Set(rows.map((r) => r.id).filter(Boolean));
  const out = { add: [], update: [], remove: before.filter((b) => !kept.has(b.id)).map((b) => b.id) };
  for (const r of rows) {
    const next = { from: r.ownerId, role: r.role || "Owner", stake: stakeLabel(r.pct) };
    const was = r.id && before.find((b) => b.id === r.id);
    if (!was) out.add.push({ ...(r.newId ? { id: r.newId } : {}), ...next });
    else if (was.from !== next.from || was.role !== next.role || (was.stake || null) !== next.stake) out.update.push({ id: r.id, ...next, was: { from_entity: was.from, role: was.role, stake: was.stake || null } });
  }
  return out;
}
