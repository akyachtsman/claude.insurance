// desk/logic/messages.js — the outreach message library: the written messages in
// content/outreach-messages.json and filling in their blanks. Pure.

// What each kind of message is, in the order the page shows them. `optOut` is
// whether a client who opts out of marketing stops getting it: an account notice
// about their own policy always goes, which is why it may carry no offer.
export const MESSAGE_KINDS = {
  account: { label: "Account notice", optOut: false },
  review: { label: "Coverage review", optOut: true },
  offer: { label: "Offer", optOut: true },
  update: { label: "Insurance update", optOut: true },
};

// Invented facts for the preview, so a broker sees a whole message before any
// client is chosen.
export const EXAMPLE = {
  first_name: "Jordan", entity: "Coastal Cafe LLC", asset: "123 Marina Way", policy: "Flood",
  date: "January 6, 2027", cover: "Personal liability is below our minimum", covers: "Personal property",
  ending: "It ends in 20 days and is not set to renew automatically, so the cover stops unless it is renewed.",
  why: "The policy covers $100,000. We look for at least $300,000.", issue: "Insurance update, December 2026",
  items: "Home insurance prices are rising more slowly", change: "a new roof rule",
  summary: "some lenders now accept a roof insured for its depreciated value.", action: "check how your policy pays for the roof.",
};

// The longest subject the database takes.
export const SUBJECT_MAX = 200;

const BLANK = /\{([a-z_]+)\}/g;

export function blanksIn(text) {
  return [...new Set([...String(text || "").matchAll(BLANK)].map((m) => m[1]))];
}

// Fill the blanks. One with no value stays visible as {name}: a half-filled
// message must look unfinished, never read as "Hello ,".
export function fill(text, facts) {
  return String(text || "").replace(BLANK, (whole, name) =>
    (Object.hasOwn(facts || {}, name) && String(facts[name]).trim() ? String(facts[name]) : whole));
}

// Messages grouped by kind, kinds in MESSAGE_KINDS order, unknown kinds dropped.
export function messagesByKind(data) {
  const all = (data && data.campaigns) || [];
  return Object.keys(MESSAGE_KINDS)
    .map((kind) => ({ kind, ...MESSAGE_KINDS[kind], messages: all.filter((m) => m.kind === kind) }))
    .filter((g) => g.messages.length);
}

// ── Writing to many clients at once ──────────────────────────────────────────
// The blanks filled for each client; any other must be written before sending.
const PER_CLIENT = ["first_name", "items"];
export const sharedBlanks = (text) => blanksIn(text).filter((b) => !PER_CLIENT.includes(b));

// The messages meant for everyone rather than for one finding.
export const everyoneMessages = (data) => ((data && data.campaigns) || []).filter((m) => m.to === "everyone");

export const firstName = (client) => (client.named === false ? "" : client.name.trim().split(/\s+/)[0]);

// Who a message to many would go to: clients holding an asset of `type` (any, when
// empty), with what stops or cautions each. `subjectFor(client, assets)` is the
// subject as that client gets it. `sent` is when they last got the same one, if recently: an update has a new subject each month, the yearly review
// the same one each year.
const SAME_SUBJECT_DAYS = 300;
export function recipients(subjectFor, { clients = [], entities = [], messages = [], campaign, type = "", now }) {
  const today = now || Date.now();
  return clients.map((client) => {
    const assets = entities.filter((e) => e.owner === client.id).flatMap((e) => e.assets || []);
    const subject = subjectFor(client, assets);
    const sent = messages.filter((m) => m.clientId === client.id && m.campaign === campaign && m.subject === subject
      && today - m.at < SAME_SUBJECT_DAYS * 86400000)
      .reduce((last, m) => Math.max(last, m.at), 0);
    return { client, assets, nameless: !firstName(client), sent: sent || null };
  }).filter((r) => !type || r.assets.some((a) => a.type === type));
}

// Who stays picked as the subject is typed. A client who turns out to have had that very
// message is taken off, once, and put back if the subject moves on; a tick or a clear the
// broker makes is never changed. `st` holds three sets of client ids: `picked`, `had` (had
// it when last looked) and `held` (taken off here).
export function repick(rows, st) {
  for (const { client: { id }, sent } of rows) {
    if (sent && !st.had.has(id)) {
      st.had.add(id);
      if (st.picked.delete(id)) st.held.add(id);
    } else if (!sent && st.had.delete(id) && st.held.delete(id)) st.picked.add(id);
  }
}

// The words one client gets. `issue` is the update being written about, already
// split for this client (issuesFor).
export function personal(text, client, issue) {
  return fill(text, {
    first_name: firstName(client),
    items: issue ? (issue.mine.length ? issue.mine : issue.others).map((i) => `- ${i.title}`).join("\n") : "",
  });
}
