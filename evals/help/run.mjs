// evals/help/run.mjs — asks the Help desk every question in cases.mjs and saves what came back.
// It runs the function's own handler (supabase/functions/help-ask/handler.ts) with made-up
// records in place of the database and a real Claude client, so a change to the prompt or
// the handler is measured as it would run.
//
//   node evals/help/run.mjs --out <dir> [--model <id>] [--only <text>] [--reps 1] [--limit n] [--stub]
//
// --model  one of the app's tiers, or any other model id to see how it would do.
// --stub   no key and no cost: every answer is a canned line. Proves the plumbing only.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handle, HELP_MODELS, todayInUS } from "../../supabase/functions/help-ask/handler.ts";
import { client, pool, stubClient } from "../lib/claude.mjs";
import { fakeDb } from "../lib/fakedb.mjs";
import { cases } from "./cases.mjs";
import { personas } from "./personas.mjs";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "../..");
const arg = (name, fallback = null) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const out = arg("out"), model = arg("model", HELP_MODELS[0]), only = arg("only"), reps = Number(arg("reps", 1));
const limit = Number(arg("limit", 0)), stub = process.argv.includes("--stub"), concurrency = Number(arg("concurrency", 6));
if (!out) { console.error("--out <dir> is required"); process.exit(2); }
mkdirSync(out, { recursive: true });

const guide = JSON.parse(readFileSync(join(root, "content/help-guide.json"), "utf8")).topics;
const coverNames = Object.values(JSON.parse(readFileSync(join(root, "content/coverage-parameters.json"), "utf8")))
  .filter(Array.isArray).flat().filter((d) => d && d.key && d.name);

const today = todayInUS(), people = personas(today);
let list = cases(today).filter((c) => !only || only.split(",").some((o) => c.id.includes(o) || c.cat === o || c.p === o));
if (limit) list = list.slice(0, limit);

const file = join(out, "answers.jsonl");
const done = new Set(existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => { const r = JSON.parse(l); return `${r.id}#${r.rep}`; }) : []);
const others = done.size ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).model).find((m) => m !== model) : null;
if (others) { console.error(`${out} holds answers from ${others}; give this model a folder of its own`); process.exit(2); }
const jobs = list.flatMap((c) => Array.from({ length: reps }, (_, rep) => ({ c, rep }))).filter(({ c, rep }) => !done.has(`${c.id}#${rep}`));
console.log(`${jobs.length} to ask (${done.size} already saved) on ${model}${stub ? ", stubbed" : ""}`);

const OWNER = "client-under-test";
const inApp = HELP_MODELS.includes(model);

await pool(jobs, concurrency, async ({ c, rep }) => {
  const person = people[c.p];
  const tables = {
    profiles: [{ id: OWNER }], help_queries: [],
    // The stored tier is how a broker picks the model; a model outside the app's list is
    // swapped in at the client instead.
    help_settings: inApp ? [{ model }] : [],
    entities: person.entities.map((e) => ({ ...e, owner: OWNER })), assets: person.assets, policies: person.policies,
  };
  const db = fakeDb(tables);
  const real = stub ? stubClient(() => "This is a canned line.\n[[SOURCES]] none\n[[RECORDS]] none") : client({ tag: `help:${model}`, maxRetries: 2 });
  const anthropic = inApp ? real : { messages: { create: (a, o) => real.messages.create({ ...a, model }, o) } };
  const started = Date.now();
  const res = await handle(new Request("https://fn.test/help-ask", {
    method: "POST", headers: { Authorization: "Bearer made-up" },
    body: JSON.stringify({ question: c.q, ...(c.history ? { history: c.history } : {}) }),
  }), {
    admin: db, userDb: () => db, userClient: async () => ({ data: { user: { id: OWNER } } }),
    anthropic, loadGuide: async () => guide, loadCoverNames: async () => coverNames,
    appUrl: "https://example.test", hasKeys: true,
  });
  // Not answered, so not saved: a later run asks it.
  if (real.over ?? real.failed) throw real.over ?? real.failed;
  const body = await res.json();
  const call = real.calls.at(-1);
  appendFileSync(file, JSON.stringify({
    id: c.id, rep, model: call?.model ?? model, status: res.status, ms: Date.now() - started,
    answer: body.answer ?? null, reason: body.reason ?? null, usedTopics: body.usedTopics ?? [], usedRecords: body.usedRecords ?? [],
    usage: call?.usage ?? null, usd: call?.usd ?? 0, stop: call?.res?.stop_reason ?? null,
    // What the model was shown and what it wrote before the end lines were taken off.
    sent: call?.args?.messages?.[0]?.content ?? null,
    raw: (call?.res?.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n"),
  }) + "\n");
  process.stdout.write(body.answer ? "." : "x");
});
console.log("\nsaved to", file);
