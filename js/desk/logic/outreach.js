// desk/logic/outreach.js — who to contact and about what: every client asset is
// held to the minimum standard, and each thing that falls short is paired with
// a message from the library. Pure (outreach.test.mjs).
import { followsEntity } from "../../keep/logic/analysis.js";
import { askedAbout, reviewEntities } from "../../keep/logic/standards.js";
import { isPending } from "../../keep/logic/requests.js";
import { fill } from "./messages.js";

// The message for a finding: by its id, by how its id starts, then by its group,
// so a finding added to the standard later still has one.
const BY_ID = {
  umbrella: "umbrella", "excess-flood": "excess-flood", cyber: "cyber",
  "valuables-appraisal": "appraisal", "no-policy": "confirm-policy",
  "limit-dwelling": "below-value", "limit-flood": "below-value", "limit-hull": "below-value", "limit-valuables": "below-value",
};
// These state a fact on file (a flood zone, staff), so an optional tip about the
// same cover, raised because the fact is not on file, must not use them.
const WHEN_MISSING = { flood: "flood", "workers-comp": "workers-comp" };
const BY_START = [["ended-", "ended"], ["pending-", "not-started"], ["unclear-", "confirm-status"], ["renew-", "lapse"]];
const BY_GROUP = { missing: "missing-cover", fix: "low-limit", consider: "worth-adding" };

export function messageIdFor(finding) {
  if (finding.group === "missing" && Object.hasOwn(WHEN_MISSING, finding.id)) return WHEN_MISSING[finding.id];
  if (Object.hasOwn(BY_ID, finding.id)) return BY_ID[finding.id];
  if (finding.id === "limit-liability") return /umbrella$/.test(finding.title) ? "umbrella-hole" : "low-limit";
  const start = BY_START.find(([s]) => finding.id.startsWith(s));
  return start ? start[1] : BY_GROUP[finding.group];
}

// A cover that is not in place because of a policy on file (it ended, has not started,
// or its status is not recorded) is a message about that policy, not an offer to
// buy what the client already bought. One policy often carries several covers.
const ABOUT_POLICY = {
  ended: (line, covers) => [`${line} has ended`, `It is no longer in force, and no other policy on file carries: ${covers}.`],
  pending: (line, covers) => [`${line} has not started`, `Until it starts, nothing on file carries: ${covers}.`],
  unclear: (line, covers) => [`Confirm that ${line} is in force`, `The records don't say whether it is in force, and no other policy on file carries: ${covers}.`],
};

// The filters over the list, which are also its counts.
export const JOB_FILTERS = [
  { key: "missing", label: "Missing cover", test: (j) => !j.asked && j.group === "missing" },
  { key: "fix", label: "Needs fixing", test: (j) => !j.asked && j.group === "fix" },
  { key: "consider", label: "Worth offering", test: (j) => !j.asked && j.group === "consider" },
  { key: "asked", label: "Client already asked", test: (j) => j.asked },
];
const RANK = { missing: 0, fix: 1, consider: 2 };

// One line for each thing worth a message, worst first. An asset with no policy
// at all gets one message, not one for every cover it lacks. So does a policy, and
// so does a cover that follows the household or company rather than one asset.
export function outreachJobs({ entities = [], clients = [], requests = [], settings } = {}) {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const open = requests.filter((r) => isPending(r.status));
  const { items } = reviewEntities(entities.filter((e) => byId.has(e.owner)), settings);
  const jobs = new Map();
  const add = (job, scope) => {
    const key = `${scope}|${job.id}`;
    const had = jobs.get(key);
    if (!had) { jobs.set(key, job); return; }
    const asked = had.asked || job.asked;
    jobs.set(key, { ...(RANK[job.group] < RANK[had.group] ? job : had), asked });
  };
  for (const item of items) {
    const { asset, entity, findings } = item;
    const jobFor = (f, extra) => ({
      client: byId.get(entity.owner), entity, asset, finding: f, id: f.id, group: f.group, title: f.title,
      messageId: messageIdFor(f), asked: askedAbout(item, f.id, open), ...extra,
    });
    const lacking = findings.filter((f) => f.group === "missing" || f.id === "no-policy");
    if (!(asset.policies || []).length && lacking.length) {
      add(jobFor(lacking[0], {
        id: "uninsured", group: "missing", title: "No policy on file", messageId: "uninsured",
        asked: lacking.some((f) => askedAbout(item, f.id, open)),
      }), asset.id);
      continue;
    }
    for (const f of findings) {
      const about = f.policyId && Object.hasOwn(ABOUT_POLICY, f.basis || "") ? ABOUT_POLICY[f.basis] : null;
      if (about) {
        const same = findings.filter((x) => x.basis === f.basis && x.policyId === f.policyId);
        const { policy, holder } = policyIn(entity, f.policyId);
        const [title, why] = about(policy.line, same.map((x) => x.title).join(", "));
        const whole = { id: `${f.basis}-${f.policyId}`, group: same.some((x) => x.group === "missing") ? "missing" : f.group, title, why, policyId: f.policyId };
        add(jobFor(whole, { asset: holder, asked: same.some((x) => askedAbout(item, x.id, open)) }), entity.id);
      } else {
        // An id that names its policy ("ended-<id>") may also be raised from another asset.
        add(jobFor(f), followsEntity(f.id) || (f.policyId && f.id.endsWith(f.policyId)) ? entity.id : asset.id);
      }
    }
  }
  return [...jobs.values()].sort((a, b) => Number(a.asked) - Number(b.asked) || RANK[a.group] - RANK[b.group]
    || a.client.name.localeCompare(b.client.name) || a.asset.name.localeCompare(b.asset.name));
}

// A policy anywhere in the entity, and the asset it is filed under.
function policyIn(entity, id) {
  for (const holder of entity.assets || []) {
    const policy = (holder.policies || []).find((p) => p.id === id);
    if (policy) return { policy, holder };
  }
  return { policy: null, holder: null };
}

export function filterJobs(jobs, { filter = "", clientId = "" } = {}) {
  const f = JOB_FILTERS.find((x) => x.key === filter);
  return jobs.filter((j) => (!f || f.test(j)) && (!clientId || j.client.id === clientId));
}

// The message written out for one job. A fact not on file stays a visible blank.
// `options`: `broker` signs it, `dateOf` turns a day count into a date.
export function draftFor(job, message, options = {}) {
  const { policy } = policyIn(job.entity, job.finding.policyId);
  const day = policy && (job.id.startsWith("pending-") ? policy.effectiveInDays : policy.renewalInDays);
  const facts = {
    first_name: job.client.named === false ? "" : job.client.name.trim().split(/\s+/)[0],
    entity: job.entity.name, asset: job.asset.name, broker: options.broker || "",
    // "Your {policy} policy" in the messages, so a line that ends in the word loses it.
    policy: policy ? policy.line.replace(/\s+policy$/i, "") : "", date: Number.isFinite(day) && options.dateOf ? options.dateOf(day) : "",
    cover: job.finding.title, covers: job.finding.covers || "",
    // Written for the client to read about their broker; here the broker speaks.
    why: job.finding.why.replace(/Your broker recommends/g, "I recommend"),
  };
  return { subject: fill(message.subject, facts), body: fill(message.body, facts) };
}
