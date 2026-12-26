import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAuthLink, passwordProblem, authProblem, isDemoAddress } from "./auth-link.js";

const tokens = "access_token=aaa.bbb.ccc&expires_in=3600&refresh_token=rrr&token_type=bearer";

test("an invite and a reset both lead to choosing a password", () => {
  for (const type of ["invite", "recovery"]) {
    assert.deepEqual(parseAuthLink(`#${tokens}&type=${type}`), { kind: "password", tokens: { access_token: "aaa.bbb.ccc", refresh_token: "rrr" } });
  }
});

test("any other emailed link signs in", () => {
  assert.equal(parseAuthLink(`#${tokens}&type=magiclink`).kind, "signin");
  assert.equal(parseAuthLink(`#${tokens}`).kind, "signin");
});

test("a used or expired link is told apart from a route", () => {
  assert.deepEqual(parseAuthLink("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid"), { kind: "expired" });
});

test("the app's own routes are never taken for a link", () => {
  for (const h of ["", "#", "#/", "#/keep/login", "#/qualify?domain=residential", "#/keep/entity/22?x=1", "#access_token=only"]) {
    assert.equal(parseAuthLink(h), null, h);
  }
});

test("a wrong code says what to do next, and never calls it a link", () => {
  assert.match(authProblem({ code: "mfa_verification_failed" }), /enter the one showing now/);
});

test("a password needs eight characters", () => {
  assert.match(passwordProblem(""), /enter/i);
  assert.match(passwordProblem("1234567"), /at least 8/);
  assert.equal(passwordProblem("12345678"), "");
});

test("refusals say what to do, and an unknown one never shows its raw text", () => {
  assert.match(authProblem({ code: "weak_password" }), /different one/);
  assert.match(authProblem({ code: "over_email_send_rate_limit" }), /few minutes/);
  assert.doesNotMatch(authProblem({ code: "zzz", message: "relation does not exist" }), /relation/);
});

test("only the demo domain is a demo address", () => {
  assert.equal(isDemoAddress(" User@Example.com "), true);
  assert.equal(isDemoAddress("a@example.com.au"), false);
  assert.equal(isDemoAddress(null), false);
});
