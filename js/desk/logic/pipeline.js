// desk/logic/pipeline.js — underwriting stages as the desk works them.
// Pure (pipeline.test.mjs). The stored stages are the client portal's
// (keep/logic/requests.js); only the desk's words for them live here, so the two
// sides can never hold different stages.
import { REQUEST_KINDS, REQUEST_STAGES, isPending, statusDisplay } from "../../keep/logic/requests.js";

const COLUMN_WORDS = {
  requested: { title: "New", hint: "Not picked up yet" },
  broker_review: { title: "Gathering details", hint: "Building the file for underwriters" },
  underwriting: { title: "With underwriters", hint: "Waiting for an answer" },
};
export const OPEN_STAGES = REQUEST_STAGES.map((s) => s.key).filter((k) => COLUMN_WORDS[k]);
export const DECIDED = { approved: { title: "Approved", pill: "pill-success" }, declined: { title: "Declined", pill: "pill-danger" } };

// A claim or proof of insurance keeps its own words ("With the insurer", "Ready").
export const isChange = (kind) => !kind || kind === "change";
export const kindName = (kind) => (isChange(kind) ? "" : REQUEST_KINDS[kind].name);

export function stageTitle(status, kind) {
  if (!isChange(kind)) return statusDisplay(status, kind).label;
  if (Object.prototype.hasOwnProperty.call(COLUMN_WORDS, status)) return COLUMN_WORDS[status].title;
  if (Object.prototype.hasOwnProperty.call(DECIDED, status)) return DECIDED[status].title;
  return "";
}

// Oldest first in an open column: the one waiting longest is the next to do.
// `createdInDays` is negative for the past, so ascending is oldest first.
const age = (r) => (r.createdInDays == null ? 0 : r.createdInDays);
export function pipelineColumns(requests) {
  const list = requests || [];
  return {
    open: OPEN_STAGES.map((key) => ({
      key, ...COLUMN_WORDS[key],
      items: list.filter((r) => r.status === key).sort((a, b) => age(a) - age(b)),
    })),
    decided: list.filter((r) => !isPending(r.status)).sort((a, b) => age(b) - age(a)),
  };
}

// What this person may do to a request now. The database holds the same rule
// (er_broker_update / er_underwriter_update); this decides what to SHOW.
// A claim or proof of insurance has no underwriting decision: the broker finishes it.
export function stageActions(role, status, kind) {
  if (!isChange(kind)) {
    if (role !== "broker" || !isPending(status)) return [];
    const finish = { to: "approved", label: kind === "claim" ? "Mark settled" : "Mark ready" };
    const next = status === "requested" ? { to: "broker_review", label: "Start work" }
      : kind === "claim" && status === "broker_review" ? { to: "underwriting", label: "Send to insurer" } : finish;
    return [next, { to: "declined", label: "Close" }];
  }
  if (role === "broker" && status === "requested") return [{ to: "broker_review", label: "Start work" }, { to: "declined", label: "Decline" }];
  if (role === "broker" && status === "broker_review") return [{ to: "underwriting", label: "Send to underwriters" }, { to: "declined", label: "Decline" }];
  // The underwriter answers by phone or email more often than with a login here.
  if (role === "broker" && status === "underwriting") return [{ to: "approved", label: "Mark approved" }, { to: "declined", label: "Mark declined" }];
  if (role === "underwriter" && status === "underwriting") return [{ to: "approved", label: "Approve" }, { to: "declined", label: "Decline" }];
  return [];
}

export function ageText(createdInDays) {
  if (createdInDays == null) return "Date not on file";
  const n = Math.max(0, -createdInDays);
  if (n === 0) return "Asked today";
  return `Asked ${n} day${n === 1 ? "" : "s"} ago`;
}
