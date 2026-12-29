// messages.test.mjs — the outreach message library. Run: node --test js/desk/logic/messages.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXAMPLE, MESSAGE_KINDS, blanksIn, everyoneMessages, fill, messagesByKind, personal, recipients, repick, sharedBlanks } from "./messages.js";

const library = JSON.parse(readFileSync(new URL("../../../content/outreach-messages.json", import.meta.url)));

test("fill replaces known blanks and leaves an unknown or empty one visible", () => {
  assert.equal(fill("Hello {first_name}, about {asset}", { first_name: "Ana", asset: "the boat" }), "Hello Ana, about the boat");
  assert.equal(fill("Hello {first_name}", {}), "Hello {first_name}");
  assert.equal(fill("Hello {first_name}", { first_name: " " }), "Hello {first_name}");
  assert.equal(fill("{constructor}", {}), "{constructor}");
});

test("every message is complete, and its preview has no blank left", () => {
  const ids = library.campaigns.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of library.campaigns) {
    assert.ok(Object.hasOwn(MESSAGE_KINDS, m.kind), m.id);
    for (const f of ["name", "who", "starts", "subject", "body"]) assert.ok(m[f] && m[f].trim(), `${m.id}.${f}`);
    const facts = { ...EXAMPLE, broker: "Your broker" };
    assert.deepEqual(blanksIn(fill(`${m.subject}\n${m.body}`, facts)), [], m.id);
    assert.ok(m.body.includes("{broker}"), `${m.id} is not signed`);
  }
});

test("an account notice carries no offer, so it may go to a client who opted out", () => {
  for (const m of library.campaigns.filter((x) => !MESSAGE_KINDS[x.kind].optOut)) {
    assert.doesNotMatch(`${m.subject} ${m.body}`, /price|quote|offer|discount|save|upgrade/i, m.id);
  }
});

test("messages are grouped by kind and none is lost", () => {
  const groups = messagesByKind(library);
  assert.deepEqual(groups.map((g) => g.kind), ["account", "review", "offer", "update"]);
  assert.equal(groups.flatMap((g) => g.messages).length, library.campaigns.length);
  assert.deepEqual(messagesByKind(null), []);
});

const DAY = 86400000;
const now = Date.UTC(2026, 11, 25);
const ana = { id: "c1", name: "Ana Reyes", named: true }, bo = { id: "c2", name: "Bo Lund", named: true }, blank = { id: "c3", name: "Client", named: false };
const holding = [{ owner: "c1", assets: [{ type: "home" }, { type: "auto" }] }, { owner: "c2", assets: [{ type: "auto" }] }];
const to = (over, subjectFor = () => "December") => recipients(subjectFor, { clients: [ana, bo, blank], entities: holding, campaign: "briefing", now, ...over });

test("a message to many goes to every client, or to those who hold a kind of asset", () => {
  assert.deepEqual(to().map((r) => r.client.id), ["c1", "c2", "c3"]);
  assert.deepEqual(to({ type: "home" }).map((r) => r.client.id), ["c1"]);
  assert.deepEqual(to().map((r) => r.nameless), [false, false, true], "no one is greeted as Client");
});

test("a client who has just had the same message is marked, one due again is not", () => {
  const had = (over) => to({ messages: [{ clientId: "c1", campaign: "briefing", subject: "December", at: now - 10 * DAY, ...over }] })[0].sent;
  assert.equal(had(), now - 10 * DAY);
  assert.equal(had({ subject: "November" }), null, "last month's update");
  assert.equal(had({ campaign: "annual" }), null);
  assert.equal(had({ clientId: "c2" }), null);
  assert.equal(had({ at: now - 330 * DAY }), null, "a year on, the yearly review is due");
});

test("a subject with the client's name in it still counts as the same message", () => {
  const messages = [{ clientId: "c1", campaign: "briefing", subject: "Your update, Ana", at: now - DAY }];
  const rows = to({ messages }, (client) => personal("Your update, {first_name}", client));
  assert.deepEqual(rows.map((r) => Boolean(r.sent)), [true, false, false]);
});

test("each client gets their own name and the items about what they hold", () => {
  const issue = { mine: [{ title: "Roofs" }, { title: "Rates" }], others: [{ title: "Vans" }] };
  assert.equal(personal("Hello {first_name}\n{items}", ana, issue), "Hello Ana\n- Roofs\n- Rates");
  assert.equal(personal("{items}", bo, { mine: [], others: [{ title: "Vans" }] }), "- Vans", "never an empty list");
  assert.equal(personal("Hello {first_name}", blank), "Hello {first_name}");
});

test("the messages for everyone leave only what the broker must write", () => {
  const all = everyoneMessages(library);
  assert.deepEqual(all.map((m) => m.id).sort(), ["annual", "briefing", "special"]);
  const left = Object.fromEntries(all.map((m) => [m.id, sharedBlanks(`${m.subject}\n${m.body}`).filter((b) => !["broker", "issue"].includes(b))]));
  assert.deepEqual(left.annual, []);
  assert.deepEqual(left.briefing, []);
  assert.ok(left.special.length);
});

// The database refuses an opted-out client every kind but this one (outreach_allowed).
test("an account notice is the only kind a client cannot turn off", () => {
  assert.deepEqual(Object.entries(MESSAGE_KINDS).filter(([, k]) => !k.optOut).map(([kind]) => kind), ["account"]);
});

test("typing a subject a client has had takes them off, and no choice the broker made is changed", () => {
  const row = (id, sent) => ({ client: { id }, sent });
  const st = { picked: new Set(["a", "b"]), had: new Set(), held: new Set() };
  const picked = (...rows) => { repick(rows, st); return [...st.picked].sort(); };
  assert.deepEqual(picked(row("a", 5), row("b", null), row("c", 5)), ["b"]);
  st.picked.add("a"); st.held.delete("a"); // ticked again on purpose
  assert.deepEqual(picked(row("a", 5), row("b", null), row("c", 5)), ["a", "b"]);
  assert.deepEqual(picked(row("a", null), row("b", 5), row("c", null)), ["a"]);
  assert.deepEqual(picked(row("a", null), row("b", null), row("c", null)), ["a", "b"], "c was never picked");
});
