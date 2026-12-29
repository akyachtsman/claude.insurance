// Runs the real handler with stand-in clients. Every name and address is invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ADDRESS, NAME_MAX, handle } from "./handler.ts";
import { clientRow, NAME_MAX as FORM_NAME_MAX, refusalText, sentText, signInStatus } from "../../../js/desk/logic/client-form.js";

const STAFF = "22222222-2222-4222-8222-222222222222", CLIENT = "33333333-3333-4333-8333-333333333333", RETURN = "https://app.test/";
const EXISTS = { code: "email_exists", status: 422 };

function setup({ may = true, login, mine = null, added = { id: CLIENT }, confirmed = null, raced = null, fail = {} } = {}) {
  const calls = [];
  const auth = (name) => async (...args) => { calls.push([name, ...args]); return { data: {}, error: fail[name] || null }; };
  return { calls, deps: {
    hasKeys: true, returnTo: RETURN,
    userClient: async (authz) => ({ data: { user: authz === "Bearer broker" ? { id: STAFF } : null } }),
    userDb: (authz) => ({
      rpc: async (fn) => { assert.deepEqual([authz, fn], ["Bearer broker", "may_add_clients"]); return { data: may, error: fail.may || null }; },
      from: (view) => { assert.equal(view, "desk_client_logins"); return { select: () => ({ eq: (c, id) => { assert.deepEqual([c, id], c === "email" ? ["email", "dana@example.com"] : ["id", CLIENT]); return { maybeSingle: async () => ({ data: (c === "email" ? mine : login) ?? null, error: (c === "email" && fail.mine) || null }) }; } }) }; },
    }),
    admin: {
      rpc: async (fn, args) => { calls.push([fn, args]); return { data: added, error: fail.add_client || null }; },
      auth: { admin: { createUser: auth("create"), inviteUserByEmail: auth("invite"), updateUserById: async (id, change) => { calls.push(["move", id, change]); return { data: { user: { id, email_confirmed_at: raced } }, error: fail.move || null }; },
        getUserById: async (id) => { assert.equal(id, CLIENT); return { data: { user: { id, email_confirmed_at: confirmed } }, error: fail.look || null }; } } },
    },
  } };
}
const run = async (opts, body, headers = { Authorization: "Bearer broker" }) => {
  const s = setup(opts), quiet = console.error, lines = [];
  console.error = (l) => lines.push(l);
  try { const res = await handle(new Request("https://x.test/client-invite", { method: "POST", headers, body: JSON.stringify(body) }), s.deps); return { ...s, status: res.status, out: await res.json(), lines }; } finally { console.error = quiet; }
};
const names = (calls) => calls.map(([name]) => name);
const dana = { name: " Dana Example ", email: " Dana@Example.com", invite: true };

test("a new client gets a login, their records, then the email", async () => {
  const { out, calls } = await run({}, dana);
  assert.deepEqual(out, { ok: true, clientId: CLIENT, invited: true, unsent: "" });
  assert.deepEqual(calls, [
    ["create", { email: "dana@example.com", email_confirm: false, app_metadata: { added_by: STAFF } }],
    ["add_client", { p_broker: STAFF, p_email: "dana@example.com", p_name: "Dana Example" }],
    ["invite", "dana@example.com", { redirectTo: RETURN }],
  ]);
});

test("no email goes unless it was asked for", async () => {
  const { out, calls } = await run({}, { ...dana, invite: false });
  assert.deepEqual([out.ok, out.invited, out.unsent], [true, false, "not_asked"]);
  assert.deepEqual(names(calls), ["create", "add_client"]);
});

test("nobody but a broker who may add clients creates or emails anything", async () => {
  assert.equal((await run({}, dana, {})).status, 401);
  assert.equal((await run({}, dana, { Authorization: "Bearer publishable" })).status, 401);
  for (const body of [dana, { clientId: CLIENT }]) {
    for (const [opts, reason] of [[{ may: false }, "not_allowed"], [{ may: null }, "not_allowed"], [{ fail: { may: { code: "PGRST202" } } }, "unavailable"]]) {
      const { out, calls } = await run({ login: { email: "dana@example.com", joined: false }, ...opts }, body);
      assert.deepEqual([out.reason, calls], [reason, []]);
    }
  }
});

test("an address with a login is added when it is free, and refused when it is somebody's", async () => {
  const free = await run({ fail: { create: EXISTS, invite: EXISTS } }, dana);
  assert.deepEqual([free.out.ok, free.out.unsent], [true, "has_login"]);
  const theirs = await run({ fail: { create: EXISTS }, added: null }, dana);
  assert.equal(theirs.out.reason, "taken");
  assert.deepEqual(names(theirs.calls), ["create", "add_client"], "no email to someone else's address");
  // Sent twice because the first answer was lost: the client it made is named.
  const again = await run({ fail: { create: EXISTS }, added: null, mine: { id: CLIENT } }, dana);
  assert.equal((await run({ fail: { create: EXISTS, mine: { status: 500 } }, added: null }, dana)).out.reason, "unavailable", "a read that failed is not somebody's");
  assert.deepEqual([again.out, names(again.calls)], [{ ok: false, reason: "already", clientId: CLIENT }, ["create", "add_client"]]);
});

