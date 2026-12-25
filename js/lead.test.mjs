// lead.test.mjs — the row must match what `anon` may insert into public.leads.
// The columns are read from the migration, so the two cannot drift apart again.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { leadRow, CONTACT_LIMITS } from "./lead.js";

const sql = readFileSync(new URL("../supabase/migrations/20260624171640_public_leads_and_rule_settings.sql", import.meta.url), "utf8");
const granted = sql.match(/grant insert \(([^)]+)\)\s+on public\.leads to anon/)[1].split(",").map((c) => c.trim());

const input = {
  domain: "residential",
  answers: { home_status: { value: "own" } },
  needs: [{ id: "home", priority: "high", title: "Homeowners", why: "…" }],
  contact: { name: " Test Person ", email: "test@example.com", phone: "" },
};

test("the row's keys are exactly the columns anon may insert", () => {
  assert.deepEqual(Object.keys(leadRow(input)).sort(), [...granted].sort());
});

test("values land in their columns, and a blank contact method is null", () => {
  assert.deepEqual(leadRow(input), {
    domain: "residential",
    profile: { answers: { home_status: { value: "own" } } },
    needs: [{ id: "home", priority: "high" }],
    contact_name: "Test Person",
    contact_email: "test@example.com",
    contact_phone: null,
    source: "web",
  });
});

test("contact values never exceed the table's length checks", () => {
  for (const [field, max] of Object.entries(CONTACT_LIMITS)) {
    assert.match(sql, new RegExp(`char_length\\(contact_${field}\\) (between 1 and|<=) ${max}\\b`));
    const row = leadRow({ ...input, contact: { ...input.contact, [field]: "x".repeat(max + 50) } });
    assert.equal(row[`contact_${field}`].length, max);
  }
});
