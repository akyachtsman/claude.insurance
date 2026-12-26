// desk/views/settings.js — the person's own details, and for a broker the model
// that answers clients on the Help desk.
import { el } from "../../dom.js";
import { icon } from "../../icons.js";
import { getHelpModel, getUser, setHelpModel } from "../../supabase.js";
import { HELP_MODEL_CHOICES, PRICES_AS_AT, helpModelLabel, priceLine } from "../../keep/logic/help-model.js";
import { secondStepCard } from "../../keep/views/second-step.js";
import { deskPage, facts, section } from "./shell.js";

export function renderSettings() {
  const user = getUser();
  deskPage({ active: "settings", title: "Settings" }, [
    section("You", facts([["Name", user.name], ["Email", user.email], ["Role", user.role === "underwriter" ? "Underwriter" : "Broker"]])),
    secondStepCard(),
    user.role === "broker" ? section("What clients see", [
      el("p", { text: "Choose which coverage rows appear on a client's car or home page. One list serves every client, with a California panel and a Florida panel." }),
      el("a", { class: "btn", attrs: { href: "#/desk/client-list" }, text: "Open the coverage checklist" }),
    ]) : null,
    helpTierCard(),
  ]);
}

// ── The Help desk model tier — BROKER ONLY ───────────────────────────────────
// Moved here from the client portal's Security page, where only a broker saw it.
//
// ⚠️ THE ROLE CHECK HERE DECIDES WHAT TO RENDER, NOT WHO MAY WRITE. The
// boundary is `hs_broker_select` / `hs_broker_update` in the database, keyed on
// the caller's own `profiles.role`: a client's read returns zero rows and their
// write matches none. Deleting this function would hide the control and change
// nothing about who can move the tier. CLAUDE.md's standing lesson — a UI gate
// is never the gate — is why that is stated rather than assumed.
//
// ⚠️ AND IT MAKES NO CLAIM THAT A SAVE HAS TAKEN EFFECT, which is the one thing
// it would be easy and wrong to say. FR-17 renders every Help-desk failure as
// one quiet notice, so "saved" proves the ROW moved and nothing more: if the
// deployed function predates the change that reads this row, the switch saves
// and the answers do not move. The note below therefore points at the only
// honest proof — ask a question on the Help desk, whose answer names the model that
// produced it.
function helpTierCard() {
  if ((getUser()?.role || "") !== "broker") return null;

  const status = el("p", { class: "k-tier__status", attrs: { role: "status", "aria-live": "polite" }, text: "Reading the current tier…" });
  const opts = el("div", { class: "k-tier__opts", attrs: { role: "radiogroup", "aria-label": "Help desk model" } });

  // `null` until the read lands, and NOT the default: showing a broker "Opus"
  // before anyone knows what is stored is the three-outcomes defect `getHelpModel`
  // exists to avoid. Nothing is checked while this is null.
  let current = null;
  let busy = false;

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
      if (busy || current === null) btn.setAttribute("disabled", "disabled");
      else btn.removeAttribute("disabled");
    }
  }

  async function choose(id) {
    if (busy || id === current) return;
    const previous = current;
    busy = true;
    current = id;                                  // optimistic, reverted below
    paint();
    status.textContent = `Switching to ${helpModelLabel(id)}…`;
    const res = await setHelpModel(id);
    busy = false;
    if (!res.ok) {
      // ⚠️ REVERT. Leaving the clicked tier selected after a failed write is the
      // "appears to work" failure in its smallest form: the screen would say
      // Haiku while the row says Opus.
      current = previous;
      paint();
      status.textContent = `Could not switch tier — ${res.error || "the write was refused."} The stored tier is unchanged.`;
      return;
    }
    current = res.model;
    paint();
    status.textContent = `${helpModelLabel(res.model)} is now the stored tier. The next Help desk answer a client gets will name it.`;
  }

  // ⚠️ PAINTED ONCE BEFORE THE READ, and that is not cosmetic. Without it
  // `paint()` never ran until the read landed, so `current`'s initial value was
  // unobservable — a mutation setting it to a real tier instead of `null`
  // SURVIVED every assertion, because no button had been given `is-on` yet. The
  // `disabled` attribute in each option's `attrs` was doing the work, and the
  // `current === null` branch inside `paint()` was unreachable belt. Now the
  // unread state is rendered BY the guard, so the guard is what holds it, and
  // the mutation is caught.
  paint();

  getHelpModel().then((res) => {
    if (!res.ok) {
      // Honest, and deliberately leaves every option unchecked: a broker who
      // cannot read the tier must not be shown a guess as the current state.
      status.textContent = `Could not read the current tier — ${res.error || "the read was refused."} Nothing has been changed.`;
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
      ? `${label} is the stored tier.`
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

