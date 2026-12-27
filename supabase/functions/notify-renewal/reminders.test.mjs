import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { AUDIENCE, isOurJob, renewalEmail, sendReminders } from "./reminders.ts";

const root = new URL("../../../", import.meta.url);
const home = { line: "Homeowners", carrier: "Chubb", renewal_date: "2027-01-10", days_left: 14, auto_renew: false };
const JOB = {
  repository_id: "1270931115",
  workflow_ref: "akyachtsman/claude.insurance/.github/workflows/renewal-reminders.yml@refs/heads/main",
};

test("only the daily job on main may start a run", () => {
  assert.equal(isOurJob(JOB), true);
  for (const [why, change] of Object.entries({
    "another repository": { repository_id: "1" },
    "another branch": { workflow_ref: JOB.workflow_ref.replace("main", "x") },
    "another workflow": { workflow_ref: JOB.workflow_ref.replace("renewal-reminders", "qa") },
    "a longer branch name": { workflow_ref: `${JOB.workflow_ref}-2` },
    "no workflow": { workflow_ref: undefined },
  })) assert.equal(isOurJob({ ...JOB, ...change }), false, why);
});

test("the workflow file is the one the function accepts, and asks for its audience", () => {
  const path = JOB.workflow_ref.match(/\.github\/[^@]+/)[0];
  assert.ok(existsSync(new URL(path, root)), `${path} is gone`);
  assert.ok(readFileSync(new URL(path, root), "utf8").includes(`&audience=${AUDIENCE}"`));
});

test("one policy: the subject and the line say which and when", () => {
  const { subject, title, lines } = renewalEmail("Ann", [home]);
  assert.equal(subject, "Your policy renews in 14 days: Homeowners");
  assert.equal(title, "Your policy renews in 14 days");
  assert.equal(lines[0], "Hi Ann, this is a reminder about a policy in The Keep.");
  assert.equal(lines[1], "<b>Homeowners</b> with Chubb: January 10, 2027, in 14 days.");
});

test("several policies share one email", () => {
  const { subject, lines } = renewalEmail("", [home, { ...home, line: "Auto", carrier: null, days_left: 30, auto_renew: true }]);
  assert.equal(subject, "2 of your policies renew soon");
  assert.equal(lines[0], "This is a reminder about policies in The Keep.");
  assert.equal(lines[2], "<b>Auto</b>: January 10, 2027, in 30 days. Your records say it renews automatically.");
});

test("the last day reads as tomorrow, and the day itself as today", () => {
  assert.match(renewalEmail("", [{ ...home, days_left: 1 }]).subject, /renews tomorrow/);
  assert.match(renewalEmail("", [{ ...home, days_left: 0 }]).subject, /renews today/);
});

test("text from a record cannot add HTML", () => {
  const html = renewalEmail("<i>", [{ ...home, line: "<img src=x>", carrier: "<b>" }]).lines.join("");
  assert.ok(!/<img|<i>|with <b>/.test(html), html);
});

// A run against stand-ins. Each client's address is "<client>@x.test".
async function run(over = {}, due = ["a", "b", "c", "d"]) {
  const did = [];
  const total = await sendReminders({
    dueClients: async () => due,
    mailboxReady: async () => true,
    lookUp: async (c) => ({ email: `${c}@x.test`, name: c }),
    canReceive: () => true,
    claim: async (c) => { did.push(`claim ${c}`); return [home]; },
    send: async (to) => { did.push(`send ${to}`); return { sent: true }; },
    outOfTime: () => false,
    log: () => {},
    ...over,
  });
  return { total, did };
}

test("each client is claimed, then sent to", async () => {
  const { total, did } = await run({}, ["a", "b"]);
  assert.deepEqual(did, ["claim a", "send a@x.test", "claim b", "send b@x.test"]);
  assert.deepEqual(total, { sent: 2, skipped: 0, failed: 0, left: 0 });
});

test("a mailbox that refuses the login claims nothing", async () => {
  const { total, did } = await run({ mailboxReady: async () => false });
  assert.deepEqual(did, []);
  assert.equal(total.left, 4);
});

test("an address that cannot receive, or cannot be found, is not claimed, and the rest go out", async () => {
  const { total, did } = await run({
    canReceive: (email) => email !== "a@x.test",
    lookUp: async (c) => { if (c === "b") throw new Error("down"); return { email: `${c}@x.test`, name: "" }; },
  });
  assert.deepEqual(did, ["claim c", "send c@x.test", "claim d", "send d@x.test"]);
  assert.deepEqual(total, { sent: 2, skipped: 1, failed: 1, left: 0 });
});

test("nothing is sent when the claim is already taken, or fails", async () => {
  const taken = await run({ claim: async () => [] }, ["a"]);
  assert.deepEqual([taken.did, taken.total.skipped], [[], 1]);
  const failed = await run({ claim: async () => { throw new Error("42501"); } }, ["a"]);
  assert.deepEqual([failed.did, failed.total.failed], [[], 1]);
});

test("two refusals in a row stop the run before it claims more", async () => {
  const { total, did } = await run({ send: async () => ({ sent: false, reason: "provider_550" }) });
  assert.deepEqual(did, ["claim a", "claim b"]);
  assert.deepEqual(total, { sent: 0, skipped: 0, failed: 2, left: 2 });
});

test("a run out of time leaves the rest for tomorrow", async () => {
  let n = 0;
  const { total, did } = await run({ outOfTime: () => n++ === 1 });
  assert.deepEqual(did, ["claim a", "send a@x.test"]);
  assert.equal(total.left, 3);
});
