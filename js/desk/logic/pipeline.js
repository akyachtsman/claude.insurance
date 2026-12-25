// desk/logic/pipeline.js — underwriting stages as the desk works them.
// Pure (pipeline.test.mjs). The stored stages are the client portal's
// (keep/logic/requests.js); only the desk's words for them live here, so the two
// sides can never hold different stages.
import { REQUEST_STAGES, isPending } from "../../keep/logic/requests.js";

const COLUMN_WORDS = {
  requested: { title: "New", hint: "Not picked up yet" },
  broker_review: { title: "Gathering details", hint: "Building the file for underwriters" },
  underwriting: { title: "With underwriters", hint: "Waiting for an answer" },
};
export const OPEN_STAGES = REQUEST_STAGES.map((s) => s.key).filter((k) => COLUMN_WORDS[k]);
export const DECIDED = { approved: { title: "Approved", pill: "pill-success" }, declined: { title: "Declined", pill: "pill-danger" } };

export function stageTitle(status) {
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
export function stageActions(role, status) {
  if (role === "broker" && status === "requested") return [{ to: "broker_review", label: "Start work" }, { to: "declined", label: "Decline" }];
  if (role === "broker" && status === "broker_review") return [{ to: "underwriting", label: "Send to underwriters" }, { to: "declined", label: "Decline" }];
  if (role === "underwriter" && status === "underwriting") return [{ to: "approved", label: "Approve" }, { to: "declined", label: "Decline" }];
  return [];
}

export function ageText(createdInDays) {
  if (createdInDays == null) return "Date not on file";
  const n = Math.max(0, -createdInDays);
  if (n === 0) return "Asked today";
  return `Asked ${n} day${n === 1 ? "" : "s"} ago`;
}
