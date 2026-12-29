import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { brokerAddresses, dayBefore, EVENTS, isReservedAddress, overLimit, REQUEST_EMAILS, sendEach, stepEmail } from "./emails.ts";
import { REQUEST_KINDS } from "../../../js/keep/logic/requests.js";

test("every step of every kind of request has an email", () => {
  for (const [kind, { stages }] of Object.entries(REQUEST_KINDS)) {
    for (const status of [...stages.map((s) => s.key), "declined"]) {
      assert.ok(EVENTS.includes(status), `${status} is not an event`);
      // These two have their own emails, which the broker gets as well.
      const own = status === "requested" || (kind === "change" && status === "approved");
      const email = stepEmail(kind, status);
      if (own) assert.equal(email, null, `${kind} ${status} would be sent twice`);
      else assert.ok(email.title && email.line, `${kind} ${status} has no email`);
    }
  }
});

test("a step a kind does not have, and an unknown kind, have no email", () => {
  assert.equal(stepEmail("certificate", "underwriting"), null);
  assert.equal(stepEmail("other", "declined"), null);
  assert.equal(stepEmail("constructor", "name"), null);
  assert.equal(stepEmail("change", "toString"), null);
});

test("a message email is the same for every kind", () => {
  for (const kind of Object.keys(REQUEST_KINDS)) assert.match(stepEmail(kind, "message").title, /new message/);
});

test("only addresses reserved for examples are skipped", () => {
  for (const a of ["user@example.com", "a@mail.example.org", " B@EXAMPLE.NET "]) assert.equal(isReservedAddress(a), true, a);
  for (const a of ["a@myexample.com", "a@example.com.au", "example.com@gmail.com", "a@example.co", ""]) assert.equal(isReservedAddress(a), false, a);
});

test("only so many of one client's requests send an email", () => {
  const at = "2027-01-05T12:00:00.123456+00:00", ago = (min) => new Date(Date.parse(at) - min * 60_000).toISOString();
  const filed = (n, min) => Array.from({ length: n }, () => ago(min));
  for (const [who, demo] of [["client", false], ["demo", true]]) {
    const { hour, day } = REQUEST_EMAILS[who];
    assert.equal(overLimit(filed(hour, 0), at, demo), false, `${who}: the last one in the hour`);
    assert.equal(overLimit(filed(hour + 1, 0), at, demo), true, `${who}: one more, all filed at once`);
    assert.equal(overLimit([at, ...filed(day - 1, 61)], at, demo), false, `${who}: the last one in the day`);
    assert.equal(overLimit([at, ...filed(day, 61)], at, demo), true, `${who}: one more in the day`);
  }
  assert.equal(dayBefore(at), "2027-01-04T12:00:00.123Z");
  // The function asks before it claims, so a held request is not marked as announced.
  const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(source, /if \(overLimit\([\s\S]*?reason: "too_many"[\s\S]*?claimNotification\(requestId, "requested"\)/);
});

test("the broker's copy goes to that brokerage's brokers, and the shared mailbox is the demo's alone", () => {
  assert.deepEqual(brokerAddresses({ demo: false, emails: ["a@one.test", "b@one.test"] }, "shared@x.test"), ["a@one.test", "b@one.test"]);
  assert.deepEqual(brokerAddresses({ demo: true, emails: [] }, "shared@x.test"), ["shared@x.test"]);
  // Nobody to tell is nobody, never the shared mailbox.
  for (const found of [{ demo: false, emails: [] }, { emails: [" "] }, {}, null]) assert.deepEqual(brokerAddresses(found, "shared@x.test"), []);
  assert.deepEqual(brokerAddresses({ demo: true }, ""), []);
});

test("each broker gets their own email, and one that failed is reported", async () => {
  const sent = [];
  const send = async (to) => { sent.push(to); return to === "bad@x.test" ? { sent: false, reason: "provider_550" } : { sent: true }; };
  assert.deepEqual(await sendEach(["a@x.test", "b@x.test"], send), { sent: true });
  assert.deepEqual(await sendEach(["bad@x.test", "c@x.test"], send), { sent: false, reason: "provider_550" });
  assert.deepEqual(sent, ["a@x.test", "b@x.test", "bad@x.test", "c@x.test"]);
  assert.deepEqual(await sendEach([], send), { sent: false, reason: "no_recipient" });
});
