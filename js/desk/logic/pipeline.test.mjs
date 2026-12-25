import test from "node:test";
import assert from "node:assert/strict";
import { REQUEST_STAGES } from "../../keep/logic/requests.js";
import { DECIDED, OPEN_STAGES, ageText, kindName, pipelineColumns, stageActions, stageTitle } from "./pipeline.js";

test("every stored stage has a place on the desk", () => {
  for (const s of [...REQUEST_STAGES.map((x) => x.key), "declined"]) {
    assert.ok(OPEN_STAGES.includes(s) !== Boolean(DECIDED[s]), `${s} is either open or decided`);
    assert.ok(stageTitle(s), s);
  }
  assert.equal(stageTitle("constructor"), "");
});

test("open columns run in stage order, longest waiting first; decided is newest first", () => {
  const r = (id, status, createdInDays) => ({ id, status, createdInDays });
  const { open, decided } = pipelineColumns([
    r("a", "requested", -1), r("b", "requested", -9), r("c", "underwriting", 0),
    r("d", "approved", -30), r("e", "declined", -2),
  ]);
  assert.deepEqual(open.map((c) => [c.key, c.items.map((i) => i.id)]), [["requested", ["b", "a"]], ["broker_review", []], ["underwriting", ["c"]]]);
  assert.deepEqual(decided.map((i) => i.id), ["e", "d"]);
});

test("the broker gathers and sends, the underwriter decides, and nobody else acts", () => {
  const to = (role, status) => stageActions(role, status).map((a) => a.to);
  assert.deepEqual(to("broker", "requested"), ["broker_review", "declined"]);
  assert.deepEqual(to("broker", "broker_review"), ["underwriting", "declined"]);
  assert.deepEqual(to("broker", "underwriting"), []);
  assert.deepEqual(to("underwriter", "underwriting"), ["approved", "declined"]);
  assert.deepEqual(to("underwriter", "requested"), []);
  for (const s of ["approved", "declined"]) for (const role of ["broker", "underwriter"]) assert.deepEqual(to(role, s), []);
  assert.deepEqual(to("client", "requested"), []);
});

test("a claim and proof of insurance are the broker's to finish, in their own words", () => {
  const labels = (role, status, kind) => stageActions(role, status, kind).map((a) => `${a.label}:${a.to}`);
  assert.deepEqual(labels("broker", "requested", "claim"), ["Start work:broker_review", "Close:declined"]);
  assert.deepEqual(labels("broker", "broker_review", "claim"), ["Send to insurer:underwriting", "Close:declined"]);
  assert.deepEqual(labels("broker", "underwriting", "claim"), ["Mark settled:approved", "Close:declined"]);
  assert.deepEqual(labels("broker", "broker_review", "certificate"), ["Mark ready:approved", "Close:declined"]);
  for (const s of ["requested", "underwriting"]) for (const role of ["underwriter", "client"]) assert.deepEqual(labels(role, s, "claim"), []);
  assert.deepEqual(labels("broker", "approved", "claim"), []);
  assert.equal(stageTitle("underwriting", "claim"), "With the insurer");
  assert.equal(stageTitle("approved", "certificate"), "Ready");
  assert.equal(stageTitle("approved", "change"), "Approved");
  assert.equal(kindName("claim"), "Claim");
  assert.equal(kindName("change"), "");
});

test("ages read as days waited", () => {
  assert.equal(ageText(0), "Asked today");
  assert.equal(ageText(-1), "Asked 1 day ago");
  assert.equal(ageText(-12), "Asked 12 days ago");
  assert.equal(ageText(null), "Date not on file");
});
