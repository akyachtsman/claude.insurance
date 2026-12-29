// The words of the emails a client gets as their request moves, and which events exist.
// Pure (emails.test.mjs). The stages are the Keep's (js/keep/logic/requests.js); the test
// fails when a stage there has no email here.

export const EVENTS = ["requested", "broker_review", "underwriting", "approved", "declined", "message"];

type Email = { title: string; line: string };

const STEPS: Record<string, Record<string, Email>> = {
  change: {
    broker_review: { title: "Your broker is reviewing your request", line: "Your broker has started work on your request." },
    underwriting: { title: "Your request is with the insurer", line: "Your broker sent your request to the insurer, who decides." },
    declined: { title: "Your request was declined", line: "This request was declined. Ask your broker what else is possible." },
  },
  claim: {
    broker_review: { title: "Your broker is preparing your claim", line: "Your broker has started work on your claim." },
    underwriting: { title: "The insurer has your claim", line: "Your broker sent your claim to the insurer." },
    approved: { title: "Your claim is settled", line: "Your claim is settled. Your broker will explain the payment." },
    declined: { title: "Your claim was closed", line: "Your broker closed this claim. Write to them if you have a question." },
  },
  certificate: {
    broker_review: { title: "Your proof of insurance is being prepared", line: "Your broker has started work on your proof of insurance." },
    approved: { title: "Your proof of insurance is ready", line: "Your proof of insurance is ready. The file is in the messages on your request." },
    declined: { title: "Your proof of insurance request was closed", line: "Your broker closed this request. Write to them if you have a question." },
  },
};

// The message itself stays in the Keep: an email is easier for someone else to read.
const MESSAGE: Email = { title: "There is a new message on your request", line: "Your request has a new message. Sign in to The Keep to read it and reply." };

// null when that kind of request has no such step. A change's approval is not here:
// it goes to the broker as well, from its own branch.
export function stepEmail(kind: string, event: string): Email | null {
  if (event === "message") return MESSAGE;
  const steps = Object.hasOwn(STEPS, kind) ? STEPS[kind] : {};
  return Object.hasOwn(steps, event) ? steps[event] : null;
}

// Addresses reserved for examples, which the demo logins use. Nobody receives mail there,
// and each refusal counts against the mailbox that sent it.
export function isReservedAddress(address: string): boolean {
  return /@([a-z0-9-]+\.)*example\.(com|net|org)$/i.test(address.trim());
}

// How many of one client's requests email anyone; the rest are filed as usual and wait on
// the desk. Anyone can sign in as the demo client, so it gets fewer.
export const REQUEST_EMAILS = { client: { hour: 5, day: 20 }, demo: { hour: 3, day: 5 } };
const HOUR = 3_600_000;
export const dayBefore = (at: string) => new Date(Date.parse(at) - 24 * HOUR).toISOString();

// `filed`: when this request and the client's others in the day before it were filed. Asked of
// the request, not of the clock, so two sent together give the same answer as one by one.
export function overLimit(filed: string[], at: string, demo: boolean): boolean {
  const { hour, day } = demo ? REQUEST_EMAILS.demo : REQUEST_EMAILS.client;
  return filed.length > day || filed.filter((t) => Date.parse(at) - Date.parse(t) < HOUR).length > hour;
}

// Who gets the broker's copy. `found` is request_broker_emails()'s answer: the brokers of the
// client's own brokerage. BROKER_EMAIL is the demo's mailbox alone, because its logins have
// none. A private brokerage without an address gets nothing: never somebody else's mailbox.
export function brokerAddresses(found: { demo?: boolean; emails?: string[] } | null, demoMailbox: string): string[] {
  return (found?.demo === true ? [demoMailbox] : found?.emails ?? []).filter((a) => a?.trim());
}

// One email each, so no broker sees another's address. `sent` only when every one went.
export async function sendEach(
  to: string[], send: (to: string) => Promise<{ sent: boolean; reason?: string }>,
): Promise<{ sent: boolean; reason?: string }> {
  if (!to.length) return { sent: false, reason: "no_recipient" };
  const results = await Promise.all(to.map(send));
  return results.find((r) => !r.sent) ?? { sent: true };
}
