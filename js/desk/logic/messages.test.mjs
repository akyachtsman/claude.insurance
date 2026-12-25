// messages.test.mjs — the outreach message library. Run: node --test js/desk/logic/messages.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXAMPLE, MESSAGE_KINDS, blanksIn, fill, messagesByKind } from "./messages.js";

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
