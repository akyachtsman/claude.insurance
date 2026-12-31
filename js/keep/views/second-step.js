// keep/views/second-step.js — two-step sign-in with an authenticator app: the code
// asked for at log in, and turning it on or off on the Security page.

import { el } from "../../dom.js";
import { icon } from "../../icons.js";
import { getUser, secondStepFactor, enterCode, startSecondStep, cancelSecondStep, refreshData, removeSecondStep, signOut } from "../../supabase.js";
import { isDemoAddress } from "../logic/auth-link.js";
import { formDialog, dialogField } from "./dialogs.js";
import { authPage, submitButton } from "./access.js";
import { field, formError, loadingText, renderGuard, setButtonBusy, whileBusy } from "./shell.js";

const codeInput = () => el("input", { class: "k-code", attrs: { type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "7", pattern: "[0-9 ]*" } });
const digits = (input) => input.value.replace(/\D/g, "");
const NOT_SIX = "Enter the 6 digits your app shows.";

// Shown by the route guard in place of the page, until the code is right. Nothing
// of the Keep has been read yet, and the database refuses it too.
export function renderKeepSecondStep(factorId, onDone) {
  const code = codeInput();
  const error = formError();
  const submit = submitButton("Continue");
  const leave = el("button", { class: "btn btn-secondary k-codeleave", attrs: { type: "button" }, text: "Use a different login", on: { click: (e) => { setButtonBusy(e.currentTarget, "Signing out…"); signOut(); } } });
  const form = el("form", { attrs: { novalidate: "novalidate" } }, [
    field("6-digit code", code), submit, error, leave,
    el("p", { class: "k-ameta", text: "Lost your phone? Your broker can turn this off after checking who you are." }),
  ]);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    error.textContent = digits(code).length === 6 ? "" : NOT_SIX;
    if (error.textContent) { code.focus(); return; }
    const done = setButtonBusy(submit, "Checking…");
    const res = await enterCode(factorId, digits(code));
    if (res.ok) { onDone(); return; }
    done();
    error.textContent = res.error;
    code.select();
  });
  authPage({ title: "Enter your code", sub: "Open your authenticator app and type the code for Harborline Keep.", body: form });
}

// The card on the Security page. It draws itself once it knows whether the second
// step is on, and says so when that can't be read.
export function secondStepCard() {
  const action = el("div");
  const state = loadingText("Checking…", { attrs: { role: "status" } });
  const button = (label, cls, run) => {
    const b = el("button", { class: `btn ${cls}`, attrs: { type: "button" }, text: label });
    b.addEventListener("click", () => run(b));
    return b;
  };
  async function draw() {
    const { ok, factorId } = await secondStepFactor();
    if (!ok) { state.textContent = "This couldn't be checked just now. Reload the page to try again."; action.replaceChildren(); return; }
    state.textContent = factorId
      ? "On. Each log in asks for your password and a code from your authenticator app."
      : "Off. Turn it on to ask for a code from your phone after your password.";
    action.replaceChildren(factorId
      ? button("Turn off", "btn-secondary", async (b) => { if (await turnOff(factorId, b)) changed(b); })
      : button("Turn on", "btn-primary", async (b) => { if (await turnOn(b)) changed(b); }));
  }
  // Records a client with a second step shares open, or close, with this person's own.
  const changed = (b) => { setButtonBusy(b, "Checking…"); refreshData(0); return draw(); };
  draw();
  return el("div", { class: "twofa" }, [
    el("span", { class: "k-cic" }, [icon("lock", { size: 26 })]),
    el("div", {}, [el("h2", { text: "Two-step sign-in" }), state]),
    action,
  ]);
}

async function turnOn(opener) {
  if (isDemoAddress(getUser().email)) {
    window.House.notice({ title: "Not on a demo login", body: "Other people use this login, and they would be locked out.", opener });
    return false;
  }
  const current = renderGuard();
  const setup = await whileBusy(opener, "Getting your code…", startSecondStep);
  // Another page or another login by now: its secret is never shown there.
  if (!current()) {
    if (setup.ok) await cancelSecondStep(setup.factorId);
    return false;
  }
  if (!setup.ok) {
    window.House.notice({ title: "Two-step sign-in couldn't be started", body: setup.error, opener });
    return false;
  }
  const code = codeInput();
  // A right code can count as a new log in, which closes this dialog before the answer
  // is back. So the last answer decides whether it is on, not how the dialog ended.
  let answer = null;
  await formDialog({
    title: "Turn on two-step sign-in", submit: "Turn on", opener,
    intro: "Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator or your phone's password app.",
    body: [
      el("img", { class: "k-qr", attrs: { src: setup.qr, alt: "Code to scan with your authenticator app", width: "200", height: "200" } }),
      el("p", { class: "k-secret" }, [el("span", { text: "On this phone already? Type this into the app instead: " }), el("code", { text: setup.secret })]),
      dialogField("Then enter the 6-digit code it shows", code, { required: true }),
    ],
    save: async () => {
      if (digits(code).length !== 6) return NOT_SIX;
      answer = enterCode(setup.factorId, digits(code));
      const res = await answer;
      return res.ok ? "" : res.error;
    },
  });
  const on = Boolean(answer && (await answer).ok);
  if (!on) await cancelSecondStep(setup.factorId);
  return on;
}

// Asks for a code first: someone at a page left open must not be able to turn it off.
async function turnOff(factorId, opener) {
  const code = codeInput();
  let answer = null; // as in turnOn: a right code can close the dialog before it is back
  await formDialog({
    title: "Turn off two-step sign-in", submit: "Turn off", opener,
    intro: "Your password alone will be enough to sign in.",
    body: [dialogField("6-digit code from your authenticator app", code, { required: true })],
    save: async () => {
      if (digits(code).length !== 6) return NOT_SIX;
      answer = enterCode(factorId, digits(code)).then((res) => (res.ok ? removeSecondStep(factorId) : res));
      const res = await answer;
      return res.ok ? "" : res.error;
    },
  });
  return Boolean(answer && (await answer).ok);
}
