// The email a broker gets about new leads, and the order one call works in. Everything
// outside comes in as `Deps`, so email.test.mjs runs all of it.
import { esc } from "../notify-enhancement/escape.ts";

const LEADS_PAGE = "https://akyachtsman.github.io/claude.insurance/#/desk/leads";

export type Lead = {
  contact_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  domain: string;
  needs: unknown;
};

// The covers the questionnaire named, by the ids of js/rules.js. The row was sent by a
// stranger, so anything that is not shaped like one of those ids is left out.
export function coverNames(needs: unknown): string[] {
  const ids = (Array.isArray(needs) ? needs : []).map((n) => n?.id);
  return ids.filter((id) => typeof id === "string" && id.length <= 30 && /^[a-z]+(-[a-z]+){0,2}$/.test(id))
    .slice(0, 20).map((id) => id === "bop" ? "business owner's policy" : id.replaceAll("-", " "));
}

export function leadEmail(leads: Lead[]): { subject: string; title: string; lines: string[] } {
  const title = leads.length === 1 ? "New lead from the website" : `${leads.length} new leads from the website`;
  return {
    subject: title,
    title,
    lines: [
      ...leads.map((l) => {
        const covers = coverNames(l.needs);
        return [
          `<b>${esc(l.contact_name)}</b> (${l.domain === "commercial" ? "business" : "household"})`,
          ...[l.contact_email, l.contact_phone].filter(Boolean).map((v) => esc(v!)),
          ...(covers.length ? [`Cover to talk about: ${covers.join(", ")}`] : []),
        ].join("<br>");
      }),
      `Their answers are on the <a href="${LEADS_PAGE}">Leads page</a> of the Broker desk.`,
      "This was typed by a visitor to the website and has not been checked.",
    ],
  };
}

export type Deps = {
  waiting(): Promise<boolean>;
  /** The brokers of the brokerage that takes the website's leads. */
  recipients(): Promise<string[]>;
  mailboxReady(): Promise<boolean>;
  claim(): Promise<Lead[]>;
  send(to: string[], email: ReturnType<typeof leadEmail>): Promise<{ sent: boolean; reason?: string }>;
};

// A claim is never undone, because undoing one could send without end. So nothing is
// claimed until there is somebody to tell and the mailbox has accepted the login, and a lead that is not reached waits
// for the next visitor's call.
export async function announceLeads(deps: Deps): Promise<{ leads: number; reason?: string }> {
  if (!await deps.waiting()) return { leads: 0 };
  const to = await deps.recipients();
  if (!to.length) return { leads: 0, reason: "no_recipient" };
  if (!await deps.mailboxReady()) return { leads: 0, reason: "mailbox" };
  const leads = await deps.claim();
  if (!leads.length) return { leads: 0 };
  const { sent, reason } = await deps.send(to, leadEmail(leads));
  return sent ? { leads: leads.length } : { leads: 0, reason: reason ?? "not_sent" };
}
