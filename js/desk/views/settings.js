// desk/views/settings.js — the person's own details, and for a broker the model
// that answers clients on the Help desk.
import { el } from "../../dom.js";
import { icon } from "../../icons.js";
import { getHelpModel, getUser, setHelpModel } from "../../supabase.js";
import { HELP_MODEL_CHOICES, PRICES_AS_AT, helpModelLabel, priceLine } from "../../keep/logic/help-model.js";
import { isDemoAddress } from "../../keep/logic/auth-link.js";
import { secondStepCard } from "../../keep/views/second-step.js";
import { noAnswer, timeLimit } from "../../wait.js";
import { deskPage, facts, section } from "./shell.js";

export function renderSettings() {
  const user = getUser();
  deskPage({ active: "settings", title: "Settings" }, [
    section("You", facts([["Name", user.name], ["Email", user.email], ["Role", user.role === "underwriter" ? "Underwriter" : "Broker"]])),
    secondStepCard(),
    user.role === "broker" ? section("What clients see", [
      el("p", { text: "Choose which coverage rows appear on a client's asset pages. One list serves every client, with a California panel and a Florida panel." }),
      el("a", { class: "btn", attrs: { href: "#/desk/client-list" }, text: "Open the coverage checklist" }),
    ]) : null,
    helpTierCard(),
  ]);
}

// ── The Help desk model tier — BROKER ONLY ───────────────────────────────────
// Moved here from the client portal's Security page, where only a broker saw it.
//
// The role check here decides what to render, not who may write: `hs_broker_select` and
// `hs_broker_update` in the database do that.
// It never claims a save has taken effect. A deployed function that predates this row would
// ignore it, and every Help desk failure reads the same (FR-17), so the note points at the
// only proof: ask a question, whose answer names the model.
function helpTierCard() {
  if ((getUser()?.role || "") !== "broker") return null;
  // One setting serves every brokerage, and anyone can sign in to the demo: it looks and does not choose.
  const demo = isDemoAddress(getUser().email);

  const status = el("p", { class: "k-tier__status", attrs: { role: "status", "aria-live": "polite" }, text: "Reading the current tier…" });
  const opts = el("div", { class: "k-tier__opts", attrs: { role: "radiogroup", "aria-label": "Help desk model" } });

  // `null` until the read lands, and NOT the default: nobody knows yet what is stored.
  let current = null;
  let busy = false, newest = 0, unheard = []; // the tiers sent with no answer: one of them may be stored

  const buttons = HELP_MODEL_CHOICES.map((c) => {
    const btn = el("button", {
      class: "k-tier__opt",
      attrs: { type: "button", role: "radio", "aria-checked": "false", disabled: "disabled" },
    }, [
      el("b", { text: c.label }),
      el("span", { class: "k-tier__blurb", text: c.blurb }),
      el("em", { class: "k-tier__price", text: priceLine(c) }),
    ]);
    btn.addEventListener("click", () => choose(c.id));
    return { id: c.id, btn };
  });
  for (const { btn } of buttons) opts.appendChild(btn);

  function paint() {
    for (const { id, btn } of buttons) {
      const on = current === id;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-checked", String(on));
      // Disabled while a write is in flight, and while the tier is unknown —
      // offering a choice against an unread state invites a broker to "confirm"
      // a value nobody has read.
      if (demo || busy || current === null) btn.setAttribute("disabled", "disabled");
      else btn.removeAttribute("disabled");
    }
  }

  async function choose(id) {
    if (busy || id === current) return;
    const previous = current, press = ++newest;
    busy = true;
    current = id;                                  // optimistic, reverted below
    paint();
    status.textContent = `Switching to ${helpModelLabel(id)}…`;
    // With no answer the tier stored before is marked again, so this one can be pressed again.
    const over = [previous, ...unheard];
    unheard = [...unheard, id];
    const stop = timeLimit(() => { busy = false; current = previous; paint(); status.textContent = noAnswer("Saving…"); });
    const res = await setHelpModel(id, over);
    stop();
    if (press !== newest) return; // pressed again since: that press has the say
    busy = false;
    if (!res.unsure) unheard = [];
    if (res.stored) {
      current = res.stored;
      paint();
      status.textContent = `Someone else chose ${helpModelLabel(res.stored)} since you opened this page, so nothing was changed. Choose again if you want another.`;
      return;
    }
    if (!res.ok) {
      // ⚠️ REVERT. Leaving the clicked tier selected after a failed write is the
      // "appears to work" failure in its smallest form: the screen would say
      // Haiku while the row says Opus.
      current = previous;
      paint();
      status.textContent = res.unsure ? "Could not switch tier — no answer came, so it may have been saved all the same. Choose it again to be sure."
        : `Could not switch tier — ${res.error || "it was not saved."} The stored tier is unchanged.`;
      return;
    }
    current = res.model;
    paint();
    status.textContent = `${helpModelLabel(res.model)} is now the stored tier. The next Help desk answer a client gets will name it.`;
  }

  // Painted once before the read, so the unread state is drawn by the same code.
  paint();

  getHelpModel().then((res) => {
    if (!res.ok) {
      // Honest, and deliberately leaves every option unchecked: a broker who
      // cannot read the tier must not be shown a guess as the current state.
      status.textContent = `Could not read the current tier — ${res.error || "the read failed."} Nothing has been changed.`;
      return;
    }
    if (!res.model) {
      status.textContent = "No tier is stored, so the desk is using its built-in default. Pick one to store it.";
      // The table is readable and empty — a legitimate state, and a broker can
      // write into it, so the options are enabled with nothing checked.
      current = "";
      paint();
      return;
    }
    current = res.model;
    paint();
    const label = helpModelLabel(res.model);
    // An unrecognised stored value is possible only if the CHECK constraint was
    // changed or the row was written as `postgres`; say what is there rather
    // than silently rounding it to a tier that is not stored.
    status.textContent = label
      ? `${label} is the stored tier.${demo ? " The demo can't change it." : ""}`
      : `The stored tier is "${res.model}", which this version does not recognise. The desk will fall back to its default.`;
  });

  return el("div", { class: "k-tier d-tier" }, [
    el("div", { class: "k-tier__hd" }, [
      el("span", { class: "k-cic" }, [icon("spark", { size: 26 })]),
      el("div", {}, [
        el("h2", { text: "Help desk model" }),
        el("p", { text: "Which Claude model answers clients on the Help desk. Higher tiers reason better on nuanced questions; lower tiers cost far less per answer." }),
      ]),
    ]),
    opts,
    status,
    el("p", { class: "k-tier__fine" }, [
      el("span", { text: `List prices as at ${PRICES_AS_AT}; check the Anthropic Console for current rates. ` }),
      el("span", { text: "The desk reads this when a client asks a question — there is nothing to deploy. To confirm a change is in use, ask a question from a client login: every answer names the model that produced it." }),
    ]),
  ]);
}

