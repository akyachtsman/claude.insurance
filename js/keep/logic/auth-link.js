// logic/auth-link.js — pure: what an emailed Supabase link put in the address.
//
// Invite, reset and sign-in emails open the app with the session, or the reason
// there isn't one, in the hash:
//   #access_token=…&refresh_token=…&type=invite
//   #error=access_denied&error_code=otp_expired&error_description=…
// The router reads the hash as a route, so the link is taken out of the address
// before it runs (js/supabase.js) and the person is sent to the right screen.

export const MIN_PASSWORD = 8;

// Links that have to end in choosing a password. Any other type just signs in.
const SETS_PASSWORD = new Set(["invite", "recovery"]);

// → null for an ordinary hash, else { kind: "password" | "signin" | "expired", tokens? }
export function parseAuthLink(hash) {
  const q = new URLSearchParams((hash || "").replace(/^#\/?/, ""));
  if (q.get("error") || q.get("error_code")) return { kind: "expired" };
  const access_token = q.get("access_token"), refresh_token = q.get("refresh_token");
  if (!access_token || !refresh_token) return null;
  return { kind: SETS_PASSWORD.has(q.get("type")) ? "password" : "signin", tokens: { access_token, refresh_token } };
}

// The demo logins use a domain that receives no mail, so a reset for one would
// only bounce.
export const isDemoAddress = (email) => /@example\.com$/i.test((email || "").trim());

export function passwordProblem(password) {
  if (!password) return "Enter a new password.";
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  return "";
}

// Supabase's own error codes, in words that say what to do next.
export function authProblem(error) {
  switch (error && error.code) {
    case "weak_password":
      return "That password is too easy to guess, or has appeared in a data leak. Choose a different one.";
    case "same_password":
      return "That is already your password. Choose a different one.";
    case "mfa_verification_failed": case "mfa_challenge_expired":
      return "That code didn't match. Codes change every 30 seconds, so enter the one showing now.";
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return "Too many requests just now. Wait a few minutes and try again.";
    case "session_expired": case "session_not_found": case "no_session":
      return "This link has expired. Ask for a new one below.";
    default:
      return "That didn't work. Check your connection and try again.";
  }
}
