// desk/logic/client-form.js — pure: adding a client, and what the desk says about their
// sign-in. supabase/functions/client-invite makes the same two checks.
import { NAME_MAX } from "../../keep/logic/record-edit.js";

export { NAME_MAX };
export const EMAIL_MAX = 254;
const ADDRESS = /^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/;

// → { ok, errors, row: { name, email } }
export function clientRow({ name = "", email = "" }) {
  const row = { name: name.trim(), email: email.trim().toLowerCase() }, errors = {};
  if (!row.name) errors.name = "Type the client's name.";
  if (row.email.length > EMAIL_MAX || !ADDRESS.test(row.email)) errors.email = "Type their full email address, such as dana@example.com.";
  return { ok: !Object.keys(errors).length, errors, row };
}

const REFUSED = {
  taken: "This address already has a login, so it can't be added as a new client. Use another one.",
  joined: "This client has signed in, so only they can change how they sign in.",
  not_allowed: "Your login cannot add or invite clients.",
  not_yours: "This client is not on your list any more. Reload the page.",
  invalid: "Check the name and the address.",
  not_moved: "This address was not saved. Someone may already sign in with it: check it, or try again in a minute.",
};
const word = (words, key, other) => (Object.hasOwn(words, key) ? words[key] : other);
export const refusalText = (reason) => word(REFUSED, reason, "That did not go through. Check your connection and try again.");

// The client is on file either way; this says what became of the email.
const UNSENT = {
  has_login: "They already have a working login here, so no invitation was sent. They sign in with this address.",
  too_many: "The invitation was not sent: too many emails went out in the last hour. Send it later from their page.",
  not_asked: "No invitation has been sent. You can send it from their page.",
};
export const sentText = ({ invited, unsent }) => (invited ? "Invitation sent. If it does not arrive, it may be in their spam folder."
  : word(UNSENT, unsent, "The invitation could not be sent. Try again from their page."));

// `login`: { invitedAt, joined }, or null when there is none.
export function signInStatus(login, dateOf) {
  if (!login) return null;
  if (login.joined) return { text: "Has signed in", cls: "pill-success", send: "" };
  if (login.invitedAt) return { text: `Invited ${dateOf(Date.parse(login.invitedAt))}, not signed in yet`, cls: "pill-warning", send: "Send it again" };
  // A login made by hand has no invitation and works all the same.
  return { text: "No invitation sent, not signed in yet", cls: "pill-warning", send: "Send the invitation" };
}
