import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_FILTERS, clientSummaries, coverageBoard, filterBoard } from "./coverage.js";

const AUTO = ["auto-liability", "auto-physical"];
const policy = (over = {}) => ({ id: "p", line: "Auto", carrier: "Acme", status: "active", renewalInDays: 200, ...over });
const car = (id, over = {}) => ({ id, type: "auto", name: id, meta: "", value: 1000, held: AUTO, attrs: {}, policies: [policy()], ...over });
const board = (assets, requests = []) => coverageBoard({
  entities: [{ id: "e", name: "Household", owner: "c1", assets }], clients: [{ id: "c1", name: "Pat Client" }], requests,
});
const order = (rows) => rows.map((r) => r.asset.id);

test("most urgent first: not insured, missing cover, ended, renewing soon, the rest", () => {
  const rows = board([
    car("fine"), car("soon", { policies: [policy({ renewalInDays: 20 })] }), car("ended", { policies: [policy(), policy({ status: "cancelled" })] }),
    car("gap", { held: ["auto-liability"] }), car("bare", { held: [], policies: [] }),
  ]);
  assert.deepEqual(order(rows), ["bare", "gap", "ended", "soon", "fine"]);
  assert.equal(rows[0].status.label, "Not insured");
  assert.deepEqual(rows[1].missing, ["Collision & comprehensive"]);
});

test("a row carries its client and owner, and an unknown client is left blank", () => {
  const [r] = board([car("a")]);
  assert.equal(r.client.name, "Pat Client");
  assert.equal(r.entity.name, "Household");
  const [x] = coverageBoard({ entities: [{ id: "e", owner: "zz", assets: [car("a")] }], clients: [] });
  assert.equal(x.client, null);
});

test("the next renewal is the soonest one still in force; an ended policy is counted, never shown as a renewal", () => {
  const [r] = board([car("a", { policies: [
    policy({ renewalInDays: 90, carrier: "B" }), policy({ renewalInDays: 40 }), policy({ renewalInDays: -5, carrier: "Old" }), policy({ status: "cancelled", renewalInDays: 3, carrier: "Gone" }),
  ] })]);
  assert.equal(r.renewsInDays, 40);
  assert.equal(r.ended, 2);
  assert.deepEqual(r.insurers, ["B", "Acme"]);
});

test("the stage is the furthest open request, and a decided one is not work", () => {
  const req = (id, status, assetId = "a", owner = "c1") => ({ id, status, assetId, owner });
  const [r] = board([car("a")], [req("1", "requested"), req("2", "broker_review"), req("3", "approved"), req("4", "underwriting", "other"),
    req("5", "underwriting", "a", "another client")]);
  assert.equal(r.work.id, "2");
  assert.equal(r.stage, "Gathering details");
  const [none] = board([car("a")], [req("3", "declined")]);
  assert.equal(none.work, null);
  assert.equal(none.stage, "");
});

test("each count's filter returns exactly the rows it counted", () => {
  const rows = board([car("fine"), car("soon", { policies: [policy({ renewalInDays: 60 })] }), car("later", { policies: [policy({ renewalInDays: 61 })] }), car("gap", { held: [] })],
    [{ id: "1", status: "requested", assetId: "fine", owner: "c1" }]);
  for (const f of BOARD_FILTERS) assert.equal(filterBoard(rows, { filter: f.key }).length, rows.filter(f.test).length, f.key);
  assert.deepEqual(order(filterBoard(rows, { filter: "renewals" })), ["soon"]);
  assert.deepEqual(order(filterBoard(rows, { filter: "working" })), ["fine"]);
  assert.equal(filterBoard(rows, { query: "pat client" }).length, 4);
  assert.equal(filterBoard(rows, { query: "ACME", clientId: "nobody" }).length, 0);
});

test("clients are summed from their own rows, most missing first", () => {
  const rows = coverageBoard({
    entities: [{ id: "e", owner: "c1", assets: [car("a")] }, { id: "f", owner: "c2", assets: [car("b", { held: [] }), car("c", { policies: [policy({ renewalInDays: 9 })] })] }],
    clients: [{ id: "c1", name: "Ann" }, { id: "c2", name: "Bo" }, { id: "c3", name: "Cy" }],
  });
  const sums = clientSummaries([{ id: "c1", name: "Ann" }, { id: "c2", name: "Bo" }, { id: "c3", name: "Cy" }], rows);
  assert.deepEqual(sums.map((s) => [s.client.name, s.assets, s.missing, s.renewsInDays]), [["Bo", 2, 1, 9], ["Ann", 1, 0, 200], ["Cy", 0, 0, null]]);
});

test("cover whose only policy has ended is missing cover, on the row and in the client's sum", () => {
  const rows = board([car("a", { policies: [policy({ status: "cancelled", renewalInDays: 100 })] })]);
  assert.equal(rows[0].status.label, "Not insured");
  assert.equal(rows[0].urgency, 0);
  assert.equal(clientSummaries([{ id: "c1", name: "Pat" }], rows)[0].missing, 1);
});

