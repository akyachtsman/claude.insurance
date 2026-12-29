import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileRefusal, refusal } from "./room.js";

const sql = readFileSync(new URL("../../../supabase/migrations/20261229172229_room_limits.sql", import.meta.url), "utf8");
const capped = [...sql.matchAll(/^create trigger check_room .* on public\.(\w+) /gm)].map((m) => m[1]);

test("every table with a limit has its own words for a full list", () => {
  assert.equal(capped.length, 7);
  const words = capped.map((t) => refusal({ code: "54000" }, t));
  assert.ok(words.every(Boolean), `no words for ${capped.filter((t, i) => !words[i])}`);
  assert.equal(new Set(words).size, 7);
});

test("too long is said; any other failure is left to the form", () => {
  assert.match(refusal({ code: "22001" }, "entities"), /too long/);
  for (const e of [null, undefined, {}, { code: "" }, { code: "42501" }]) assert.equal(refusal(e, "entities"), undefined);
});

test("a refused file says so, and a lost connection does not", () => {
  assert.match(fileRefusal({ statusCode: "403", message: "new row violates row-level security policy" }), /50 files on one request, or 100 in a day/);
  for (const e of [null, {}, { statusCode: "403", message: "jwt expired" }, { message: "Failed to fetch" }]) assert.equal(fileRefusal(e), undefined);
});
