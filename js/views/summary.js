// summary.js — the lead summary (rebuilt). Reads the profile produced by qualify,
// computes prioritized needs from the broker-editable rules, frames them as
// Essential vs Recommended with the rationale shown, and offers to send them to
// a broker.
// Explicitly a summary for a broker — never a quote or bound policy.

import { el, mount } from "../dom.js";
import { timeLimit } from "../wait.js";
import { icon, iconBadge, coverageIcon } from "../icons.js";
import { enhance, prefersReduced } from "../motion.js";
import { computeNeeds } from "../rules.js";
import { leadRow, contactProblem, CONTACT_LIMITS } from "../lead.js";
import { getProfile, isSubmitted, markSubmitted, hasProfile } from "../store.js";
import { getCoverage, getQuestionnaire, getRules, findTopic } from "../content.js";
import { sectionHead, ctaLink, eyebrow } from "../components/ui.js";

export async function renderSummary(alive) {
  if (!hasProfile()) return renderEmpty();

  const profile = getProfile();
  const [settings, coverage, questionnaire] = await Promise.all([getRules(), getCoverage(), getQuestionnaire()]);
  if (!alive()) return;
  const needs = computeNeeds(profile, settings);

  const essential = needs.filter((n) => n.priority === "high");
  const recommended = needs.filter((n) => n.priority !== "high");

  const share = shareCard(profile, needs, questionnaire.contactStep);
  const toShare = el("button", { class: "legacy-btn legacy-btn-primary", text: "Send to a broker", attrs: { type: "button" }, on: { click: () => {
    share.scrollIntoView({ block: "start", behavior: prefersReduced() ? "auto" : "smooth" });
    share.querySelector("h2").focus({ preventScroll: true });
  } } });

  const view = el("div", {}, [
    el("section", { class: "band band--tint band--tight" }, [
      el("div", { class: "container summary-head reveal" }, [
        eyebrow("Your coverage summary", "spark"),
        el("h1", { class: "display display-4xl u-mt-sm", text: "Here's what to protect" }),
        el("p", { class: "disclaimer u-mt-md" }, [
          el("strong", { text: "This is a summary, not a quote. " }),
          el("span", { text:
            "It highlights coverage worth discussing — there's no price, policy, or " +
            "obligation here. It stays on this page unless you send it." }),
        ]),
        el("div", { class: "btn-row u-mt-md" }, [
          toShare,
          ctaLink("Change my answers", "#/qualify?edit=1", { variant: "legacy-btn-secondary", noArrow: true }),
        ]),
      ]),
    ]),
    el("div", { class: "container summary-body" }, [
      needs.length
        ? el("div", {}, [
            needsGroup("Essential coverage", "The protection that matters most for your situation.", essential, coverage),
            needsGroup("Worth considering", "Coverage that may close gaps as your situation grows.", recommended, coverage),
          ])
        : noNeeds(),
      share,
      el("p", { class: "summary-back" }, [el("a", { attrs: { href: "#/" }, text: "Back to the coverage guide" })]),
    ]),
  ]);

  mount(view);
  enhance();
}

function needsGroup(title, blurb, items, coverage) {
  if (!items.length) return null;
  return el("section", { class: "needs-group" }, [
    sectionHead({ title, lede: blurb }),
    el("div", { class: "needs reveal-stagger" }, items.map((n) => needCard(n, coverage))),
  ]);
}

function needCard(n, coverage) {
  const found = findTopic(coverage, n.id);
  return el("article", { class: `need priority-${n.priority}` }, [
    el("div", { class: "need__head" }, [
      iconBadge(coverageIcon(n.id)),
      el("h3", { class: "need__title", text: n.title }),
      el("span", { class: `legacy-tag tag-${n.priority}`, text: n.priority === "high" ? "Essential" : "Recommended" }),
    ]),
    el("p", { class: "why", text: n.why }),
    found ? el("a", { class: "need__link", attrs: { href: `#/coverage/${n.id}` } }, [
      el("span", { text: `Learn about ${found.topic.title.toLowerCase()}` }), icon("arrow-right", { size: 16 }),
    ]) : null,
  ]);
}

