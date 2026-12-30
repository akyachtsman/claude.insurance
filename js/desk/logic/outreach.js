// desk/logic/outreach.js — who to contact and about what: every client asset is
// held to the minimum standard, and each thing that falls short is paired with
// a message from the library. Pure (outreach.test.mjs).
import { followsEntity } from "../../keep/logic/analysis.js";
import { daysToNext, nextTermText } from "../../keep/logic/policies.js";
import { decisionOn, decisionRow } from "../../keep/logic/decisions.js";
import { CO_OWNER, askedAbout, reviewEntities } from "../../keep/logic/standards.js";
import { isPending } from "../../keep/logic/requests.js";
import { SUBJECT_MAX, fill, firstName } from "./messages.js";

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
const BY_START = [["ended-", "ended"], ["pending-", "not-started"], ["unclear-", "confirm-status"], ["renew-", "lapse"], ["gap-", "lapse"]];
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
  ended: (line, covers, then) => [`${line} has ended`, then ? `It is no longer in force. ${then} Until then, no policy on file carries: ${covers}.` : `It is no longer in force, and no other policy on file carries: ${covers}.`],
  pending: (line, covers) => [`${line} has not started`, `Until it starts, nothing on file carries: ${covers}.`],
  unclear: (line, covers) => [`Confirm that ${line} is in force`, `The records don't say whether it is in force, and no other policy on file carries: ${covers}.`],
};

// The filters over the list, which are also its counts. A line is in one of them:
// settled first, then what the client asked about, then what was written to them.
export const JOB_FILTERS = [
  { key: "missing", label: "Missing cover", test: (j) => j.state === "open" && j.group === "missing" },
  { key: "fix", label: "Needs fixing", test: (j) => j.state === "open" && j.group === "fix" },
  { key: "consider", label: "Worth offering", test: (j) => j.state === "open" && j.group === "consider" },
  { key: "asked", label: "Client already asked", test: (j) => j.state === "asked" },
  { key: "sent", label: "Message sent", test: (j) => j.state === "sent" },
  { key: "settled", label: "Settled", test: (j) => j.state === "settled" },
];
const RANK = { missing: 0, fix: 1, consider: 2 };
const STATES = ["open", "sent", "asked", "settled"];
// After this long with nothing changed, a client who was written to is listed again.
const FOLLOW_UP_DAYS = 30;

// One line for each thing worth a message, worst first. An asset with no policy
// at all gets one message, not one for every cover it lacks. So does a policy, and
// so does a cover that follows the household or company rather than one asset.
// `subjectOf(job)` is its ownSubject.
export function outreachJobs({ entities = [], clients = [], requests = [], decisions = [], messages = [], settings, subjectOf = () => "", now = Date.now() } = {}) {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const asking = requests.filter((r) => isPending(r.status));
  const { items } = reviewEntities(entities.filter((e) => byId.has(e.owner)), settings);
  const jobs = new Map();
  for (const { findings, ...rest } of items) {
    // Whose names a policy carries is the broker's to check, on the asset's page: the
    // library has no message about it.
    const item = { ...rest, findings: findings.filter((f) => f.id !== CO_OWNER) };
    const settled = new Map(item.findings.map((f) => [f, decisionOn(item, f, decisions, now)]));
    for (const done of [false, true]) {
      for (const { scope, ...job } of jobsOn(item, item.findings.filter((f) => Boolean(settled.get(f)) === done), asking)) {
        const key = `${done}|${scope}|${job.id}`;
        const had = jobs.get(key);
        const lead = !had || RANK[job.group] < RANK[had.group] ? job : had;
        jobs.set(key, {
          ...lead, client: byId.get(item.entity.owner), parts: [...(had ? had.parts : []), ...job.parts],
          asked: Boolean((had && had.asked) || job.asked), decision: settled.get(job.parts[0].finding),
        });
      }
    }
  }
  const all = [...jobs.values()];
  for (const job of all) {
    job.sent = job.decision ? null : lastSent(job, messages, subjectOf, now);
    job.state = job.decision ? "settled" : job.asked ? "asked" : job.sent ? "sent" : "open";
  }
  return all.sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || RANK[a.group] - RANK[b.group]
    || a.client.name.localeCompare(b.client.name) || a.asset.name.localeCompare(b.asset.name));
}

// One that ended before its next term starts is a message about that start.
function messageFor(entity, f) {
  const id = messageIdFor(f);
  return id === "ended" && daysToNext(policyIn(entity, f.policyId).policy) > 0 ? "not-started" : id;
}

