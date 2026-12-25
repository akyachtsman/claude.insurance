// briefings.test.mjs — which industry updates reach which client, and that every
// published item is complete. Run: node --test js/keep/logic/briefings.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { issueDate, issuesFor } from "./briefings.js";
import { ASSET_META } from "./asset-meta.js";

const published = JSON.parse(readFileSync(new URL("../../../content/briefings.json", import.meta.url)));
const item = (id, types) => ({ id, types });

test("a client sees the items about their assets and the general ones; the rest stay reachable", () => {
  const data = { issues: [{ id: "x", date: "2026-12-25", items: [item("h", ["home"]), item("b", ["watercraft"]), item("all", [])] }] };
  const [issue] = issuesFor(data, [{ type: "watercraft" }]);
  assert.deepEqual(issue.mine.map((i) => i.id), ["b", "all"]);
  assert.deepEqual(issue.others.map((i) => i.id), ["h"]);
});

test("issues come newest first, and missing data gives none", () => {
  const at = (date) => ({ id: date, date, items: [] });
  assert.deepEqual(issuesFor({ issues: [at("2026-11-01"), at("2027-01-04"), at("2026-12-25")] }, []).map((i) => i.id), ["2027-01-04", "2026-12-25", "2026-11-01"]);
  for (const d of [null, undefined, {}]) assert.deepEqual(issuesFor(d, []), []);
});

test("issueDate reads a calendar date whatever the time zone", () => {
  assert.equal(issueDate("2026-12-01"), "December 1, 2026");
  for (const bad of ["", null, "2026-13-01", "soon"]) assert.equal(issueDate(bad), "");
});

test("every published item names real asset types, says what to do and cites a source", () => {
  const ids = [];
  for (const issue of published.issues) {
    assert.ok(issueDate(issue.date), issue.id);
    for (const i of issue.items) {
      ids.push(`${issue.id}/${i.id}`);
      for (const field of ["title", "body", "action"]) assert.ok(i[field] && i[field].trim(), `${i.id}.${field}`);
      for (const t of i.types) assert.ok(Object.hasOwn(ASSET_META, t), `${i.id}: unknown type ${t}`);
      assert.ok(i.sources.length > 0, `${i.id} has no source`);
      for (const s of i.sources) assert.ok(s.name && /^https:\/\//.test(s.url), i.id);
    }
  }
  assert.equal(new Set(ids).size, ids.length, "item ids are unique");
});
