// keep/views/policies-view.js — the Policies & requests domain of the Keep portal.
// The policy detail page, the "request a coverage change" form, and the My
// requests list (lifecycle: requested → broker review → underwriting →
// approved/declined). Hangs in the shared chrome from shell.js. Public: renderKeepPolicy / renderKeepRequest / renderKeepRequests.
import { el, mount } from "../../dom.js";
import { redirect } from "../../main.js";
import { icon } from "../../icons.js";
import { ASSET_META } from "../logic/asset-meta.js";
import { isCarriedOver, isPastTerm, policyKind, policyStatusLabel, formatPremium, renews } from "../logic/policies.js";
import { awaitingRenewal, entityPolicies } from "../logic/analysis.js";
import { askAbout, coverageDetails, isListed } from "../logic/coverage-details.js";
import { requestFor, reviewEntities } from "../logic/standards.js";
import { isNextTerm } from "../logic/terms.js";
import { MESSAGE_MAX, SUBJECT_MAX, validateRequest, defaultSubject, stageInfo } from "../logic/requests.js";
import { authEpoch, documentsState, fetchRules, findAsset, findPolicy, getEntities, addEnhancementRequest, loadRequestMessages, loadRequests, notifyEnhancement, viewing } from "../../supabase.js";
import { cic, page, renderGuard, backLink, endDate, failedBox, startDate, expiryBadge, documentButton, requestStepper, setButtonBusy, detailGroup as grp, defList as pg, field, formError, ilink, noticePanel, saved, tellIfLeft } from "./shell.js";
import { loadCoverageList } from "./coverage-details.js";
import { claimAndProofButtons, keepLive, newestOnly } from "./conversation.js";
import { downloadRenewals } from "./browse.js";
import { comparisonGroup, earlierTerms, loadComparer, termNotices } from "./terms.js";
import { explainPolicyQuestion } from "../logic/help.js";

function calendarButton(row) {
  const b = el("button", { class: "btn btn-secondary", attrs: { type: "button" } }, [window.House.icon("download"), el("span", { text: "Add renewal to calendar" })]);
  b.addEventListener("click", () => downloadRenewals([row], `${row.policy.line} renewal`));
  return b;
}

