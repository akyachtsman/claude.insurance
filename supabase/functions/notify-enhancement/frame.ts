// The frame every email is written in: plain on purpose, and always with a text version.
// Gmail put the earlier one, a coloured card with no text version, in spam as "similar to
// messages that were identified as spam in the past". Pure (frame.test.mjs).
import { esc } from "./escape.ts";

export type Body = { html: string; text: string };

const FOOTER = "This is an automated notification from The Keep. Coverage changes are confirmed by your licensed broker.";

// Tags go before the entities are turned back, so a record that says "<b>" keeps its words.
function plain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gi, "$2 ($1)")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&(amp|lt|gt|quot);/g, (_, name) => ({ amp: "&", lt: "<", gt: ">", quot: '"' }[name as string]!));
}

// `lines` are HTML, with anything from a record already through `esc`.
export function shell(title: string, lines: string[]): Body {
  const all = [`<b>${esc(title)}</b>`, ...lines, `Harborline · The Keep<br>${FOOTER}`];
  return {
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${all.map((l) => `<p>${l}</p>`).join("\n")}</div>`,
    text: all.map(plain).join("\n\n") + "\n",
  };
}
