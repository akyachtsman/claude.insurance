// keep/logic/on-file.js — pure: does a record already say what was sent? After a save whose
// answer got lost, that is how the same press again is known to be done (design.md section 4,
// "No answer comes").

// The same words whatever order the keys of an object come back in.
const flat = (v) => JSON.stringify(v ?? "", (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
// Nothing is null in one column and "" in another, and an amount comes back as text.
export const sameValue = (now, sent) => (typeof sent === "number" ? now != null && now !== "" && Number(now) === sent : flat(now) === flat(sent));
export const holds = (row, sent) => Boolean(row) && Object.entries(sent).every(([k, v]) => sameValue(row[k], v));

// A correction sent again after one whose answer got lost. `sent` are the ones sent before and
// `changes` the one sent now, each { column: { was, now } }; `row` is what is on file.
// → the changes still to make, over what is on file now, or null when somebody else's stands there
export function leftToChange(row, changes, sent) {
  const left = {};
  for (const column of new Set([...sent, changes].flatMap(Object.keys))) {
    const first = [...sent, changes].find((c) => c[column])[column];
    // Put back since to what it was: that is a change too, if the earlier one went through.
    const want = changes[column] ? changes[column].now : first.was;
    if (sameValue(row[column], want)) continue;
    if (![first.was, ...sent.filter((c) => c[column]).map((c) => c[column].now)].some((v) => sameValue(row[column], v))) return null;
    left[column] = { ...changes[column], was: row[column] ?? null, now: want };
  }
  return left;
}