export async function renderKeepPolicy(id) {
  const found = findPolicy(id);
  // Unknown policy id (a stale or shared link, or a policy the broker removed)
  // → the policies list.
  if (!found) return redirect("#/keep/insurance");
  const { entity, asset, policy } = found;
  const past = isPastTerm(policy), coming = policy.next;
  let compare = null;
  if (policy.previous || coming) {
    const current = renderGuard();
    compare = await loadComparer(asset);
    if (!current()) return;
  }
  const kind = policyKind(policy);
  const statusLabel = policyStatusLabel(policy);

  const chips = (items) => el("div", { class: "k-pcard__chips" }, items.map((c) => el("span", { class: "legacy-pill", text: c })));

  const covt = el("div", { class: "k-covt" }, policy.coverages.map((c) => {
    const amt = c.recommended
      ? el("span", { class: "amt" }, [el("span", { text: c.limit }), el("small", { text: `Recommended ${c.recommended} — underinsured` })])
      : el("span", { class: "amt", text: c.limit });
    return el("div", { class: "r" }, [
      el("span", { class: "lbl" }, [c.tag && c.tag !== "—" ? el("b", { text: c.tag }) : null, el("span", { text: c.label })]),
      amt,
    ]);
  }));

  const ask = (label) => el("a", { class: "btn", attrs: { href: `#/keep/request/${policy.id}` }, text: label });
  const subhead = (iconName, text) => el("h3", { class: "k-grp__h mt" }, [icon(iconName, { size: 15 }), el("span", { text })]);

  // What is wrong with this policy, before the record of it.
  const low = policy.coverages.filter((c) => c.recommended);
  const notices = termNotices(policy, compare);
  if (past) {
    // Nothing on an earlier term is still to be put right.
  } else if (awaitingRenewal(policy)) {
    notices.push(noticePanel("gap", "Confirm that this policy renewed",
      "It is set to renew automatically and its renewal date has come, but the new dates are not on file.",
      [el("div", { class: "k-notice__act" }, [ask("Ask my broker")])]));
  } else if (kind === "exp" || kind === "ended") {
    const today = kind === "exp" && Number(policy.renewalInDays) === 0;
    notices.push(noticePanel("out", today ? "This policy is due today" : "This policy is no longer in force",
      today ? "Ask your broker to confirm the renewal." : `It doesn't protect ${asset.name} until ${coming ? "the next term starts" : "it is renewed or replaced"}.`,
      [el("div", { class: "k-notice__act" }, [ask(coming ? "Ask my broker" : "Ask to renew")])]));
  }
  if (low.length && !past) {
    notices.push(noticePanel("gap", `${low.length} limit${low.length === 1 ? " is" : "s are"} lower than recommended`,
      "A claim above the limit is yours to pay.", low.map((c) => el("div", { class: "k-crow" }, [
        el("div", { class: "k-crow__main" }, [
          el("h3", { class: "k-crow__name", text: c.label }),
          el("p", { class: "k-crow__why", text: `${c.limit} on this policy, ${c.recommended} recommended` }),
        ]),
        ask("Request a higher limit"),
      ]))));
  }

  const main = [comparisonGroup(policy, compare, isListed(asset))].filter(Boolean);
  const none = !policy.coverages.length && !(policy.endorsements || []).length;
  const carried = () => (isCarriedOver(policy) && !past && isListed(asset) ? el("p", { class: "k-note", text: "Carried over from the last term. Your broker has not confirmed it for this one yet." }) : null);
  const covInner = none ? el("p", { class: "k-note", text: past ? "What this term covered is not on file." : "What this policy covers is not on file yet. Your broker adds it here." }) : el("div", {}, [
    carried(), covt,
  ]);
  if (policy.endorsements && policy.endorsements.length) covInner.append(subhead("spark", "Endorsements / riders"), chips(policy.endorsements));
  main.push(grp("shield", "Coverages & limits", covInner));
  if (policy.deductibles && policy.deductibles.length) main.push(grp("flood", "Deductibles", el("div", {}, [none ? carried() : null, pg(policy.deductibles)])));

  main.push(grp("doc", "Documents & history", el("div", {}, [
    viewing() ? null : policy.documents.length ? el("div", { class: "k-headacts k-doclist" }, policy.documents.map((d) => documentButton(d, { named: true })))
      : el("p", { class: "k-note", text: documentsState() === "failed" ? "The documents couldn't be loaded. Reload the page to try again." : "No documents on file yet. Your broker adds them here." }),
    el("p", { class: "k-note" }, [el("b", { text: "Claims history: " }), el("span", { text: policy.claims || "None on file" })]),
    el("div", { class: "k-headacts" }, [
      // The Help desk reads the term in force, not this one.
      past || isNextTerm(policy) ? null : el("a", { class: "btn btn-secondary", attrs: { href: `#/keep/help?${new URLSearchParams({ ask: explainPolicyQuestion(policy) })}` }, text: "Explain this policy" }),
      renews(policy) && !past ? calendarButton(found) : null,
    ]),
  ])));

  const facts = [grp("clipboard", "Policy", pg([
    ["Policy number", policy.number || "Not on file"], ["Policy form", policy.form], ["Status", statusLabel],
    ["Effective", startDate(policy)], ["Expires / renews", endDate(policy)], ["Auto-renew", policy.autoRenew ? "On" : "Off"],
    ["Named insured", policy.namedInsured], ["Agent of record", policy.agent], ["Agent contact", policy.agentContact],
  ]))];
  const billInner = el("div", {}, [pg([["Premium", formatPremium(policy)], ["Payment plan", policy.paymentPlan], ["Billing status", policy.billingStatus]])]);
  if (policy.discounts && policy.discounts.length) billInner.append(subhead("spark", "Discounts applied"), chips(policy.discounts));
  facts.push(grp("briefcase", "Premium & billing", billInner));
  if (policy.details && policy.details.length) {
    facts.push(grp(ASSET_META[asset.type] ? ASSET_META[asset.type].icon : "home", "Insured item", pg(policy.details)));
  }
  const earlier = earlierTerms(policy);
  if (earlier) facts.push(earlier);
  if (policy.interests && policy.interests.length) facts.push(grp("handshake", "Mortgagee & interests", pg(policy.interests)));

  mount(page("insurance", [
    backLink("#/keep/insurance", "policies"),
    el("div", { class: "k-phead" }, [
      el("span", { class: `k-cic k-cic--${policy.cic}` }, [icon(policy.icon, { size: 30 })]),
      el("div", { class: "k-phead__t" }, [
        el("h1", { text: policy.line }),
        // carrier, naic and number are all nullable.
        el("div", { class: "sub", text: [policy.carrier, policy.naic ? `NAIC ${policy.naic}` : null].filter(Boolean).join(" · ") || "—" }),
        el("div", { class: "sub" }, [
          el("span", { text: "Covers " }), ilink(`#/keep/asset/${asset.id}`, asset.name),
          el("span", { text: " · owned by " }), ilink(`#/keep/entity/${entity.id}`, entity.name),
        ]),
      ]),
      expiryBadge(policy),
      past ? null : el("a", { class: "btn btn-primary", attrs: { href: `#/keep/request/${policy.id}` } }, [icon("spark", { size: 18 }), el("span", { text: "Request enhancement" })]),
    ]),
    past || isNextTerm(policy) ? null : el("div", { class: "k-headacts k-reqacts" }, claimAndProofButtons(policy.id)),
    ...notices,
    el("div", { class: "k-two" }, [el("div", {}, main), el("div", {}, facts)]),
    el("p", { class: "k-maint" }, [icon("lock", { size: 16 }), el("span", { text: `Maintained by your broker${policy.agent ? ` (${policy.agent})` : ""} · encrypted & private` })]),
  ]));
}

