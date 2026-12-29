// keep/logic/saved-cards.js — which ID cards belong on this device. Pure + tested.
import { policyKind } from "./policies.js";

// Every ID card on the client's policies, with what the offline page says beside it. Not a
// cancelled policy's: its dates alone would make the card look good.
export function cardsOf(entities) {
  return entities.flatMap((e) => e.assets.flatMap((a) => a.policies.filter((p) => policyKind(p) !== "ended").flatMap((p) =>
    p.documents.filter((d) => d.kind === "id_cards").map((d) => ({
      id: d.id, path: d.path, name: d.name, type: d.type, line: p.line, carrier: p.carrier || "", asset: a.name, starts: p.effectiveDate || null, ends: p.renewalDate || null,
    })))));
}

// What to fetch, what to relabel and what to delete, so the device holds `wanted`.
export function cardChanges(wanted, kept) {
  const have = new Map(kept.map((c) => [c.id, c]));
  const want = new Set(wanted.map((c) => c.id));
  return {
    fetch: wanted.filter((c) => !have.has(c.id)),
    relabel: wanted.filter((c) => have.has(c.id)).map((c) => ({ ...c, data: have.get(c.id).data })),
    drop: kept.filter((c) => !want.has(c.id)).map((c) => c.id),
  };
}