// The lines one asset's findings make. `parts` are the findings a line stands for;
// `scope` is what it may be raised for twice.
function jobsOn(item, findings, asking) {
  const { asset, entity } = item;
  const asked = (fs) => fs.some((f) => askedAbout(item, f.id, asking));
  const line = (f, fs, scope, extra) => ({
    scope, entity, asset, finding: f, id: f.id, group: f.group, title: f.title, messageId: messageFor(entity, f),
    parts: fs.map((x) => ({ item, finding: x })), asked: asked(fs), ...extra,
  });
  const lacking = findings.filter((f) => f.group === "missing" || f.id === "no-policy");
  if (!(asset.policies || []).length && lacking.length) {
    return [line(lacking[0], lacking, asset.id, { id: "uninsured", group: "missing", title: "No policy on file", messageId: "uninsured" })];
  }
  const out = [];
  const told = new Set();
  for (const f of findings) {
    const about = f.policyId && Object.hasOwn(ABOUT_POLICY, f.basis || "") ? ABOUT_POLICY[f.basis] : null;
    if (!about) {
      // An id that names its policy ("ended-<id>") may also be raised from another asset.
      out.push(line(f, [f], followsEntity(f.id) || (f.policyId && f.id.endsWith(f.policyId)) ? entity.id : asset.id));
      continue;
    }
    const id = `${f.basis}-${f.policyId}`;
    if (told.has(id)) continue;
    told.add(id);
    const same = findings.filter((x) => x.basis === f.basis && x.policyId === f.policyId);
    const { policy, holder } = policyIn(entity, f.policyId);
    const [title, why] = about(policy.line, same.map((x) => x.title).join(", "), nextTermText(policy));
    const whole = { id, group: same.some((x) => x.group === "missing") ? "missing" : f.group, title, why, policyId: f.policyId };
    out.push(line(whole, same, entity.id, { asset: holder }));
  }
  return out;
}

// The latest message about a line, while it is recent. Its subject has to be the
// line's own where it has one: an asset can have two limits that are too low.
function lastSent(job, messages, subjectOf, now) {
  const assets = followsEntity(job.finding.id) ? job.entity.assets.map((a) => a.id) : [job.asset.id];
  const subject = subjectOf(job);
  return messages.filter((m) => m.clientId === job.client.id && m.campaign === job.messageId
    && assets.includes(m.assetId) && (!subject || m.subject === subject) && now - m.at < FOLLOW_UP_DAYS * 86400000)
    .reduce((last, m) => (!last || m.at > last.at ? m : last), null);
}

// The rows that settle a line, or raise it again: one for each finding it stands for.
export function settleRows(job, decision, reason) {
  return job.parts.map(({ item, finding }) => decisionRow(item, finding, decision, reason));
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

// The subject that says which line a message was about, for a message that names
// one cover or policy; "" for one that is about the asset as a whole. The draft
// page keeps it as written, so what was sent can always be matched to its line.
export function ownSubject(job, message, options) {
  return /\{(cover|policy)\}/.test(message.subject) ? draftFor(job, message, options).subject : "";
}

// The message written out for one job. A fact not on file stays a visible blank.
// `options`: `broker` signs it, `dateOf` turns a day count into a date.
export function draftFor(job, message, options = {}) {
  const { policy } = policyIn(job.entity, job.finding.policyId);
  const day = policy && (job.messageId !== "not-started" ? policy.renewalInDays : messageIdFor(job.finding) === "ended" ? daysToNext(policy) : policy.effectiveInDays);
  const facts = {
    first_name: firstName(job.client),
    entity: job.entity.name, asset: job.asset.name, broker: options.broker || "",
    // "Your {policy} policy" in the messages, so a line that ends in the word loses it.
    policy: policy ? policy.line.replace(/\s+policy$/i, "") : "", date: Number.isFinite(day) && options.dateOf ? options.dateOf(day) : "",
    cover: job.finding.title, covers: job.finding.covers || "",
    // Written for the client to read about their broker; here the broker speaks.
    ending: job.finding.why,
    why: job.finding.why.replace(/Your broker recommends/g, "I recommend"),
  };
  // A subject too long to send gives up the end of the asset's name first: the rest
  // says what the message is about.
  // The days between two terms are named in full: a message sent before the next term was
  // filed gave the end alone, and was about that.
  const about = facts.date && job.finding.id.startsWith("gap-") ? { ...facts, date: `${facts.date} to ${options.dateOf(daysToNext(policy))}` } : facts;
  let subject = fill(message.subject, about);
  if (subject.length > SUBJECT_MAX) subject = fill(message.subject, { ...about, asset: `${facts.asset.slice(0, 40).trim()}…` }).slice(0, SUBJECT_MAX);
  return { subject, body: fill(message.body, facts) };
}