// Request a policy enhancement. Optional policyId pre-fills the context from a
// specific policy (the "Modify" button on a policy page); without it, it's a
// general request (e.g. from the home smart prompt). `?asset=<id>` starts it from
// an asset, and `&cover=<finding id>` writes the words from that asset's
// coverage review, `&row=<key>` those about one line of its coverage list; ids that
// match nothing give the plain form.
export async function renderKeepRequest(policyId, params) {
  const epoch = authEpoch();
  const found = policyId ? findPolicy(policyId) : null;
  const about = !found && params && params.get("asset") ? findAsset(params.get("asset")) : null;
  const written = (params && params.get("message")) || "";
  let draft = null;
  if (about && !written && params.get("row")) {
    const current = renderGuard();
    const list = await loadCoverageList(about.asset);
    if (!current()) return;
    const row = list && !list.failed && coverageDetails(about.asset, { ...list, around: entityPolicies(about.entity) })
      .bands.flatMap((b) => b.rows).find((r) => r.key === params.get("row"));
    draft = row ? askAbout(row, about.asset) : null;
  } else if (about && !written) {
    const current = renderGuard();
    const settings = await fetchRules();
    if (!current()) return;
    const item = reviewEntities(getEntities(), settings).items.find((i) => i.asset.id === about.asset.id);
    draft = item ? requestFor(item, params.get("cover")) : null;
  }
  const ctx = found
    ? { policyId: found.policy.id, assetId: found.asset.id, entityId: found.entity.id,
        label: `${found.policy.line} · ${found.asset.name}`, line: found.policy.line }
    : about
    ? { policyId: draft ? draft.policyId : null, assetId: about.asset.id, entityId: about.entity ? about.entity.id : null, label: draft ? draft.context : about.asset.name, line: "" }
    : { policyId: null, assetId: null, entityId: null, label: "", line: "" };

  const subjectInput = el("input", { attrs: { type: "text", value: draft ? draft.subject : (params && params.get("subject") || defaultSubject(ctx.line)).slice(0, SUBJECT_MAX), maxlength: String(SUBJECT_MAX) } });
  const messageInput = el("textarea", { attrs: { rows: "5", placeholder: "Describe the change you'd like — e.g. raise liability to $500K, add flood coverage, schedule a new appraisal…", maxlength: String(MESSAGE_MAX) } });
  // Another page can start the subject and the message (the "What if" page does); it is still the
  // person who reads it, edits it and sends it.
  messageInput.value = draft ? draft.message : written.slice(0, MESSAGE_MAX);
  const error = formError();
  const submit = el("button", { class: "btn btn-primary btn--block", attrs: { type: "submit" } }, [el("span", { text: "Send request to broker" }), icon("arrow-right", { size: 20 })]);

  async function create() {
    const here = renderGuard();
    error.textContent = "";
    const subject = subjectInput.value.trim();
    const message = messageInput.value.trim();
    const v = validateRequest({ subject, message });
    if (!v.ok) { error.textContent = v.error; return; }
    const done = setButtonBusy(submit, "Sending…");
    const res = await addEnhancementRequest({ subject, message, policyId: ctx.policyId, assetId: ctx.assetId, entityId: ctx.entityId, context: ctx.label || null, epoch });
    if (authEpoch() !== epoch) return;
    if (!res.ok) {
      error.textContent = res.error || "Could not send your request. Please try again.";
      tellIfLeft(here, epoch, `Your request was not sent. ${res.error || "Please try again."}`);
      done();
      return;
    }
    // Best-effort email to broker + client; the request is already saved.
    await notifyEnhancement(res.id, "requested");
    saved(here, epoch, "#/keep/requests", "Sent to your broker.");
  }

  const form = el("form", {}, [
    el("h1", { class: "k-h1", text: "Request a policy enhancement" }),
    el("p", { class: "k-sub", text: "Tell your broker what you'd like to add or change. They review every request, and you can follow each step under My requests." }),
    found ? el("div", { class: "k-reqctx" }, [
      el("span", { class: `k-cic k-cic--${found.policy.cic}` }, [icon(found.policy.icon, { size: 22 })]),
      el("div", {}, [
        el("div", { class: "k-reqctx__t", text: found.policy.line }),
        el("div", { class: "k-reqctx__s", text: `${found.asset.name}${found.policy.carrier ? ` · ${found.policy.carrier}` : ""}` }),
      ]),
    ]) : about ? el("div", { class: "k-reqctx" }, [
      cic(about.asset),
      el("div", {}, [
        el("div", { class: "k-reqctx__t", text: about.asset.name }),
        el("div", { class: "k-reqctx__s", text: about.entity ? about.entity.name : "" }),
      ]),
    ]) : null,
    field("Subject", subjectInput),
    field("What would you like to change?", messageInput),
    submit, error,
    el("p", { class: "k-setnote" }, [icon("lock", { size: 14 }), el("span", { text: " This sends a request only — your broker confirms what's available and binds any change." })]),
  ]);
  form.addEventListener("submit", (e) => { e.preventDefault(); create(); });

  mount(page("requests", [found ? backLink(`#/keep/policy/${found.policy.id}`, found.policy.line)
    : about ? backLink(`#/keep/asset/${about.asset.id}`, about.asset.name) : backLink("#/keep", "home"), form], { read: true }));
}

