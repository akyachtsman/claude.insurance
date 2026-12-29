// keep/logic/help.js — pure helpers for the Keep's help desk (#/keep/help).
// No DOM, no network, no imports: question validation, suggestion chips derived
// from the help corpus, and the shaping of whatever the `help-ask` Edge Function
// returns. Unit-tested (help.test.mjs).
//
// Spec: specs/003-help-desk/spec.md · Plan: specs/003-help-desk/plan.md (T3).
//
// The contract with the function, in one place so T5 has something to satisfy:
//   success →  { answer: "<text>", usedTopics: ["<topic id>", …],
//                usedRecords: ["<display line>", …],
//                reason: "answered" | "refused" | "no_records" }
//   failure →  { answer: null, reason: "<key of FAILURE_NOTICE>",
//                retryAfter: <seconds, rate_limited only — sent ONLY when the
//                            function can actually derive it>,
//                window:     <seconds, rate_limited only — the cap's window,
//                            sent INSTEAD of retryAfter when the wait cannot be
//                            derived. The two are mutually exclusive.>,
//                scope: "client" | "shared" (rate_limited only — WHICH cap) }
// Credited TOPICS travel as corpus ids, never as titles: the title shown to the
// client is read back from the corpus by creditedTopics(), per the "one canonical
// label, one shared module" rule (.main/CODING.md). A model's own wording for a screen
// is not a label. Credited RECORDS have no corpus to resolve against — they are
// the client's own rows — so the function sends the display line and the view
// renders it as text.

// The limit the function enforces (`handler.ts`'s QUESTION_MAX, which is the authority).
// Both sides trim first, so padding neither buys characters nor costs them.
export const QUESTION_MAX = 500;

// How many suggestion chips the empty state offers (FR-2).
export const CHIP_LIMIT = 6;

// Every field a corpus entry must carry: the view needs `title`/`route`/`nav` to
// name and link a topic, the prompt needs `body` to answer from, `ask` seeds the
// chip, and `id` is what an answer credits back to. Exported so the test loops
// over it — add a seventh field here and the test covers it with no edit.
export const TOPIC_FIELDS = Object.freeze(["id", "title", "route", "nav", "body", "ask"]);

// Reasons that come WITH an answer. `refused` is a coverage determination the
// assistant declined (FR-8) — the refusal text IS the answer. `no_records` is
// FR-12's "nothing on file yet", which is a correct answer, not a failure.
//
// `refused` does not gate the broker hand-off: the model sets it, so the view offers the
// broker on every answer instead.
export const ANSWER_REASONS = Object.freeze(["answered", "refused", "no_records"]);

// Reasons there is NO answer, with the plain-language line the view shows in its
// place. Keys are the function's `reason` values (plan.md → Failure modes).
// `malformed` deliberately shares `unavailable`'s wording: the client does not
// need to know whether the endpoint was down or sent nonsense, but the keys stay
// distinct so a failure is still diagnosable from the shaped result.
export const FAILURE_NOTICE = Object.freeze({
  unavailable: "The help desk isn't available just now. Nothing else in the Keep is affected — your records are all still here.",
  // Built from the same template as the retryAfter version, so the two wordings
  // cannot drift. Function declarations hoist, so this call is safe here.
  rate_limited: rateLimitNotice(null),
  incomplete: "The answer didn't come through in full, so there's nothing to show. Please ask again.",
  // NOT "nothing on file": plan.md → Failure modes requires a read error and an
  // empty result to be distinguishable. Telling a client they hold no policies
  // because a SELECT failed is exactly the invented answer FR-12 forbids.
  records_error: "We couldn't read your records just now, so there's no answer to give. Please try again shortly.",
  invalid: "That question couldn't be read. Try rewording it and asking again.",
  malformed: "The help desk isn't available just now. Nothing else in the Keep is affected — your records are all still here.",
});

// A trimmed string, or "" for anything that is not a usable string. Every field
// read in this module goes through it: `null`, a number and "   " are all the
// same thing here — absent — and none of them may reach a view as a value.
function str(v) {
  return typeof v === "string" ? v.trim() : "";
}

// The question as it should be SENT: trimmed, and "" for anything that is not a usable
// string. Callers validate and send the same value, so the length measured here is the
// length the server measures.
export function cleanQuestion(text) {
  return str(text);
}

// Validate a question before it is sent. Returns { ok } or { ok:false, error }.
// Errors are shown to the client, so they are sentences, not codes.
export function validateQuestion(text) {
  // A non-string counts as nothing typed: this runs on the render path, so it must not throw.
  const q = str(text);
  if (!q) return { ok: false, error: "Type a question to ask the help desk." };
  if (q.length > QUESTION_MAX) {
    // "or fewer": the limit is inclusive.
    return { ok: false, error: `That's too long — keep your question to ${QUESTION_MAX} characters or fewer.` };
  }
  return { ok: true };
}