test("a failure stops there, and an email that did not go is said", async () => {
  assert.deepEqual(names((await run({ fail: { create: { status: 500 } } }, dana)).calls), ["create"]);
  assert.deepEqual(names((await run({ fail: { add_client: { code: "42501" } } }, dana)).calls), ["create", "add_client"]);
  assert.equal((await run({ fail: { invite: { status: 429 } } }, dana)).out.unsent, "too_many");
  const { out, lines } = await run({ fail: { invite: { status: 500, name: "AuthApiError", message: "dana@example.com" } } }, dana);
  assert.deepEqual([out.ok, out.unsent], [true, "not_sent"]);
  assert.doesNotMatch(lines.join(), /dana/i, "the log names nobody");
});

test("a bad request creates nothing", async () => {
  for (const body of [{}, { ...dana, name: " " }, { ...dana, name: "x".repeat(NAME_MAX + 1) }, { ...dana, email: "dana" }, { ...dana, invite: "yes" }, { ...dana, email: ["a@b.co"] }, { clientId: "me" }]) {
    const { out, calls } = await run({}, body);
    assert.deepEqual([out.reason, calls], ["invalid", []], JSON.stringify(body));
  }
});

test("the invitation goes again, to a corrected address, only until they have signed in", async () => {
  const login = { email: "dana@example.com", joined: false };
  assert.deepEqual((await run({ login }, { clientId: CLIENT })).calls, [["invite", "dana@example.com", { redirectTo: RETURN }]]);
  assert.deepEqual((await run({ login }, { clientId: CLIENT, email: "dana.e@example.com" })).calls, [["move", CLIENT, { email: "dana.e@example.com" }], ["invite", "dana.e@example.com", { redirectTo: RETURN }]]);
  const clash = await run({ login, fail: { move: EXISTS } }, { clientId: CLIENT, email: "lee@example.com" });
  assert.deepEqual([clash.out.reason, names(clash.calls)], ["taken", ["move"]]);
  assert.equal((await run({ login, fail: { move: { status: 500, code: "unexpected_failure" } } }, { clientId: CLIENT, email: "lee@example.com" })).out.reason, "not_moved");
  const joined = await run({ login: { ...login, joined: true } }, { clientId: CLIENT, email: "mallory@example.com" });
  assert.deepEqual([joined.out.reason, joined.calls], ["joined", []]);
  const opened = await run({ login, confirmed: "2027-01-05T00:00:00Z" }, { clientId: CLIENT, email: "mallory@example.com" });
  assert.deepEqual([opened.out.reason, opened.calls], ["joined", []], "a login whose link was opened stays at its address");
  const raced = await run({ login, raced: "2027-01-05T00:00:00Z" }, { clientId: CLIENT, email: "mallory@example.com" });
  assert.deepEqual([raced.out.reason, raced.calls], ["joined", [["move", CLIENT, { email: "mallory@example.com" }], ["move", CLIENT, { email: "dana@example.com" }]]], "opened while it was being moved: it goes back, and nothing is sent");
  assert.deepEqual((await run({ login, fail: { look: { status: 500 } } }, { clientId: CLIENT, email: "lee@example.com" })).calls, []);
  const other = await run({}, { clientId: CLIENT });
  assert.deepEqual([other.out.reason, other.calls], ["not_yours", []]);
});

test("the form and the function agree, and every answer has words", () => {
  assert.equal(FORM_NAME_MAX, NAME_MAX);
  assert.deepEqual(clientRow(dana).row, { name: "Dana Example", email: "dana@example.com" });
  for (const email of ["", "dana", "dana@example", "a b@example.com", "Dana <dana@example.com>"]) assert.equal(clientRow({ name: "Dana", email }).ok || ADDRESS.test(email), false, email);
  assert.deepEqual(Object.keys(clientRow({}).errors), ["name", "email"]);
  for (const reason of ["taken", "joined", "not_allowed", "not_yours", "invalid", "not_moved"]) assert.notEqual(refusalText(reason), refusalText("unavailable"), reason);
  assert.match(sentText({ invited: true, unsent: "" }), /spam/);
  for (const unsent of ["has_login", "too_many", "not_asked"]) assert.notEqual(sentText({ unsent }), sentText({ unsent: "not_sent" }), unsent);
  assert.equal(refusalText("constructor"), refusalText("unavailable"));
});

test("the client page says where the sign-in stands", () => {
  const on = () => "Jan 5, 2027";
  assert.equal(signInStatus(null, on), null);
  assert.equal(signInStatus({ joined: true, invitedAt: "2027-01-05" }, on).send, "");
  assert.deepEqual(signInStatus({ joined: false, invitedAt: "2027-01-05T00:00:00Z" }, on), { text: "Invited Jan 5, 2027, not signed in yet", cls: "pill-warning", send: "Send it again" });
  assert.equal(signInStatus({ joined: false, invitedAt: null }, on).send, "Send the invitation");
});
