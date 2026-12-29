// qualify.js — guided questionnaire.
// One step at a time, branching, auto-advancing choices, inline glossary, progress
// + back, the list growing beside the questions, and an "assembling your needs"
// transition into the summary. No contact details are asked for here: the summary
// shows the result first and offers to send it to a broker.

import { el, mount } from "../dom.js";
import { go, previousRoute } from "../main.js";
import { icon, iconBadge, coverageIcon } from "../icons.js";
import { enhance, prefersReduced } from "../motion.js";
import { getQuestionnaire } from "../content.js";
import { setProfile, getProfile } from "../store.js";
import { computeNeeds, domainsOf } from "../rules.js";
import { progress } from "../components/progress.js";
import { withGlossary } from "../components/glossary.js";
import { eyebrow } from "../components/ui.js";

export async function renderQualify(params, alive) {
  const data = await getQuestionnaire();
  if (!alive()) return;
  const glossary = data.glossary || {};

  // The database client is most of the download, and only the last step needs it.
  const settingsReady = import("../supabase.js").then((m) => m.fetchRules());
  settingsReady.catch(() => {});   // handled where it is read
  // "Change my answers" on the summary comes back with the answers still chosen.
  const kept = params && params.get("edit") ? getProfile() : null;
  const known = (d) => domainsOf(d).length > 0;
  const presetDomain = kept ? kept.domain : params && params.get("domain");
  // Flow state lives in this closure; a fresh navigation starts over.
  const state = {
    domain: known(presetDomain) ? presetDomain : null,
    // Derived from the VALIDATED domain, not the raw param. `?domain=business`
    // (a plausible hand-edit — the branch label reads "For my business") left
    // domain null while locked stayed true, so Back on question 1 skipped both
    // earlier arms and navigated to `#/null`, ejecting the user to the marketing
    // page instead of returning to "Who are we protecting?".
    locked: known(presetDomain),
    stepIndex: 0,
    answers: kept ? { ...kept.answers } : {},
    shown: new Set(),   // what the list held at the last step, to mark what is new
  };

  function steps() {
    return domainsOf(state.domain).flatMap((d) => data.branches[d].steps.map((s) => ({ ...s, part: d })));
  }
  function total() {
    return steps().length;
  }

  function render() {
    if (!state.domain) return mount(shell(branchChooser()));
    return mount(shell(stepView(steps()[state.stepIndex]), soFar()));
  }

  // Outer chrome shared by every step.
  function shell(inner, beside) {
    const view = el("div", { class: `qualify${beside ? " qualify--split" : ""}` }, [
      el("div", { class: "qualify__inner reveal" }, [inner]),
      beside,
    ]);
    queueMicrotask(() => enhance());
    return view;
  }

  // ── Branch chooser ──────────────────────────────────────────────────────
  function branchChooser() {
    return el("div", {}, [
      eyebrow("Find what you need", "clipboard"),
      el("h1", { class: "qualify__q", text: "Who are we protecting?" }),
      el("p", { class: "qualify__hint", text: "Pick a starting point. It's anonymous, takes a few minutes, and ends with a summary — not a quote." }),
      el("div", { class: "choices" },
        [["residential", data.branches.residential.label, "home"], ["commercial", data.branches.commercial.label, "briefcase"], ["both", data.bothLabel, "umbrella"]].map(([id, label, iconName]) =>
          choiceButton(label, iconName, () => {
            state.domain = id;
            // Only what the chosen questions ask travels with the result.
            const asked = new Set(domainsOf(id).flatMap((d) => data.branches[d].steps.map((s) => s.id)));
            state.answers = Object.fromEntries(Object.entries(state.answers).filter(([k]) => asked.has(k)));
            state.stepIndex = 0;
            render();
          })
        )
      ),
    ]);
  }

  // ── A single question step ──────────────────────────────────────────────
  function stepView(step) {
    const selected = state.answers[step.id] && state.answers[step.id].value;
    return el("div", {}, [
      progress({
        current: state.stepIndex + 1,
        total: total(),
        onBack: () => goBack(),
      }),
      state.domain === "both" ? eyebrow(step.part === "residential" ? "Your household" : "Your business", step.part === "residential" ? "home" : "briefcase") : null,
      el("h1", { class: "qualify__q" }, [withGlossary(step.question, glossary)]),
      step.hint ? el("p", { class: "qualify__hint" }, [withGlossary(step.hint, glossary)]) : null,
      el("div", { class: "choices" },
        step.options.map((opt) =>
          choiceButton(opt.label, null, () => selectOption(step, opt), selected === opt.value)
        )
      ),
    ]);
  }

  function selectOption(step, opt) {
    const answer = { value: opt.value };
    if (typeof opt.amount === "number") answer.amount = opt.amount;
    if (opt.professional) answer.professional = true;
    state.answers[step.id] = answer;
    state.stepIndex += 1;
    if (state.stepIndex < total()) return render();
    setProfile(state.domain, state.answers);
    transitionToSummary();
  }

  function goBack() {
    if (state.stepIndex > 0) {
      state.stepIndex -= 1;
    } else if (!state.locked) {
      state.domain = null; // back to the branch chooser
    } else {
      // Locked flow (entered from a coverage page): return to the page the user
      // actually came from, falling back to the section index on a deep link.
      const prev = previousRoute();
      go(prev && prev !== location.hash ? prev : state.domain === "both" ? "#/" : `#/${state.domain}`);
      return;
    }
    render();
  }

  // ── The list so far ─────────────────────────────────────────────────────
  // The same rules as the summary, run on the answers given up to now, so each
  // answer shows what it changed. It waits for the broker's settings rather than
  // guess at the thresholds, and is left out until they arrive.
  function soFar() {
    const box = el("aside", { class: "sofar", attrs: { "aria-labelledby": "sofar-h" } }, [
      el("h2", { class: "sofar__h", text: "Your list so far", attrs: { id: "sofar-h" } }),
      el("div", { attrs: { "aria-live": "polite" } }),
    ]);
    const list = box.lastChild;
    settingsReady.then((settings) => {
      const needs = computeNeeds({ domain: state.domain, answers: state.answers }, settings);
      if (!needs.length) { list.appendChild(el("p", { class: "sofar__none", text: "Nothing yet. It fills in as you answer." })); return; }
      list.appendChild(el("ul", { class: "sofar__list" }, needs.map((n) =>
        el("li", { class: state.shown.has(n.id) ? "" : "is-new" }, [icon(coverageIcon(n.id), { size: 18 }), el("span", { text: n.title })]))));
      state.shown = new Set(needs.map((n) => n.id));
    }, () => box.remove());
    return box;
  }

  // ── "Assembling your needs" transition ──────────────────────────────────
  function transitionToSummary() {
    mount(el("div", { class: "qualify" }, [
      el("div", { class: "assembling" }, [
        iconBadge("spark", { lg: true, class: "icon-badge--ring" }),
        el("h1", { class: "assembling__title", text: "Assembling your coverage needs…" }),
        el("p", { class: "assembling__sub", text: "Matching your answers against what fits your situation." }),
        el("div", { class: "assembling__bar" }, [el("div", { class: "assembling__bar-fill" })]),
      ]),
    ]));
    const delay = prefersReduced() ? 0 : 900;
    setTimeout(() => { if (alive()) go("#/summary"); }, delay);
  }

  render();
}

// A reusable .choice button (auto-advancing).
function choiceButton(label, iconName, onClick, selected) {
  return el("button", {
    class: `choice${selected ? " selected" : ""}`,
    attrs: { type: "button" },
    on: { click: onClick },
  }, [
    iconName ? iconBadge(iconName) : null,
    el("span", { class: "choice__label", text: label }),
    icon("arrow-right", { size: 18, class: "choice__arrow" }),
  ]);
}