// The corpus's topic array, or [] for anything that is not a guide.
// Tolerant on purpose: the corpus is fetched JSON, so a 404 body, a failed parse
// or a half-written file all arrive here as "not a guide". Returning [] keeps
// the help page rendering (FR-17) instead of throwing on the render path.
function topicList(guide) {
  return guide && typeof guide === "object" && Array.isArray(guide.topics) ? guide.topics : [];
}

// Does this corpus entry carry everything the view and the prompt need?
// ONE gate for the whole module: an entry that fails here seeds no chip, and
// cannot be credited either — so chips, prompt and credits can never disagree
// about which topics exist. A failing entry is a bug to fix in
// content/help-guide.json, not something to paper over with a synthesised value.
export function isWellFormedTopic(topic) {
  if (!topic || typeof topic !== "object") return false;
  return TOPIC_FIELDS.every((f) => str(topic[f]) !== "");
}

// Suggestion chips for the empty state (FR-2), derived from the corpus's `ask`
// fields so chips and corpus cannot drift. Each chip is { id, ask }: `ask` is
// both what the chip SAYS and what it SENDS — one field read once, so a chip
// cannot display one question and ask another.
//
// `limit` caps the list (default CHIP_LIMIT); pass null or 0 for every chip.
// Never throws: a missing or malformed guide gives [].
export function suggestionChips(guide, limit = CHIP_LIMIT) {
  const out = [];
  const seen = new Set();
  for (const t of topicList(guide)) {
    if (!isWellFormedTopic(t)) continue;
    const ask = str(t.ask);
    const key = ask.toLowerCase();
    if (seen.has(key)) continue; // two chips with the same text ask the same thing twice
    seen.add(key);
    out.push({ id: str(t.id), ask });
  }
  const n = Number(limit);
  return Number.isFinite(n) && n > 0 ? out.slice(0, n) : out;
}

// "in about a minute" / "in about 3 minutes", or "" when no usable number was
// given. Seconds in, matching HTTP Retry-After.
function waitPhrase(seconds) {
  // Minutes only, once, produced "in about 1333 minutes" for a 22-hour wait —
  // technically true and useless to read. The daily cap can be nearly a day out.
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return "";
  if (s < 90) return "in about a minute";
  if (s < 5400) return `in about ${Math.round(s / 60)} minutes`;
  const h = Math.round(s / 3600);
  return h >= 20 ? "tomorrow" : `in about ${h} hour${h === 1 ? "" : "s"}`;
}

// The throttle notice, with the retry time when the function gave one and a
// complete sentence when it did not — never a hole where the number should be.
function rateLimitNotice(seconds, scope, window) {
  // Two caps reach this and `scope` says which: the client's own, which clears within the
  // hour, and the shared daily one, which is not the reader's doing. Without `scope` (an
  // older function) the length of the wait is the only guess left.
  // `window` comes INSTEAD of `retryAfter` when the function cannot tell how long the wait
  // is, so each of those sentences has to be true across the whole window. `answerShape`
  // passes null for "no number", and Number(null) is 0, hence the test for more than zero.
  const haveSeconds = Number.isFinite(Number(seconds)) && Number(seconds) > 0;
  if (!haveSeconds && Number.isFinite(Number(window)) && Number(window) > 0) {
    return scope === "shared"
      ? "The help desk is at its limit right now. Please try again later."
      : "You've reached your limit of questions for the hour. Please try again later in the hour.";
  }
  if (scope === "client") {
    return `You've asked a few questions in a short time. Please try again ${waitPhrase(seconds) || "in a few minutes"}.`;
  }
  const hours = scope === "shared" || (!scope && Number.isFinite(seconds) && seconds > 5400);
  if (hours) {
    // The shared cap can also be reached for seconds, by asks that are about to be released:
    // that is not "today's limit". 90 is waitPhrase's own first bucket.
    const s = Number(seconds);
    if (Number.isFinite(s) && s > 0 && s < 90) {
      return `The help desk is briefly at its limit. Please try again ${waitPhrase(s)}.`;
    }
    return `The help desk has reached its limit for today. Please try again ${waitPhrase(seconds) || "tomorrow"}.`;
  }
  return `You've asked a few questions in a short time. Please try again ${waitPhrase(seconds) || "in a few minutes"}.`;
}

