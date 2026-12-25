// keep/logic/briefings.js — choosing which industry updates concern a client.
// Pure. The issues live in content/briefings.json, newest first after sorting;
// an item with no `types` concerns everyone.

// Issues newest first, each split into the items about assets this client holds
// (`mine`, general items included) and the rest (`others`).
export function issuesFor(data, assets) {
  const held = new Set((assets || []).map((a) => a.type));
  const concerns = (item) => !(item.types || []).length || item.types.some((t) => held.has(t));
  return [...((data && data.issues) || [])]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .map((issue) => ({
      ...issue,
      mine: issue.items.filter(concerns),
      others: issue.items.filter((i) => !concerns(i)),
    }));
}

// "2026-12-25" → "December 25, 2026", read as a calendar date, not an instant:
// new Date("2026-12-25") is midnight UTC, the day before in the Americas.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function issueDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m && MONTHS[m[2] - 1] ? `${MONTHS[m[2] - 1]} ${Number(m[3])}, ${m[1]}` : "";
}
