import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { announceLeads, coverNames, leadEmail } from "./email.ts";

const lead = { contact_name: "Ana <b>Ruiz</b>", contact_email: "ana@x.test", contact_phone: null, domain: "residential", needs: [{ id: "home" }, { id: "general-liability" }] };

test("one lead says who, how to reach them and what about, with nothing they typed read as HTML", () => {
  const { subject, lines } = leadEmail([lead]);
  assert.equal(subject, "New lead from the website");
  assert.equal(lines[0], "<b>Ana &lt;b&gt;Ruiz&lt;/b&gt;</b> (household)<br>ana@x.test<br>Cover to talk about: home, general liability");
  assert.equal(leadEmail([lead, lead]).subject, "2 new leads from the website");
});

test("every cover the questionnaire can name is named, and nothing else is", () => {
  const ids = [...readFileSync(new URL("../../../js/rules.js", import.meta.url), "utf8").matchAll(/need\("([a-z-]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length > 15);
  assert.equal(coverNames(ids.map((id) => ({ id }))).length, Math.min(ids.length, 20));
  assert.deepEqual(coverNames([null, 3, { id: "call 305 555" }, { id: "<a>" }, { id: "visit-this-web-site-now" }, { id: "x".repeat(31) }]), []);
  assert.deepEqual([coverNames(null), coverNames("x"), coverNames({ length: 2 })], [[], [], []]);
});

const run = async (over = {}) => {
  const did = [];
  const step = (name, value) => async () => { did.push(name); return value; };
  const deps = { waiting: step("waiting", true), recipients: step("recipients", ["b@x.test"]), mailboxReady: step("mailbox", true), claim: step("claim", [lead]), send: step("send", { sent: true }), ...over };
  return { result: await announceLeads(deps), did };
};

test("nothing is claimed before the mailbox has answered, and it is not opened for nothing", async () => {
  assert.deepEqual(await run(), { result: { leads: 1 }, did: ["waiting", "recipients", "mailbox", "claim", "send"] });
  assert.deepEqual((await run({ waiting: async () => false })).did, []);
  assert.deepEqual((await run({ mailboxReady: async () => false })), { result: { leads: 0, reason: "mailbox" }, did: ["waiting", "recipients"] });
  // Another call took them first.
  assert.deepEqual((await run({ claim: async () => [] })).did, ["waiting", "recipients", "mailbox"]);
  // Nobody to tell: the lead waits, unclaimed.
  assert.deepEqual(await run({ recipients: async () => [] }), { result: { leads: 0, reason: "no_recipient" }, did: ["waiting"] });
  assert.deepEqual((await run({ send: async () => ({ sent: false, reason: "provider_550" }) })).result, { leads: 0, reason: "provider_550" });
});
