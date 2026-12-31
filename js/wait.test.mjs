// Run: node --test js/wait.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LIMIT, noAnswer, timeLimit } from "./wait.js";

const ROOT = new URL(".", import.meta.url);
const views = readdirSync(ROOT, { recursive: true }).filter((f) => f.endsWith(".js") && !f.startsWith("vendor"));

test("an act that could be done twice says to check first; one that can't, to try again", () => {
  for (const words of ["Saving…", "Sending…", "Adding…", "Uploading…", "Removing…", "Deleting…"]) assert.match(noAnswer(words), /check that first/);
  for (const words of ["Loading…", "Checking…", "Getting the file…", "Signing in…"]) assert.doesNotMatch(noAnswer(words), /check that first/);
  assert.match(noAnswer("Updating…"), /Reload/);
  assert.match(noAnswer("Reading… up to 2 minutes"), /another reading/);
});

test("the limit runs once, and not when the answer came in time", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let over = 0;
  timeLimit(() => { over += 1; });
  timeLimit(() => { over += 10; })();
  t.mock.timers.tick(LIMIT.act * 1000 - 1);
  assert.equal(over, 0);
  t.mock.timers.tick(LIMIT.act * 1000);
  assert.equal(over, 1);
});

// A button made busy any other way waits for ever.
test("only setButtonBusy calls House.busy", () => {
  const calls = views.filter((f) => /House\.busy\(/.test(readFileSync(new URL(f, ROOT), "utf8")));
  assert.deepEqual(calls.map((f) => f.replaceAll("\\", "/")), ["keep/views/shell.js"]);
});