function noNeeds() {
  return el("section", { class: "needs-group" }, [
    el("article", { class: "need priority-medium" }, [
      el("h3", { class: "need__title", text: "Your essentials look covered" }),
      el("p", { class: "why", text: "Based on your answers we didn't flag a major gap — but a broker can confirm and tailor limits to your situation." }),
    ]),
  ]);
}

// Sending the list to a broker is the visitor's choice, made after seeing it.
// Nothing leaves the page until this form is sent.
function shareCard(profile, needs, contact) {
  const host = el("div", { class: "share__body" });
  const card = el("section", { class: "share", attrs: { "aria-labelledby": "share-h" } }, [
    el("h2", { class: "share__h", text: contact.question, attrs: { id: "share-h", tabindex: "-1" } }),
    el("p", { class: "share__sub", text: contact.hint }),
    host,
  ]);
  if (isSubmitted()) { host.appendChild(submittedNote()); return card; }

  const inputs = {};
  const error = el("p", { class: "error", attrs: { role: "alert" } });
  const btn = el("button", { class: "legacy-btn legacy-btn-primary btn-lg", attrs: { type: "submit" } }, [
    el("span", { text: "Send to a broker" }), icon("arrow-right", { size: 20 }),
  ]);
  const form = el("form", { class: "contact-form", attrs: { novalidate: "novalidate" } }, [
    ...contact.fields.map((f) => {
      const input = inputs[f.id] = el("input", {
        attrs: {
          id: `contact-${f.id}`, name: f.id, type: f.type,
          autocomplete: f.id === "phone" ? "tel" : f.id,
          ...(CONTACT_LIMITS[f.id] ? { maxlength: String(CONTACT_LIMITS[f.id]) } : {}),
          ...(f.required ? { required: "required" } : {}),
        },
      });
      return el("label", { class: "legacy-field" }, [el("span", { class: "field-label", text: f.label }), input]);
    }),
    // Honeypot — visually hidden; real users never fill it.
    el("div", { class: "hp-field", attrs: { "aria-hidden": "true" } }, [
      el("label", { text: "Company website" }),
      el("input", { attrs: { id: "contact-website", name: "website", type: "text", tabindex: "-1", autocomplete: "off" } }),
    ]),
    error,
    btn,
  ]);

  let newest = 0;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (form.querySelector("#contact-website").value) return; // silently drop bots
    const typed = Object.fromEntries(Object.entries(inputs).map(([id, input]) => [id, input.value.trim()]));
    error.textContent = contactProblem(typed);
    if (error.textContent) return;
    const label = btn.querySelector("span");
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    label.textContent = "Sending…";
    const press = ++newest;
    const ready = (text) => { btn.disabled = false; btn.removeAttribute("aria-busy"); label.textContent = text; };
    const stop = timeLimit(() => {
      error.textContent = "No answer came, so your list may already have been sent. You can send it again: at worst your broker gets it twice.";
      ready("Send again");
    });
    try {
      const { submitLead } = await import("../supabase.js");
      await submitLead(leadRow({ ...profile, needs, contact: typed }));
      markSubmitted();
      form.replaceWith(submittedNote());
    } catch (err) {
      console.error("submitLead failed:", err);
      if (press !== newest) return; // sent again since: that press has the say
      error.textContent = "We couldn't send your list just now. Nothing you typed is lost, so please try again.";
      ready("Try again");
    } finally { stop(); }
  });
  host.appendChild(form);
  return card;
}

function submittedNote() {
  return el("p", { class: "submit-ok", attrs: { role: "status" } }, [
    icon("check", { size: 18 }),
    el("span", { text: "Sent to a broker. They'll be in touch." }),
  ]);
}

function renderEmpty() {
  mount(el("div", { class: "placeholder" }, [
    iconBadge("clipboard", { lg: true }),
    el("h1", { class: "placeholder__title", text: "No summary yet" }),
    el("p", { text: "Answer a few quick questions and we'll build your personalized coverage summary here." }),
    el("div", { class: "btn-row is-center" }, [
      ctaLink("Find what coverage I need", "#/qualify", { variant: "legacy-btn-primary" }),
    ]),
  ]));
}
