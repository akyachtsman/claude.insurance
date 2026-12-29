import { test } from "node:test";
import assert from "node:assert/strict";
import { OWN, PEOPLE_MAX, grantProblem, grantRow, isOwnPage, pickOwner, relationLabel, viewerMayOpen } from "./sharing.js";

const ana = { owner: "a", name: "Ana" }, ben = { owner: "b", name: "Ben" };

test("a person with records of their own opens those", () => {
  assert.equal(pickOwner([ana], null, true), null);
});
test("a person with none opens the first client who named them", () => {
  assert.equal(pickOwner([ana, ben], null, false), ana);
  assert.equal(pickOwner([], null, false), null);
});
test("the choice made in this tab holds while the client still shares", () => {
  assert.equal(pickOwner([ana, ben], "b", true), ben);
  assert.equal(pickOwner([ana], OWN, false), null);
});
test("a client who ended access is left, not kept", () => {
  assert.equal(pickOwner([ana], "b", true), null);
  assert.equal(pickOwner([ana], "b", false), ana);
});

test("a viewer opens the records and nothing that writes", () => {
  for (const sub of [undefined, "", "insurance", "policy", "asset", "entity", "documents", "review", "shared"]) assert.ok(viewerMayOpen(sub), String(sub));
  for (const sub of ["request", "requests", "conversation", "messages", "shop", "add-asset", "add-entity", "help", "made-up"]) assert.ok(!viewerMayOpen(sub), sub);
});
test("only pages about the person stay open when the records are locked", () => {
  assert.ok(isOwnPage("security") && isOwnPage("account") && isOwnPage("shared"));
  assert.ok(!isOwnPage(undefined) && !isOwnPage("policy"));
});

const form = { name: " Dana Mercer ", email: " Dana@Books.com ", relation: "accountant" };
const real = { me: "ana@client.com", open: [] };
test("the row is trimmed and the address lower-cased", () => {
  assert.deepEqual(grantRow(form, real), { ok: true, row: { name: "Dana Mercer", email: "dana@books.com", relation: "accountant" } });
});
test("a mistake names its field", () => {
  const field = (change, who = real) => grantRow({ ...form, ...change }, who).field;
  assert.equal(field({ name: "  " }), "name");
  assert.equal(field({ name: "x".repeat(121) }), "name");
  for (const email of ["", "dana", "dana@books", "da na@books.com"]) assert.equal(field({ email }), "email", email);
  assert.equal(field({ email: "ANA@client.com" }), "email");
  assert.equal(field({}, { ...real, open: [{ email: "dana@books.com" }] }), "email");
  assert.equal(field({}, { ...real, open: Array.from({ length: PEOPLE_MAX }, (_, i) => ({ email: `p${i}@x.com` })) }), "email");
});
test("the demo login names only example.com addresses", () => {
  const demo = { me: "user@example.com", open: [] };
  assert.equal(grantRow(form, demo).ok, false);
  assert.equal(grantRow({ ...form, email: "dana@example.com" }, demo).ok, true);
});
test("a refusal by the database reads as words", () => {
  assert.notEqual(grantProblem("23505"), grantProblem("54000"));
  assert.match(grantProblem(undefined), /connection/);
});
test("an unknown relation reads as someone else", () => assert.equal(relationLabel("cousin"), "Someone else"));

test("each refusal by the database has its own words, and the limits are the database's", () => {
  assert.match(grantProblem("23505"), /already view/);
  assert.match(grantProblem("54000"), /limit on people/);
  assert.match(grantProblem("23514"), /can't be added/);
  assert.equal(PEOPLE_MAX, 10);
  assert.equal(grantRow({ ...form, name: "x".repeat(120), email: `${"x".repeat(244)}@books.com` }, real).ok, true);
  assert.equal(grantRow({ ...form, email: `${"x".repeat(245)}@books.com` }, real).field, "email");
  assert.equal(grantRow({ ...form, email: "ana@client.com" }, { ...real, me: "Ana@Client.com" }).error, "That is your own address.");
});
