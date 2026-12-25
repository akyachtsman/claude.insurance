import test from "node:test";
import assert from "node:assert/strict";
import { REQUEST_STAGES } from "../../keep/logic/requests.js";
import { DECIDED, OPEN_STAGES, ageText, pipelineColumns, stageActions, stageTitle } from "./pipeline.js";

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

test("ages read as days waited", () => {
  assert.equal(ageText(0), "Asked today");
  assert.equal(ageText(-1), "Asked 1 day ago");
  assert.equal(ageText(-12), "Asked 12 days ago");
  assert.equal(ageText(null), "Date not on file");
});
