// keep/views/policies-view.js — the Policies & requests domain of the Keep portal.
// The policy detail page, the "request a coverage change" form, and the My
// requests list (lifecycle: requested → broker review → underwriting →
// approved/declined). Extracted from views/keep.js; hangs in the shared chrome
// from shell.js. Public: renderKeepPolicy / renderKeepRequest / renderKeepRequests.
import { el, mount } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import { ASSET_META } from "../logic/asset-meta.js";
import { policyKind, reminderInfo, formatPremium, statusText } from "../logic/policies.js";
import { awaitingRenewal } from "../logic/analysis.js";
import { requestFor, reviewEntities } from "../logic/standards.js";
import { validateRequest, statusDisplay, defaultSubject, stageInfo, nextStage } from "../logic/requests.js";
import { fetchRules, findAsset, findPolicy, getEntities, getUser, getPrefs, addEnhancementRequest, loadEnhancementRequests, notifyEnhancement, approveEnhancement, advanceRequest } from "../../supabase.js";
import { cic, page, renderGuard, backLink, dateFromDays, expiryBadge, docItem, activeSchedule, requestStepper, setButtonBusy, detailGroup as grp, defList as pg, field, formError, ilink, noticePanel } from "./shell.js";

export function renderKeepPolicy(params, id) {
  const found = findPolicy(id);
  // Unknown policy id (a stale or shared link, or a policy the broker removed)
  // → the policies list. This line used to call renderKeepEntityList(), which is
  // NOT imported here: it was copy-pasted from views/keep.js during the domain
  // split and kept the original module's target without its import, so every
  // miss threw a ReferenceError and degraded to the generic error page.
  if (!found) return go("#/keep/insurance");
  const { entity, asset, policy } = found;
  const kind = policyKind(policy);
  // Every branch that is not "ok"/"warn" reports absent or non-affirmative data
  // as such, and never "Active". `ended` shows the recorded status verbatim —
  // this app does not own that vocabulary. (Before 2026-10-14 `policyKind` saw
  // only the renewal date, so a cancelled policy read "Active" here.)
  const statusLabel = kind === "nostatus" ? "Status not on file"
    : (kind === "ended" || kind === "unknown") ? statusText(policy.status)
    : kind === "pending" ? "Cover not started"
    : kind == null ? "Renewal date not on file"
    : kind === "exp" ? (Number(policy.renewalInDays) === 0 ? "Due today" : "Lapsed")
    : (kind === "warn" ? "Expiring soon" : "Active");
  const rinfo = reminderInfo(policy.renewalInDays, activeSchedule());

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
  const notices = [];
  if (awaitingRenewal(policy)) {
    notices.push(noticePanel("gap", "Confirm that this policy renewed",
      "It is set to renew automatically and its renewal date has come, but the new dates are not on file.",
      [el("div", { class: "k-notice__act" }, [ask("Ask my broker")])]));
  } else if (kind === "exp" || kind === "ended") {
    const today = kind === "exp" && Number(policy.renewalInDays) === 0;
    notices.push(noticePanel("out", today ? "This policy is due today" : "This policy is no longer in force",
      today ? "Ask your broker to confirm the renewal." : `It doesn't protect ${asset.name} until it is renewed or replaced.`,
      [el("div", { class: "k-notice__act" }, [ask("Ask to renew")])]));
  }
  if (low.length) {
    notices.push(noticePanel("gap", `${low.length} limit${low.length === 1 ? " is" : "s are"} lower than recommended`,
      "A claim above the limit is yours to pay.", low.map((c) => el("div", { class: "k-crow" }, [
        el("div", { class: "k-crow__main" }, [
          el("h3", { class: "k-crow__name", text: c.label }),
          el("p", { class: "k-crow__why", text: `${c.limit} on this policy, ${c.recommended} recommended` }),
        ]),
        ask("Request a higher limit"),
      ]))));
  }

  const main = [];
  const covInner = el("div", {}, [covt]);
  if (policy.endorsements && policy.endorsements.length) covInner.append(subhead("spark", "Endorsements / riders"), chips(policy.endorsements));
  main.push(grp("shield", "Coverages & limits", covInner));
  if (policy.deductibles && policy.deductibles.length) main.push(grp("flood", "Deductibles", pg(policy.deductibles)));

  const sched = activeSchedule();
  const reminderText = (getPrefs().email && sched.length)
    ? ` Renewal reminders: ${sched.join(", ")} days before ${dateFromDays(policy.renewalInDays)}` + (rinfo.next ? ` · next at ${rinfo.next} days` : " · none upcoming")
    : " Renewal reminders are off — turn them on in Settings.";
  main.push(grp("doc", "Documents & history", el("div", {}, [
    el("div", { class: "k-doclist" }, (policy.documents || []).map((d) => docItem(d, null, [policy.line, asset.name, policy.number ? `Policy ${policy.number}` : ""]))),
    el("p", { class: "k-note" }, [el("b", { text: "Claims history: " }), el("span", { text: policy.claims || "None" })]),
    el("p", { class: "k-note" }, [icon("bell", { size: 14 }), el("span", { text: reminderText })]),
  ])));

  const facts = [grp("clipboard", "Policy", pg([
    ["Policy number", policy.number], ["Policy form", policy.form], ["Status", statusLabel],
    ["Effective", dateFromDays(policy.effectiveInDays)], ["Expires / renews", dateFromDays(policy.renewalInDays)], ["Auto-renew", policy.autoRenew ? "On" : "Off"],
    ["Named insured", policy.namedInsured], ["Agent of record", policy.agent], ["Agent contact", policy.agentContact],
  ]))];
  const billInner = el("div", {}, [pg([["Annual premium", formatPremium(policy)], ["Payment plan", policy.paymentPlan], ["Billing status", policy.billingStatus]])]);
  if (policy.discounts && policy.discounts.length) billInner.append(subhead("spark", "Discounts applied"), chips(policy.discounts));
  facts.push(grp("briefcase", "Premium & billing", billInner));
  if (policy.details && policy.details.length) {
    facts.push(grp(ASSET_META[asset.type] ? ASSET_META[asset.type].icon : "home", "Insured item", pg(policy.details)));
  }
  if (policy.interests && policy.interests.length) facts.push(grp("handshake", "Mortgagee & interests", pg(policy.interests)));

  mount(page("insurance", [
    backLink("#/keep/insurance", "policies"),
    el("div", { class: "k-phead" }, [
      el("span", { class: `k-cic k-cic--${policy.cic}` }, [icon(policy.icon, { size: 30 })]),
      el("div", { class: "k-phead__t" }, [
        el("h1", { text: policy.line }),
        // carrier/naic/number are all nullable text, and a template literal
        // stringifies null — this read "NAIC null".
        el("div", { class: "sub", text: [policy.carrier, policy.naic ? `NAIC ${policy.naic}` : null].filter(Boolean).join(" · ") || "—" }),
        el("div", { class: "sub" }, [
          el("span", { text: "Covers " }), ilink(`#/keep/asset/${asset.id}`, asset.name),
          el("span", { text: " · owned by " }), ilink(`#/keep/entity/${entity.id}`, entity.name),
        ]),
      ]),
      expiryBadge(policy),
      el("a", { class: "btn btn-primary", attrs: { href: `#/keep/request/${policy.id}` } }, [icon("spark", { size: 18 }), el("span", { text: "Request enhancement" })]),
    ]),
    ...notices,
    el("div", { class: "k-two" }, [el("div", {}, main), el("div", {}, facts)]),
    el("p", { class: "k-maint" }, [icon("lock", { size: 16 }), el("span", { text: `Maintained by your broker (${policy.agent}) · encrypted & private` })]),
  ]));
}

