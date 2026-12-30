// keep/logic/co-owner.js — a home, vehicle or other personal asset that a couple owns
// together, and whether its policies name them both. Pure (co-owner.test.mjs).
//
// The client's answer is `assets.attrs.coOwner`: the id of the other owner's entity, or
// NOBODY for "one owner". No key: never asked. An id that no longer names their partner
// (the entity was deleted, or the asset moved) reads as never asked.
import { inForce } from "./analysis.js";

export const NOBODY = "none";
const PARTNERS = ["Spouse", "Domestic Partner"];
const PERSONAL = ["home", "auto", "watercraft", "valuables", "other"];

const isPartner = (e) => e.kind === "person" && PARTNERS.includes(e.subtype || e.label);

// Can what `entity` holds be owned by a couple? The account holder and their partner can;
// a company, a trust or a child cannot.
export const mayShare = (type, entity) => PERSONAL.includes(type) && Boolean(entity) && (entity.kind === "personal" || isPartner(entity));

// Who `entity` could own something with. A broker's records hold many clients: only the
// same client's people count.
export function partnersOf(entity, entities) {
  const other = entity.kind === "personal" ? isPartner : isPartner(entity) ? (e) => e.kind === "personal" : () => false;
  return entities.filter((e) => e !== entity && e.owner === entity.owner && other(e));
}

// Runs as the records load, so every page has one answer. On each asset:
//   coOwner  { id, name } of the other owner, or null
//   askJoint { id, name } of a husband or wife on file, while nobody has said who owns it
export function linkCoOwners(entities) {
  for (const entity of entities) {
    const partners = partnersOf(entity, entities);
    for (const asset of entity.assets || []) {
      const said = (asset.attrs || {}).coOwner;
      const can = mayShare(asset.type, entity) ? partners : [];
      const pick = (e) => (e ? { id: e.id, name: e.name } : null);
      asset.coOwner = pick(can.find((e) => e.id === said));
      const married = can.find((e) => [e, entity].some((x) => (x.subtype || x.label) === "Spouse"));
      asset.askJoint = asset.coOwner || said === NOBODY ? null : pick(married);
    }
  }
  return entities;
}

// `attrs` with the answer in it; "" leaves it unanswered.
export function withCoOwner(attrs, answer) {
  const { coOwner, ...rest } = attrs || {};
  return answer ? { ...rest, coOwner: answer } : rest;
}

// ── Does a policy name them? ────────────────────────────────────────────────
const TITLES = new Set(["mr", "mrs", "ms", "dr", "jr", "sr", "ii", "iii", "iv"]);
const words = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/['’]/g, "").split(/[^\p{L}]+/u).filter((w) => w && !TITLES.has(w));
const NOT_A_NAME = new Set(["me", "myself", "you"]);

// "Jordan & Alex Mercer" names Jordan Mercer and Alex Mercer; `coOwnerCheck` lets "Jordan
// Mercer and spouse" name both too. A lone initial names nobody: the A in "Jordan A. Mercer"
// is a middle name. What the policy says is always shown beside a name we don't find.
export function names(insured, person) {
  const [first, ...rest] = words(person), on = words(insured);
  if (!first || NOT_A_NAME.has(first)) return true; // no name on file to look for
  return on.includes(first) && (!rest.length || rest.some((w) => on.includes(w)));
}
const andSpouse = (insured) => words(insured).some((w) => ["spouse", "wife", "husband", "partner"].includes(w));

// → null for an asset with one owner, else { owners, unnamed: [{ policy, missing }], blank: [policy] }
// over its policies in force. `blank` have no named insured on file.
export function coOwnerCheck(asset, entity) {
  if (!asset.coOwner || !entity) return null;
  const owners = [entity.name, asset.coOwner.name];
  const out = { owners, unnamed: [], blank: [] };
  for (const policy of (asset.policies || []).filter(inForce)) {
    const said = (policy.namedInsured || "").trim();
    if (!said) { out.blank.push(policy); continue; }
    const missing = owners.filter((n) => !names(said, n));
    if (missing.length && !(missing.length < owners.length && andSpouse(said))) out.unnamed.push({ policy, missing });
  }
  return out;
}

const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
export const unnamedText = ({ unnamed }) => unnamed
  .map(({ policy, missing }) => `The ${policy.line} policy names “${policy.namedInsured.trim()}”, so we don't see ${list(missing)} on it.`).join(" ");
export const blankText = ({ blank }) => `The records don't say who the ${list(blank.map((p) => p.line))} ${blank.length > 1 ? "policies name" : "policy names"}.`;