// The client's enhancement requests, newest first, with live status. Staff act on
// them from the Broker desk's pipeline (js/desk/views/pipeline.js).
export async function renderKeepRequests() {
  const current = renderGuard();
  const read = () => Promise.all([loadRequests(), loadRequestMessages()]);
  let [{ ok, requests }, messages] = await read();
  if (!current()) return;
  const replies = (r) => {
    if (!messages) return "Open the messages";
    const n = messages.filter((m) => m.requestId === r.id).length;
    return n ? `${n} ${n === 1 ? "message" : "messages"}` : "Write a message";
  };

  const when = (days) => days == null ? "" : (days === 0 ? "Today" : days === -1 ? "Yesterday" : `${Math.abs(days)} days ago`);

  function card(r) {
    const info = stageInfo(r.status, r.kind);
    return el("div", { class: "k-reqcard" }, [
      el("h2", { class: "k-reqcard__subj" }, [ilink(`#/keep/conversation/${r.id}`, r.subject)]),
      r.context ? el("div", { class: "k-reqcard__ctx", text: r.context }) : null,
      requestStepper(r.status, r.kind),
      el("div", { class: "k-reqcard__stage" }, [icon(info.declined ? "alert" : info.terminal ? "check" : "spark", { size: 14 }), el("span", { text: info.wait })]),
      el("p", { class: "k-reqcard__msg", text: r.message }),
      el("div", { class: "k-reqcard__foot" }, [
        el("span", { class: "k-reqcard__when", text: when(r.createdInDays) }),
        el("a", { class: "k-ilink", attrs: { href: `#/keep/conversation/${r.id}` }, text: replies(r) }),
      ]),
    ]);
  }

  const list = el("div");
  const draw = () => list.replaceChildren(!ok ? failedBox("Your requests", renderKeepRequests)
    : requests.length ? el("div", { class: "k-reqlist" }, requests.map(card))
      : el("div", { class: "k-empty", text: "No requests yet. Use “New request” or the home prompt to ask your broker for a coverage change." }));
  draw();

  const view = page("requests", [
    backLink("#/keep", "home"),
    el("div", { class: "k-reqhead" }, [
      el("div", {}, [
        el("h1", { class: "k-h1", text: "My requests" }),
        el("p", { class: "k-sub", text: "What you've asked your broker for, and where each one stands." }),
      ]),
      el("div", { class: "k-headacts" }, [
        el("a", { class: "btn btn-secondary", attrs: { href: "#/keep/changed" }, text: "Something changed" }),
        el("a", { class: "btn btn-primary", attrs: { href: "#/keep/request" } }, [icon("plus", { size: 18 }), el("span", { text: "New request" })]),
      ]),
    ]),
    el("div", { class: "k-headacts k-reqacts" }, claimAndProofButtons()),
    list,
  ], { read: true });
  mount(view);
  // Only the list is drawn again, so the page stays where it was scrolled to, and a
  // reading that fails leaves what is on screen.
  keepLive(newestOnly(read, ([got, said]) => {
    if (!current() || !got.ok) return;
    ({ ok, requests } = got);
    messages = said || messages;
    draw();
  }));
}

