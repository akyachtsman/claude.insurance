// The same for words typed on several lines.
export const escLines = (s: string): string => esc(s).replace(/\r?\n/g, "<br>");

// Text from a record, made safe to put in an email's HTML.
export function esc(s: string): string {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
}
