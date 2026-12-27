import test from "node:test";
import assert from "node:assert/strict";
import { EVENTS, isReservedAddress, stepEmail } from "./emails.ts";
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