// Credited help topics as corpus ids: a bare id, or an object carrying one
// (whose other fields are ignored — see the header). De-duplicated, order kept.
function idList(v) {
  const out = [];
  for (const x of Array.isArray(v) ? v : []) {
    const id = typeof x === "string" ? x.trim() : str(x && x.id);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

// Credited records as the display lines the function sent: a string, or an
// object carrying `label`. No corpus to resolve against — these are the
// client's own rows.
function labelList(v) {
  const out = [];
  for (const x of Array.isArray(v) ? v : []) {
    const label = typeof x === "string" ? x.trim() : str(x && x.label);
    if (label && !out.includes(label)) out.push(label);
  }
  return out;
}

// Why there is no answer. `reason` arrives off a network payload, so the lookup
// is hasOwnProperty, not a bare one: FAILURE_NOTICE["constructor"] is truthy and
// would pass a plain guard while every field read came back undefined — the bug
// class policies.js (policyPresentation) and requests.js both
// document. An unknown or success-shaped reason with no answer behind it falls
// to `unavailable`: the view's branch is the same, and the key stays one of ours.
function failureKey(payload, rawAnswer, reason) {
  if (!payload) return "malformed";
  if (Object.prototype.hasOwnProperty.call(FAILURE_NOTICE, reason)) return reason;
  if (rawAnswer == null) return "unavailable";          // a failure the function did not label
  if (typeof rawAnswer !== "string") return "malformed"; // the answer was not text at all
  return "incomplete";                                  // present but empty — not an answer
}

// Normalise the function's payload into exactly what the view renders:
//
//   { ok:          true only when there is a real answer — the ONLY gate the
//                  view needs before rendering one,
//     answer:      the answer text, trimmed, line breaks intact (FR-4).
//                  ALWAYS a string, and "" whenever ok is false,
//     topics:      credited corpus topic ids (FR-11) — resolve with creditedTopics(),
//     records:     credited record display lines (FR-11),
//     reason:      one of ANSWER_REASONS when ok, else a key of FAILURE_NOTICE —
//                  never a raw string off the wire,
//     notice:      the plain-language line to show INSTEAD of an answer; "" when ok,
//     retryAfter:  seconds the function asked us to wait, or null }
//
// The absent-data rule (policyKind and renewalCounts follow it too) is enforced here: a null, blank or non-text answer yields ok:false and
// answer:"", so no reason key, notice or "null" can be printed where an answer
// goes — and the credits are dropped with it, because naming a source for an
// answer that does not exist would imply one. Never throws.
export function answerShape(payload) {
  const p = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  const raw = p ? p.answer : null;
  const answer = str(raw);
  const reason = p ? str(p.reason) : "";

  if (!answer) {
    const key = failureKey(p, raw, reason);
    const seconds = Number(p && p.retryAfter);
    const retryAfter = Number.isFinite(seconds) && seconds > 0 ? seconds : null;
    return {
      ok: false,
      answer: "",
      topics: [],
      records: [],
      reason: key,
      notice: key === "rate_limited" ? rateLimitNotice(retryAfter, str(p && p.scope), p && p.window) : FAILURE_NOTICE[key],
      retryAfter,
    };
  }

  // An unrecognised success reason normalises to `answered` rather than reaching
  // the view's switch (or the screen) as whatever the wire said.
  const kind = ANSWER_REASONS.includes(reason) ? reason : "answered";
  return {
    ok: true,
    answer,
    topics: idList(p.usedTopics),
    records: labelList(p.usedRecords),
    reason: kind,
    notice: "",
    retryAfter: null,
    // Which model produced the answer; "" from a function that did not say.
    model: str(p.model),
    // True only from a function that reads the earlier turns (see historyFor).
    followUps: p.followUps === true,
  };
}

// The earlier turns to send with the next question, so a follow-up ("and when does
// it renew?") can be understood. Nothing is sent to a function that has not said it
// reads them. The function applies its own limits; these keep the request small.
export const HISTORY_TURNS = 3;
export function historyFor(turns) {
  const answered = (Array.isArray(turns) ? turns : []).filter((t) => t && t.shaped && t.shaped.ok);
  const last = answered[answered.length - 1];
  if (!last || !last.shaped.followUps) return [];
  return answered.slice(-HISTORY_TURNS).map((t) => ({ question: t.question, answer: t.shaped.answer }));
}

// The question the policy page starts for the client. It asks for facts on file,
// which the desk may read back, and not for a judgement on them.
export function explainPolicyQuestion(policy) {
  const { line, carrier, number } = policy || {};
  const name = [`${line || "insurance"} policy`, carrier && `with ${carrier}`, number && `(${number})`].filter(Boolean).join(" ");
  return `Explain my ${name} in plain words: its status, dates, premium and limits.`.slice(0, QUESTION_MAX);
}

// Resolve credited topic ids against the corpus, so an answer names the help topics it
// used (FR-11) by the corpus's own title and nav path. An id with no topic behind it is
// dropped. Order follows the ids given.
export function creditedTopics(guide, ids) {
  const byId = new Map();
  for (const t of topicList(guide)) {
    if (isWellFormedTopic(t)) byId.set(str(t.id), t);
  }
  const out = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const t = byId.get(typeof id === "string" ? id.trim() : "");
    if (t) out.push({ id: str(t.id), title: str(t.title), route: str(t.route), nav: str(t.nav) });
  }
  return out;
}
