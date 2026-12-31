// wait.js — how long the app waits for an answer, and what is said when none came
// (design.md §4, "No answer comes"). One limit for everything, and a longer one for uploads
// and AI. Nothing is cancelled at the limit: an answer that comes later still updates the screen.

// Seconds. Measured on the live project, 2026-12-30: a read or a save takes up to 1, one that
// also sends an email up to 5. A PDF being read takes up to 2 minutes.
export const LIMIT = 30, SLOW = 180;

// What an act that must not be done twice by accident may have done already.
const MAY_BE = {
  "Saving…": "saved", "Sending…": "sent", "Adding…": "added", "Uploading…": "added", "Removing…": "removed", "Deleting…": "deleted",
};
// `words`: what the control said while it waited.
export function noAnswer(words) {
  if (MAY_BE[words]) return `No answer came. It may still have been ${MAY_BE[words]}: check that first, before you try again.`;
  if (words === "Updating…") return "No answer came, so this page may be out of date. Reload it to see the latest.";
  if (words.startsWith("Reading…")) return "No answer came. It may still arrive; trying again counts as another reading.";
  return "No answer came. Check your connection and try again.";
}

// Runs `over` when no answer has come in time. → call it when one has
export function timeLimit(over, seconds = LIMIT) {
  const clock = setTimeout(over, seconds * 1000);
  return () => clearTimeout(clock);
}
