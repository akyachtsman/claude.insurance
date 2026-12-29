import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { leadActions, leadAnswers, leadCovers, leadFor, filterLeads, mailLink, phoneLink, LEAD_STATUS } from "./leads.js";
import { computeNeeds } from "../../rules.js";
import { leadRow } from "../../lead.js";
import { SETTINGS } from "../../test-settings.mjs";

const read = (f) => JSON.parse(readFileSync(new URL(`../../../content/${f}.json`, import.meta.url), "utf8"));
const coverage = read("coverage"), questionnaire = read("questionnaire");
const answers = { home_status: { value: "own" }, home_value: { value: "over_750k", amount: 1000000 }, flood_risk: { value: "yes" }, industry: { value: "technology", professional: true } };

test("a lead reads back as what the visitor was asked, answered and shown", () => {
  const needs = computeNeeds({ domain: "both", answers }, SETTINGS);
  const lead = leadRow({ domain: "both", answers, needs, contact: { name: "Pat", email: "p@example.com" } });
  assert.equal(leadFor(lead), "Household and business");
  assert.deepEqual(leadCovers(lead, coverage).map((c) => c.id), needs.map((n) => n.id));
  assert.deepEqual(leadAnswers(lead, questionnaire).map(([, a]) => a), ["I own it", "Over $750K", "Yes, higher risk", "Technology & software"]);
});

test("what a stranger made up is left out, and breaks nothing", () => {
  const lead = { domain: "residential", profile: { answers: { home_status: { value: "<b>x" }, constructor: 1, vehicle_count: null } }, needs: [null, { id: "call-me" }, { id: 3 }, { id: "home", priority: "high" }] };
  assert.deepEqual(leadAnswers(lead, questionnaire), []);
  assert.deepEqual(leadCovers(lead, coverage).map((c) => c.id), ["home"]);
  for (const odd of [{}, { profile: [], needs: {} }, { profile: null, needs: "x" }]) {
    assert.deepEqual([leadAnswers(odd, questionnaire), leadCovers(odd, coverage), leadFor(odd)], [[], [], "Household"]);
  }
});

test("only a plain address or number becomes a link", () => {
  assert.equal(mailLink("a.b@example.com"), "mailto:a.b@example.com");
  for (const bad of ["", null, "a@b.co?bcc=x@y.co", "a@b.co,c@d.co", "javascript:alert(1)"]) assert.equal(mailLink(bad), null);
  assert.equal(phoneLink("(305) 555-0100"), "tel:3055550100");
  for (const bad of ["", "call me", "555", "3055550100;ext=1"]) assert.equal(phoneLink(bad), null);
});

test("the statuses and steps are the database's", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261229015306_leads_inbox.sql", import.meta.url), "utf8");
  const kept = sql.match(/check \(status in \(([^)]+)\)\)/)[1].match(/\w+/g);
  assert.deepEqual(Object.keys(LEAD_STATUS), kept);
  assert.deepEqual(leadActions("client"), []);
  // An invitation alone makes a client.
  assert.ok(kept.every((s) => leadActions(s).every((a) => a.to !== "client" && a.to !== s)));
});

test("search looks at the name and both ways to reach the person", () => {
  const leads = [{ name: "Ana", email: "ana@x.test", phone: null, status: "new" }, { name: "Bo", email: null, phone: "305 555", status: "closed" }];
  const names = (query, status = "") => filterLeads(leads, { query, status }).map((l) => l.name);
  assert.deepEqual([names(""), names("X.TEST"), names("305"), names("", "closed"), names("ana", "closed")], [["Ana", "Bo"], ["Ana"], ["Bo"], ["Bo"], []]);
});
