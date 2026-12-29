import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TITLES, pageTitle } from "./titles.js";

const main = readFileSync(new URL("./portal.js", import.meta.url), "utf8");
const body = (name) => main.slice(main.indexOf(`async function ${name}(`)).split("\n}\n")[0];
const routes = (src) => [...src.matchAll(/case "([\w-]+)":|sub === "([\w-]+)"/g)].map((m) => m[1] || m[2]);
const home = "Harborline Insurance — Understand your coverage";

test("every signed-in route has a title, and no title is for a route that is gone", () => {
  for (const [area, fn] of [["keep", "dispatchKeep"], ["desk", "dispatchDesk"]]) {
    const found = routes(body(fn));
    assert.ok(found.length > 10, `${fn} was not read`);
    assert.deepEqual([...new Set(["", ...found])].sort(), Object.keys(TITLES[area]).sort(), fn);
  }
});

test("a signed-in page is named for its kind, never its record", () => {
  assert.equal(pageTitle(["keep", "policy", "p1"], { heading: "Homeowners (HO-3)", home }), "Policy — The Keep");
  assert.equal(pageTitle(["desk", "client", "c1"], { heading: "Avery Harlow", home }), "Client — Broker desk");
  assert.equal(pageTitle(["keep"], { heading: "Welcome back, Avery", home }), "Home — The Keep");
  assert.equal(pageTitle(["keep", "toString"], { home }), "Home — The Keep");
});

test("a public page and a sign-in card use their heading", () => {
  assert.equal(pageTitle(["coverage", "home"], { heading: "Homeowners insurance", home }), "Homeowners insurance — Harborline Insurance");
  assert.equal(pageTitle(["keep", "policy", "p1"], { heading: "Welcome to the Keep", signIn: true, home }), "Welcome to the Keep — Harborline Insurance");
  assert.equal(pageTitle([], { heading: "Understand your coverage before you ever talk to anyone.", home }), home);
  assert.equal(pageTitle(["foo"], { heading: "Understand your coverage", home }), home);
  assert.equal(pageTitle(["summary"], { heading: "", home }), home);
  assert.equal(pageTitle(["qualify"], { heading: "Do you own or rent your home?", home }), "Find coverage — Harborline Insurance");
});