// Request a policy enhancement. Optional policyId pre-fills the context from a
// specific policy (the "Modify" button on a policy page); without it, it's a
// general request (e.g. from the home smart prompt). `?asset=<id>` starts it from
// an asset, and `&cover=<finding id>` writes the words from that asset's
// coverage review; ids that match nothing give the plain form.
export async function renderKeepRequest(policyId, params) {
  const found = policyId ? findPolicy(policyId) : null;
  const about = !found && params && params.get("asset") ? findAsset(params.get("asset")) : null;
  let draft = null;
  if (about) {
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

  const subjectInput = el("input", { attrs: { type: "text", value: draft ? draft.subject : defaultSubject(ctx.line), maxlength: "200" } });
  const messageInput = el("textarea", { attrs: { rows: "5", placeholder: "Describe the change you'd like — e.g. raise liability to $500K, add flood coverage, schedule a new appraisal…", maxlength: "4000" } });
  if (draft) messageInput.value = draft.message;
  const error = formError();
  const submit = el("button", { class: "btn btn-primary btn--block", attrs: { type: "submit" } }, [el("span", { text: "Send request to broker" }), icon("arrow-right", { size: 20 })]);

  async function create() {
    error.textContent = "";
    const subject = subjectInput.value.trim();
    const message = messageInput.value.trim();
    const v = validateRequest({ subject, message });
    if (!v.ok) { error.textContent = v.error; return; }
    const done = setButtonBusy(submit, "Sending…");
    const res = await addEnhancementRequest({ subject, message, policyId: ctx.policyId, assetId: ctx.assetId, entityId: ctx.entityId, context: ctx.label || null });
    if (!res.ok) {
      error.textContent = res.error || "Could not send your request. Please try again.";
      done();
      return;
    }
    // Best-effort email to broker + client; the request is already saved.
    await notifyEnhancement(res.id, "requested");
    go("#/keep/requests");
  }

  const form = el("form", {}, [
    el("h1", { class: "k-h1", text: "Request a policy enhancement" }),
    el("p", { class: "k-sub", text: "Tell your broker what you'd like to add or change. They review every request and give final approval — you'll be emailed at each step." }),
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

// The client's enhancement requests, newest first, with live status. Brokers
// additionally see an Approve control on pending requests.
export async function renderKeepRequests() {
  const current = renderGuard();
  const requests = await loadEnhancementRequests();
  if (!current()) return;
  const role = (getUser() && getUser().role) || "client";
  const isStaff = role === "broker" || role === "underwriter";

  const when = (days) => days == null ? "" : (days === 0 ? "Today" : days === -1 ? "Yesterday" : `${Math.abs(days)} days ago`);

  // Role-aware stage controls. Broker moves a request up to underwriting; the
  // underwriter owns the underwriting → approved/declined decision. Approve
  // routes through approveEnhancement (status flip + best-effort email).
  const NEXT_LABEL = { broker_review: "Mark received", underwriting: "Send to underwriter" };
  function stageButton(label, ic, run) {
    const b = el("button", { class: "btn btn-primary", attrs: { type: "button" } }, [el("span", { text: label }), icon(ic, { size: 16 })]);
    b.addEventListener("click", async () => { setButtonBusy(b, "Saving…"); await run(); renderKeepRequests(); });
    return b;
  }
  function declineButton(r) {
    const b = el("button", { class: "btn btn-danger", attrs: { type: "button" } }, [el("span", { text: "Decline" })]);
    b.addEventListener("click", async () => { setButtonBusy(b, "…"); await advanceRequest(r.id, "declined"); renderKeepRequests(); });
    return b;
  }
  function stageControls(r) {
    if (r.status === "approved" || r.status === "declined") return [];
    if (role === "broker" && (r.status === "requested" || r.status === "broker_review")) {
      const nx = nextStage(r.status); // broker_review | underwriting
      return [stageButton(NEXT_LABEL[nx], "arrow-right", () => advanceRequest(r.id, nx)), declineButton(r)];
    }
    if (role === "underwriter" && r.status === "underwriting") {
      return [stageButton("Approve", "check", () => approveEnhancement(r.id)), declineButton(r)];
    }
    return [];
  }

  function card(r) {
    const st = statusDisplay(r.status);
    const info = stageInfo(r.status);
    return el("div", { class: "k-reqcard" }, [
      el("div", { class: "k-reqcard__top" }, [
        el("div", { class: "k-reqcard__main" }, [
          el("div", { class: "k-reqcard__subj", text: r.subject }),
          r.context ? el("div", { class: "k-reqcard__ctx", text: r.context }) : null,
        ]),
        el("span", { class: `k-pill ${st.cls}` }, [icon(st.icon, { size: 15 }), el("span", { text: st.label })]),
      ]),
      requestStepper(r.status),
      el("div", { class: "k-reqcard__stage" }, [icon(info.declined ? "alert" : "spark", { size: 14 }), el("span", { text: info.wait })]),
      el("p", { class: "k-reqcard__msg", text: r.message }),
      el("div", { class: "k-reqcard__foot" }, [
        el("span", { class: "k-reqcard__when", text: when(r.createdInDays) }),
        ...stageControls(r),
      ]),
    ]);
  }

  const HEAD = {
    broker: { h: "Requests to action", s: "Client requests — review and send to underwriting." },
    underwriter: { h: "Underwriting queue", s: "Requests submitted for underwriting approval." },
    client: { h: "My requests", s: "Policy enhancements you've asked your broker for." },
  };
  const head = HEAD[role] || HEAD.client;
  const emptyText = isStaff ? "No requests to action right now." : "No requests yet. Use “New request” or the home prompt to ask your broker for a coverage change.";

  const view = page("requests", [
    backLink("#/keep", "home"),
    el("div", { class: "k-reqhead" }, [
      el("div", {}, [
        el("h1", { class: "k-h1", text: head.h }),
        el("p", { class: "k-sub", text: head.s }),
      ]),
      isStaff ? null : el("a", { class: "btn btn-primary", attrs: { href: "#/keep/request" } }, [icon("plus", { size: 18 }), el("span", { text: "New request" })]),
    ]),
    requests.length
      ? el("div", { class: "k-reqlist" }, requests.map(card))
      : el("div", { class: "k-empty", text: emptyText }),
  ], { read: true });
  mount(view);
}

