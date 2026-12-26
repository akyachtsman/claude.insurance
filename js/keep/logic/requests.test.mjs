// node --test js/keep/logic/requests.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateRequest, statusDisplay, defaultSubject, SUBJECT_MAX, MESSAGE_MAX, stageInfo, isPending, REQUEST_STAGES } from "./requests.js";

test("validateRequest: requires a subject", () => {
  const r = validateRequest({ subject: "", message: "raise my limit" });
  assert.equal(r.ok, false);
  assert.match(r.error, /subject/i);
});

test("validateRequest: requires a message", () => {
  const r = validateRequest({ subject: "Enhance auto", message: "   " });
  assert.equal(r.ok, false);
  assert.match(r.error, /describe/i);
});

test("validateRequest: passes with both", () => {
  assert.deepEqual(validateRequest({ subject: "Enhance auto", message: "raise liability to 500k" }), { ok: true });
});

test("validateRequest: rejects an over-long subject", () => {
  assert.equal(validateRequest({ subject: "x".repeat(SUBJECT_MAX + 1), message: "ok" }).ok, false);
});

test("validateRequest: rejects an over-long message", () => {
  assert.equal(validateRequest({ subject: "ok", message: "x".repeat(MESSAGE_MAX + 1) }).ok, false);
});

test("validateRequest: trims whitespace before checking", () => {
  assert.equal(validateRequest({ subject: "  hi  ", message: "  there  " }).ok, true);
});

test("statusDisplay: maps known statuses", () => {
  assert.equal(statusDisplay("approved").label, "Approved");
  assert.equal(statusDisplay("requested").label, "Submitted");
  assert.equal(statusDisplay("broker_review").label, "Broker review");
  assert.equal(statusDisplay("underwriting").label, "Underwriting");
  assert.equal(statusDisplay("declined").label, "Declined");
});

test("statusDisplay: unknown falls back to requested", () => {
  assert.equal(statusDisplay("weird").label, "Submitted");
});

test("stageInfo: steps advance along the pipeline", () => {
  assert.equal(stageInfo("requested").step, 1);
  assert.equal(stageInfo("broker_review").step, 2);
  assert.equal(stageInfo("underwriting").step, 3);
  assert.equal(stageInfo("approved").step, 4);
  assert.equal(stageInfo("requested").total, REQUEST_STAGES.length);
});

test("stageInfo: approved is terminal, declined is off-track", () => {
  assert.equal(stageInfo("approved").terminal, true);
  assert.equal(stageInfo("declined").declined, true);
  assert.equal(stageInfo("declined").step, 0);
});

test("stageInfo: unknown status defaults to the first stage", () => {
  assert.equal(stageInfo("weird").step, 1);
});

test("isPending: true until approved/declined", () => {
  assert.equal(isPending("requested"), true);
  assert.equal(isPending("underwriting"), true);
  assert.equal(isPending("approved"), false);
  assert.equal(isPending("declined"), false);
});

test("defaultSubject: uses the policy line when present", () => {
  assert.equal(defaultSubject("Personal auto"), "Enhance Personal auto");
  assert.equal(defaultSubject(""), "Policy enhancement request");
});

import { claimRequest, certificateRequest, validateFile, storageName, FILE_MAX, requestStages } from "./requests.js";

test("a claim and a certificate use their own stage names, and a certificate skips underwriting", () => {
  assert.equal(stageInfo("underwriting", "claim").track, "With the insurer");
  assert.equal(statusDisplay("approved", "certificate").label, "Ready");
  assert.equal(statusDisplay("declined", "claim").label, "Closed");
  assert.equal(requestStages("constructor").length, 4, "an unknown kind reads as a change");
  assert.equal(statusDisplay("underwriting").label, "Underwriting");
});

test("claimRequest: needs a day that has happened and a description", () => {
  const base = { policyLine: "Home", today: "2026-12-25", date: "2026-12-24", what: " Pipe burst " };
  assert.deepEqual(claimRequest(base).request, { kind: "claim", subject: "Claim on Home", message: "Happened on December 24, 2026.\n\nPipe burst" });
  assert.equal(claimRequest({ ...base, date: "" }).field, "date");
  assert.equal(claimRequest({ ...base, date: "2026-12-26" }).field, "date");
  assert.equal(claimRequest({ ...base, what: " " }).field, "what");
  assert.equal(claimRequest({ ...base, what: "x".repeat(5000) }).ok, false);
});

test("certificateRequest: needs who it is for, and leaves out what was not given", () => {
  assert.equal(certificateRequest({ holder: " " }).field, "holder");
  assert.equal(certificateRequest({ holder: "First Bank" }).request.message, "For: First Bank");
  assert.equal(certificateRequest({ holder: "First Bank", address: "1 Main St", note: "For the loan" }).request.message, "For: First Bank\nAddress: 1 Main St\n\nFor the loan");
});

test("files: only the types and size the bucket takes, under a safe name", () => {
  assert.equal(validateFile({ type: "application/pdf", size: 10 }).ok, true);
  assert.equal(validateFile({ type: "text/html", size: 10 }).ok, false);
  assert.equal(validateFile({ type: "image/png", size: FILE_MAX + 1 }).ok, false);
  assert.equal(validateFile({ type: "image/png", size: 0 }).ok, false);
  assert.equal(storageName("../../Déclaration page (1).pdf"), "Declaration-page-1-.pdf");
  assert.equal(storageName("日本"), "file");
});
