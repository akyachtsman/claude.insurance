// views/access.js — getting in without a working password: ask for a reset
// email, and choose a password after opening an invite or reset link.
// Both render before the route guard, so neither reads any Keep data.

import { el, mount } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import { requestPasswordReset, setPassword } from "../../supabase.js";
import { MIN_PASSWORD, passwordProblem, authProblem, isDemoAddress } from "../logic/auth-link.js";
import { field, formError, setButtonBusy } from "./shell.js";

export function authPage({ title, sub, body }) {
  mount(el("div", { class: "k-authwrap" }, [
    el("div", { class: "k-authcard" }, [
      el("div", { class: "k-bigshield" }, [icon("lock", { size: 34 })]),
      el("div", { class: "k-abrand" }, [el("span", { text: "Harborline" }), el("span", { class: "k-tag", text: "The Keep" })]),
      el("h1", { class: "k-atitle", text: title }),
      el("p", { class: "k-asub", text: sub }),
      ...[].concat(body),
    ]),
  ]));
}

export const submitButton = (label) =>
  el("button", { class: "btn btn-primary btn--block", attrs: { type: "submit" } }, [el("span", { text: label })]);

const loginLink = () => el("p", { class: "k-ameta" }, [el("a", { attrs: { href: "#/keep/login" }, text: "Back to log in" })]);

// The email form, replaced by its own confirmation once a link has been asked for.
function resetForm() {
  const email = el("input", { attrs: { type: "email", name: "email", autocomplete: "email", required: "required" } });
  const error = formError();
  const btn = submitButton("Email me a link");
  const form = el("form", { attrs: { novalidate: "novalidate" } }, [field("Email", email), btn, error]);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const address = email.value.trim();
    error.textContent = "";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) { error.textContent = "Enter the email address you log in with."; return; }
    if (isDemoAddress(address)) { error.textContent = "That is a demo login, and its password can't be reset."; return; }
    const done = setButtonBusy(btn, "Sending…");
    const res = await requestPasswordReset(address);
    if (!res.ok) { error.textContent = authProblem(res.error); done(); return; }
    // The same words whether or not the account exists, so this form can't be
    // used to find out who is a client.
    form.replaceWith(el("div", { class: "k-sent", attrs: { role: "status" } }, [
      icon("mail", { size: 22 }),
      el("p", {}, [
        el("span", { text: "If " }), el("b", { text: address }),
        el("span", { text: " has an account, a link to choose a new password is on its way. It can take a few minutes, and may be in your spam folder." }),
      ]),
    ]));
  });
  return form;
}

export function renderKeepReset() {
  authPage({
    title: "Reset your password",
    sub: "We'll email you a link to choose a new one.",
    body: [resetForm(), loginLink()],
  });
}

// `state` comes from `passwordSetup()`: "ready" with the account's email,
// "expired" for a used or old link, "none" when no link was opened.
export function renderKeepSetPassword({ state, email }) {
  if (state !== "ready") {
    authPage({
      title: state === "expired" ? "This link has expired" : "Open the link in your email",
      sub: state === "expired"
        ? "Each link works once and for a limited time. Ask for a new one here."
        : "You choose a password from the link we email you. Ask for a new one here.",
      body: [resetForm(), loginLink()],
    });
    return;
  }

  // A hidden username lets a password manager save the pair.
  const user = el("input", { class: "visually-hidden", attrs: { type: "text", name: "username", autocomplete: "username", value: email, tabindex: "-1", "aria-hidden": "true", readonly: "readonly" } });
  const password = el("input", { attrs: { type: "password", name: "password", autocomplete: "new-password", "aria-describedby": "pw-rule" } });
  const show = el("input", { attrs: { type: "checkbox" }, on: { change: () => { password.type = show.checked ? "text" : "password"; } } });
  const error = formError();
  const btn = submitButton("Save password and continue");
  const form = el("form", { attrs: { novalidate: "novalidate" } }, [
    user,
    field("New password", password),
    el("p", { class: "k-hint", attrs: { id: "pw-rule" }, text: `At least ${MIN_PASSWORD} characters.` }),
    el("label", { class: "k-check" }, [show, el("span", { text: "Show password" })]),
    btn, error,
  ]);
  const sent = new Set(); // one whose answer got lost may be theirs already
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    error.textContent = passwordProblem(password.value);
    if (error.textContent) { password.focus(); return; }
    const done = setButtonBusy(btn, "Saving…"), typed = password.value, again = sent.has(typed);
    sent.add(typed);
    const res = await setPassword(typed, again);
    if (res.ok) { go("#/keep"); return; }
    if (res.error?.code) sent.delete(typed);
    if (res.expired) { renderKeepSetPassword({ state: "expired" }); return; }
    error.textContent = authProblem(res.error);
    done();
  });
  authPage({ title: "Choose your password", sub: `For ${email}`, body: form });
}
