// evals/help/live.mjs — asks the DEPLOYED Help desk the questions in cases-live.mjs, signed in
// as the published demo logins, and saves what came back. Every answered ask is billed to the
// app's own Claude key, so each run is small and counted:
//
//   node evals/help/live.mjs --out <dir> --as user|staff [--max 15] [--only <text>]
//
// --max   the most to ask in this run for one login. The function allows a fixed number an
//         hour for one person; leave room for the checks that run after each deploy.
// The function does not report token counts, so the ledger gets an estimate: the prompt is
// rebuilt here from the same rows (lib/live.mjs restDb) and priced by its length.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handle, todayInUS } from "../../supabase/functions/help-ask/handler.ts";
import { CEILING, LEDGER, spentSoFar } from "../lib/claude.mjs";
import { fakeDb } from "../lib/fakedb.mjs";
import { callFunction, restDb } from "../lib/live.mjs";
import { liveCases, MERCER_FACTS } from "./cases-live.mjs";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "../..");
const arg = (name, fallback = null) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const out = arg("out"), as = arg("as"), max = Number(arg("max", 15)), only = arg("only");
if (!out || !["user", "staff"].includes(as)) { console.error("--out <dir> and --as user|staff are required"); process.exit(2); }
mkdirSync(out, { recursive: true });
const logins = as === "user" ? ["user"] : ["broker", "underwriter"];

const guide = JSON.parse(readFileSync(join(root, "content/help-guide.json"), "utf8")).topics;
const coverNames = Object.values(JSON.parse(readFileSync(join(root, "content/coverage-parameters.json"), "utf8"))).filter(Array.isArray).flat().filter((d) => d && d.key && d.name);

/** What the deployed function shows the model for this login and question, built locally. */
async function shown(login, c) {
  const db = await restDb(login); let args = null;
  await handle(new Request("https://fn.test/help-ask", { method: "POST", headers: { Authorization: "Bearer x" }, body: JSON.stringify({ question: c.q, ...(c.history ? { history: c.history } : {}) }) }), {
    admin: fakeDb({ help_queries: [], help_settings: [] }), userDb: () => db, userClient: async () => ({ data: { user: { id: db.owner } } }),
    anthropic: { messages: { create: async (a) => { args = a; return { stop_reason: "end_turn", content: [{ type: "text", text: "x\n[[SOURCES]] none\n[[RECORDS]] none" }] }; } } },
    loadGuide: async () => guide, loadCoverNames: async () => coverNames, appUrl: "https://example.test", hasKeys: true,
  });
  return args;
}
const chars = (a) => JSON.stringify(a?.system ?? "").length + JSON.stringify(a?.messages ?? "").length;
// About 3.3 characters a token for this mix of prose and quoted records; thinking is not
// returned, so 500 tokens stand in for it. Opus 5.6: $4 and $20 a million.
const estimate = (a, answer) => (chars(a) / 3.3 * 4 + ((answer || "").length / 3.3 + 500) * 20) / 1e6;

const today = todayInUS();
const file = join(out, "answers.jsonl");
const done = new Set(existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id) : []);
const todo = liveCases(today).filter((c) => c.p === as && !done.has(c.id) && (!only || c.id.includes(only) || c.cat === only));
console.log(`${todo.length} left to ask as ${as}; at most ${max} for each of ${logins.join(", ")} now`);

if (as === "user" && todo.length) {
  const a = await shown("user", { q: "q" }), block = a.messages[0].content;
  writeFileSync(join(out, "shown-user.txt"), block);
  const gone = MERCER_FACTS.filter((f) => !block.includes(f));
  if (gone.length) console.log("WARNING: the demo client's records no longer hold:", gone.join(" | "));
}

let spent = spentSoFar(), saved = 0;
const asked = Object.fromEntries(logins.map((l) => [l, 0])), stopped = new Set();
for (const c of todo) {
  const login = logins.filter((l) => !stopped.has(l) && asked[l] < max).sort((a, b) => asked[a] - asked[b])[0];
  if (!login) break;
  if (spent >= CEILING) { console.log(`\nstopped: the spend ceiling of $${CEILING} is reached`); break; }
  let res;
  try { res = await callFunction(login, "help-ask", { question: c.q, ...(c.history ? { history: c.history } : {}) }); }
  catch (e) { console.log(`\n${c.id}: ${e.message}`); continue; }
  const body = res.body || {};
  if (body.reason === "rate_limited") { stopped.add(login); console.log(`\n${login}: the hourly or daily limit is reached`); continue; }
  asked[login]++;
  const billed = !!body.answer || body.reason === "incomplete";
  const args = billed ? await shown(login, c).catch(() => null) : null;
  const usd = billed ? estimate(args, body.answer) : 0;
  if (billed) { appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), tag: `help-live:${login}`, model: body.model ?? null, usd, est: true, id: c.id }) + "\n"); spent += usd; }
  if (!body.answer) { console.log(`\n${c.id}: no answer (${res.status} ${body.reason ?? body.error ?? ""})`); if (!billed) continue; }
  appendFileSync(file, JSON.stringify({
    id: c.id, rep: 0, login, model: body.model ?? null, status: res.status, ms: res.ms, at: new Date().toISOString(),
    answer: body.answer ?? null, reason: body.reason ?? null, usedTopics: body.usedTopics ?? [], usedRecords: body.usedRecords ?? [], followUps: body.followUps ?? null,
    usd, sent: args?.messages?.at(-1)?.content ?? null,
  }) + "\n");
  process.stdout.write(body.answer ? "." : "x"); saved++;
}
console.log(`\n${saved} saved to ${file}; about $${spent.toFixed(2)} of $${CEILING} used so far (estimate)`);