test("an active policy with no renewal date still names its insurer", () => {
  const [r] = board([car("a", { policies: [policy({ renewalInDays: null, carrier: "Larkfield" })] })]);
  assert.deepEqual(r.insurers, ["Larkfield"]);
  assert.equal(r.renewsInDays, null);
  assert.equal(filterBoard([r], { query: "larkfield" }).length, 1);
});

test("among equally urgent assets the soonest renewal leads, no date goes last, then by name", () => {
  const at = (id, renewalInDays) => car(id, { policies: [policy({ renewalInDays })] });
  assert.deepEqual(order(board([at("none", null), at("late", 300), at("b", 100), at("a", 100)])), ["a", "b", "late", "none"]);
  assert.deepEqual(order(board([at("30 days", 30), at("9 days", 9)])), ["9 days", "30 days"]);
});

test("an asset in order is in no count", () => {
  const rows = board([car("fine"), car("gap", { held: ["auto-liability"] }), car("ended", { policies: [policy(), policy({ status: "cancelled" })] })]);
  assert.deepEqual(BOARD_FILTERS.map((f) => order(filterBoard(rows, { filter: f.key }))), [["gap"], [], ["ended"], []]);
});

test("the search ignores spaces around it and finds nothing for a word on no row", () => {
  const rows = board([car("Wagon"), car("Van")]);
  assert.deepEqual(order(filterBoard(rows, { query: "  wagon " })), ["Wagon"]);
  assert.deepEqual(filterBoard(rows, { query: "tractor" }), []);
});

test("a client's sum counts only what is in underwriting, and skips assets with no renewal date", () => {
  const rows = board([car("a", { policies: [policy({ renewalInDays: null })] }), car("b"), car("c")], [{ id: "1", status: "requested", assetId: "b", owner: "c1" }]);
  const [sum] = clientSummaries([{ id: "c1", name: "Pat" }], rows);
  assert.deepEqual([sum.assets, sum.working, sum.renewsInDays], [3, 1, 200]);
});

test("a claim or a proof of insurance is not underwriting, and never hides a change that is", () => {
  const req = (id, status, kind, assetId = "a") => ({ id, status, kind, assetId, owner: "c1" });
  const rows = board([car("a"), car("b"), car("c")], [req("1", "underwriting", "claim"), req("2", "requested", "change"), req("3", "underwriting", "claim", "b"), req("4", "broker_review", "certificate", "c")]);
  const stage = Object.fromEntries(rows.map((r) => [r.asset.id, r.stage]));
  assert.deepEqual(stage, { a: "New", b: "", c: "" });
  assert.deepEqual(order(filterBoard(rows, { filter: "working" })), ["a"]);
});

test("the asset stands where its underwriters do, once one was approached", () => {
  const placement = (stages, more = {}) => ({ id: "p", assetId: "a", closedAt: null, lines: stages.map((stage, i) => ({ id: `${i}`, stage, stageAt: 1, sentOn: stage === "ready" ? "" : "2026-12-01" })), ...more });
  const row = (placements, requests = []) => coverageBoard({ entities: [{ id: "e", owner: "c1", assets: [car("a")] }], clients: [], requests, placements })[0];
  const asked = [{ id: "1", status: "underwriting", assetId: "a", owner: "c1" }];
  assert.equal(row([placement(["sent", "quoted"])], asked).stage, "Quoted");
  assert.equal(row([placement([])], asked).stage, "With underwriters");
  assert.equal(row([placement(["ready"])], asked).stage, "With underwriters", "added, but not sent");
  assert.equal(row([placement(["ready"])]).stage, "To send");
  assert.equal(row([placement(["declined"])], asked).stage, "Declined by all");
  assert.equal(row([placement(["declined", "ready"])], asked).stage, "To send", "the next one to try");
  assert.equal(row([placement([])]).stage, "Nobody approached");
  assert.equal(row([placement(["issued"], { closedAt: 1 })]).stage, "");
  assert.equal(filterBoard([row([placement(["sent"])])], { filter: "working" }).length, 1);
  for (const over of ["issued", "not_taken"]) assert.equal(filterBoard([row([placement([over])])], { filter: "working" }).length, 0, over);
  assert.equal(filterBoard([row([placement(["not_taken"]), placement([], { id: "q" })])], { filter: "working" }).length, 1, "one over hides none just started");
  assert.equal(filterBoard([row([placement(["issued"]), placement(["sent"], { id: "q" })])], { filter: "working" })[0].stage, "Sent");
  assert.equal(row([placement(["issued"])], asked).stage, "With underwriters");
  assert.equal(row([placement(["not_taken", "declined"])], asked).stage, "With underwriters", "we ended it, so it hides no new request");
  assert.equal(row([placement(["not_taken"])]).stage, "Not taken");
  assert.deepEqual([["issued"], ["declined"], ["ready"]].map((s) => row([placement(s)]).stagePill), ["pill-success", "pill-danger", ""], "a colour means one thing");
  assert.equal(row([], asked).stagePill, "pill-warning");
  for (const other of [[], ["ready"], ["not_taken"], ["issued"]]) assert.equal(row([placement(other, { id: "q" }), placement(["declined"])], asked).stage, "Declined by all", `beside ${other}`);
  assert.equal(row([placement(["ready"], { id: "q" }), placement(["not_taken"])], asked).stage, "With underwriters");
});
