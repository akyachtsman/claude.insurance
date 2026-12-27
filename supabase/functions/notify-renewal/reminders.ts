// Who may start the renewal reminders, what an email says, and the order one run works in.
// Everything outside comes in as `Deps`, so reminders.test.mjs runs all of it.
import { esc } from "../notify-enhancement/escape.ts";

export const AUDIENCE = "notify-renewal";
const REPOSITORY_ID = "1270931115"; // akyachtsman/claude.insurance. The id survives a rename.
const WORKFLOW = "/.github/workflows/renewal-reminders.yml@refs/heads/main";
const ACCOUNT_PAGE = "https://akyachtsman.github.io/claude.insurance/#/keep/account";

// The claims of a GitHub token whose signature is already checked. Only the daily job, as
// it stands on main, may start a run: not another repository, workflow or branch.
export function isOurJob(claims: Record<string, unknown>): boolean {
  return claims.repository_id === REPOSITORY_ID &&
    typeof claims.workflow_ref === "string" && claims.workflow_ref.endsWith(WORKFLOW);
}

export type Renewal = {
  line: string | null;
  carrier: string | null;
  renewal_date: string; // YYYY-MM-DD
  days_left: number;
  auto_renew: boolean | null;
};

const when = (days: number) => days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });

// One email for everything due that day. No policy number, address or amount: an email is
// easier for someone else to read than The Keep.
export function renewalEmail(name: string, renewals: Renewal[]): { subject: string; title: string; lines: string[] } {
  const one = renewals.length === 1;
  const title = one
    ? `Your policy renews ${when(renewals[0].days_left)}`
    : `${renewals.length} of your policies renew soon`;
  const policies = renewals.map((r) =>
    `<b>${esc(r.line?.trim() || "Policy")}</b>${r.carrier?.trim() ? ` with ${esc(r.carrier.trim())}` : ""}: ` +
    `${longDate(r.renewal_date)}, ${when(r.days_left)}.` +
    (r.auto_renew ? " Your records say it renews automatically." : ""));
  return {
    subject: one && renewals[0].line?.trim() ? `${title}: ${renewals[0].line.trim()}` : title,
    title,
    lines: [
      `${name ? `Hi ${esc(name)}, this` : "This"} is a reminder about ${one ? "a policy" : "policies"} in The Keep.`,
      ...policies,
      "If something has changed, or you want to compare options, tell your broker before the renewal date.",
      `You can change these reminders, or turn them off, under <a href="${ACCOUNT_PAGE}">Account settings</a>.`,
    ],
  };
}

export type Deps = {
  dueClients(): Promise<string[]>;
  mailboxReady(): Promise<boolean>;
  lookUp(client: string): Promise<{ email: string; name: string }>;
  canReceive(email: string): boolean;
  claim(client: string): Promise<Renewal[]>;
  send(to: string, email: ReturnType<typeof renewalEmail>): Promise<{ sent: boolean; reason?: string }>;
  outOfTime(): boolean;
  log(entry: Record<string, unknown>): void;
};

// A claim is never undone, because undoing one could send a reminder twice. So nothing is
// claimed until the mailbox has accepted the login and the address is known. A client who
// is not reached before the claim is still due tomorrow; the database allows a few days.
export async function sendReminders(deps: Deps) {
  const total = { sent: 0, skipped: 0, failed: 0, left: 0 };
  const clients = await deps.dueClients();
  if (clients.length === 0) return total;
  if (!await deps.mailboxReady()) return { ...total, left: clients.length };

  let refusedInARow = 0;
  for (const [i, client] of clients.entries()) {
    // Two refusals together look like the mailbox, not the addresses.
    if (deps.outOfTime() || refusedInARow === 2) {
      total.left = clients.length - i;
      break;
    }
    try {
      const { email, name } = await deps.lookUp(client);
      if (!deps.canReceive(email)) { total.skipped++; continue; }
      const renewals = await deps.claim(client);
      if (renewals.length === 0) { total.skipped++; continue; }
      const result = await deps.send(email, renewalEmail(name, renewals));
      if (result.sent) { total.sent++; refusedInARow = 0; continue; }
      total.failed++; refusedInARow++;
      deps.log({ where: "renewal_send", client, reason: result.reason });
    } catch (e) {
      total.failed++;
      deps.log({ where: "renewal_client", client, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return total;
}
