// keep/logic/requests.js — pure helpers for policy enhancement requests.
// No DOM: validation + display mapping, unit-tested (requests.test.mjs).
import { longDay } from "./format.js";

// The longest the enhancement_requests table takes of each.
export const SUBJECT_MAX = 200;
export const MESSAGE_MAX = 4000;
export const CONTEXT_MAX = 300;

// Validate a request before it's sent. Returns { ok } or { ok:false, error }.
export function validateRequest({ subject, message } = {}) {
  const s = (subject || "").trim();
  const m = (message || "").trim();
  if (!s) return { ok: false, error: "Add a short subject for your request." };
  if (s.length > SUBJECT_MAX) return { ok: false, error: `Keep the subject under ${SUBJECT_MAX} characters.` };
  if (!m) return { ok: false, error: "Describe the change you'd like." };
  if (m.length > MESSAGE_MAX) return { ok: false, error: `Keep the details under ${MESSAGE_MAX} characters.` };
  return { ok: true };
}

// The request lifecycle as an ordered pipeline the client can track. `wait`
// is the plain-language "what's happening now" line shown to the client.
export const REQUEST_STAGES = [
  { key: "requested",     track: "Submitted",     wait: "Sent. Your broker will review it next." },
  { key: "broker_review", track: "Broker review", wait: "Your broker is reviewing it." },
  { key: "underwriting",  track: "Underwriting",  wait: "Your broker sent it to the insurer, who decides." },
  { key: "approved",      track: "Approved",      wait: "Approved. Your broker will follow up with the change." },
];

// A claim and a certificate move through the same statuses under their own names.
// A certificate has no underwriting step: the broker prepares it and sends it.
const CLAIM_STAGES = [
  { key: "requested",     track: "Reported",         wait: "Waiting for your broker to read your claim" },
  { key: "broker_review", track: "With your broker", wait: "Your broker is preparing the claim" },
  { key: "underwriting",  track: "With the insurer", wait: "The insurer has your claim" },
  { key: "approved",      track: "Settled",          wait: "Settled. Your broker will explain the payment" },
];
const CERTIFICATE_STAGES = [
  { key: "requested",     track: "Asked for",      wait: "Waiting for your broker to read your request" },
  { key: "broker_review", track: "Being prepared", wait: "Your broker is preparing it" },
  { key: "approved",      track: "Ready",          wait: "Ready. The file is in the messages" },
];
export const REQUEST_KINDS = Object.freeze({
  change: { name: "Change to cover", stages: REQUEST_STAGES },
  claim: { name: "Claim", stages: CLAIM_STAGES },
  certificate: { name: "Proof of insurance", stages: CERTIFICATE_STAGES },
});
export const requestStages = (kind) => (Object.hasOwn(REQUEST_KINDS, kind) ? REQUEST_KINDS[kind] : REQUEST_KINDS.change).stages;

// Stage position for the progress tracker. `declined` is terminal and off-track.
export function stageInfo(status, kind) {
  const stages = requestStages(kind);
  if (status === "declined") {
    return { key: "declined", step: 0, total: stages.length, track: "Declined",
      wait: stages === REQUEST_STAGES ? "This request was declined. Ask your broker what else is possible." : "Your broker closed this. Write to them if you have a question.", terminal: true, declined: true };
  }
  const idx = stages.findIndex((s) => s.key === status);
  const i = idx < 0 ? 0 : idx;
  const s = stages[i];
  return { key: s.key, step: i + 1, total: stages.length, track: s.track, wait: s.wait, terminal: s.key === "approved", declined: false };
}

// A request is still in flight (not approved or declined) → shows on the
// landing "Request status" window.
export function isPending(status) {
  return status !== "approved" && status !== "declined";
}

// Status → pill treatment for the requests list.
const STATUS = {
  requested:     { label: "Submitted", cls: "k-pill--rec", icon: "spark" },
  broker_review: { label: "Broker review", cls: "k-pill--rec", icon: "user" },
  underwriting:  { label: "Underwriting", cls: "k-pill--rec", icon: "clipboard" },
  approved:      { label: "Approved", cls: "k-pill--ok", icon: "check" },
  declined:      { label: "Declined", cls: "k-pill--gap", icon: "x" },
};
export function statusDisplay(status, kind) {
  // Own-property lookup: STATUS["constructor"] is truthy, so the fallback was
  // skipped and `.label` came back undefined, rendering an empty pill.
  const known = Object.prototype.hasOwnProperty.call(STATUS, status);
  const st = known ? STATUS[status] : STATUS.requested;
  if (kind !== "claim" && kind !== "certificate") return st;
  if (status === "declined") return { ...st, label: "Closed" };
  return { ...st, label: stageInfo(known ? status : "requested", kind).track };
}

// A sensible default subject when the client starts from a specific policy.
export function defaultSubject(policyLine) {
  return policyLine ? `Enhance ${policyLine}` : "Policy enhancement request";
}

// What a claim and a certificate ask for, turned into the request that carries it.
// `date` is an ISO day.
export function claimRequest({ policyLine, date, today, what }) {
  const text = (what || "").trim();
  if (!date) return { ok: false, field: "date", error: "Choose the day it happened." };
  if (date > today) return { ok: false, field: "date", error: "Choose today or an earlier day." };
  if (!text) return { ok: false, field: "what", error: "Say what happened." };
  const [y, m, d] = date.split("-").map(Number);
  const day = longDay(new Date(y, m - 1, d));
  return fits({ kind: "claim", subject: policyLine ? `Claim on ${policyLine}` : "Claim", message: `Happened on ${day}.\n\n${text}` });
}
export function certificateRequest({ policyLine, holder, address, note }) {
  const who = (holder || "").trim();
  if (!who) return { ok: false, field: "holder", error: "Say who needs the proof." };
  const lines = [`For: ${who}`, (address || "").trim() && `Address: ${address.trim()}`, (note || "").trim() && `\n${note.trim()}`].filter(Boolean);
  return fits({ kind: "certificate", subject: `Proof of insurance for ${who}`.slice(0, SUBJECT_MAX), message: lines.join("\n"), policyLine });
}
function fits(request) {
  const v = validateRequest(request);
  return v.ok ? { ok: true, request } : { ok: false, field: request.kind === "claim" ? "what" : "note", error: v.error };
}

// A file a request may carry: the same rules as the `request-files` bucket.
export const FILE_MAX = 10 * 1024 * 1024;
export const FILE_TYPES = Object.freeze(["application/pdf", "image/jpeg", "image/png", "image/heic", "image/webp"]);
export function validateFile(file) {
  if (!FILE_TYPES.includes(file.type)) return { ok: false, error: "Choose a PDF or a photo (JPEG, PNG, HEIC or WebP)." };
  if (file.size > FILE_MAX) return { ok: false, error: "Choose a file smaller than 10 MB." };
  if (!file.size) return { ok: false, error: "That file is empty." };
  return { ok: true };
}
// A name that is safe in a storage path, whatever the person's file is called.
export function storageName(name) {
  const clean = String(name || "").normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+/, "").slice(-80);
  return clean || "file";
}
