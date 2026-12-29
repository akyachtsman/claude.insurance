// evals/pdf/run.mjs — has "Read from a PDF" read every made-up document that make.py wrote,
// and saves each reading. It runs the function's own handler
// (supabase/functions/policy-read/handler.ts) with a stand-in database and a real Claude
// client, so a change to the prompt or the handler is measured as it would run.
//
//   node evals/pdf/run.mjs --dir <pdfs> --out <dir> [--model <id>] [--only <text>] [--reps 1] [--stub]
//
// The page sends the cover rows of the policy's asset type, and for a separate policy (flood,
// wind, earthquake) only that policy's own rows, as entryBands in js/desk/logic/cover-entry.js
// picks them. A document with a `line` in make.py is asked the same way here; --all-rows asks
// every row of the type instead.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handle, MODEL } from "../../supabase/functions/policy-read/handler.ts";
import { client, pool, stubClient } from "../lib/claude.mjs";
import { fakeDb } from "../lib/fakedb.mjs";
import { separateKinds } from "../../js/keep/logic/coverage-details.js";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "../..");
const arg = (name, fallback = null) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const dir = arg("dir"), out = arg("out"), model = arg("model", MODEL), only = arg("only"), reps = Number(arg("reps", 1));
const stub = process.argv.includes("--stub"), allRows = process.argv.includes("--all-rows"), concurrency = Number(arg("concurrency", 4));
if (!dir || !out) { console.error("--dir <pdfs> and --out <dir> are required"); process.exit(2); }
mkdirSync(out, { recursive: true });

const byType = JSON.parse(readFileSync(join(root, "content/coverage-parameters.json"), "utf8"));
const covers = Object.values(byType).filter(Array.isArray).flat().filter((d) => d && d.key && d.name);
const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8"));

const file = join(out, "readings.jsonl");
const done = new Set(existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => { const r = JSON.parse(l); return `${r.file}#${r.rep}`; }) : []);
const others = done.size ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).model).find((m) => m !== model) : null;
if (others) { console.error(`${out} holds readings from ${others}; give this model a folder of its own`); process.exit(2); }
const jobs = Object.keys(expected).filter((f) => !only || only.split(",").some((o) => f.includes(o)))
  .flatMap((f) => Array.from({ length: reps }, (_, rep) => ({ f, rep }))).filter(({ f, rep }) => !done.has(`${f}#${rep}`));
console.log(`${jobs.length} to read (${done.size} already saved) on ${model}${stub ? ", stubbed" : ""}`);

const POLICY = "00000000-0000-4000-8000-000000000001", STAFF = "broker-under-test";
const canned = JSON.stringify({ kind: "other", facts: { insurer: "", insured: "", last4: "", effective: "", renewal: "", premium: "", premiumFor: "" }, rows: [] });

await pool(jobs, concurrency, async ({ f, rep }) => {
  const { type, line, facts } = expected[f], defs = byType[type] || [];
  const kinds = line && !allRows ? separateKinds({ line, carrier: facts?.insurer ?? "", coverages: [], terms: {} }, type) : [];
  const own = defs.filter((d) => d.policy && kinds.includes(d.policy));
  const keys = (own.length ? own : defs).map((d) => d.key);
  const real = stub ? stubClient(() => canned) : client({ tag: `pdf:${model}`, maxRetries: 1 });
  const anthropic = model === MODEL ? real : { messages: { create: (a, o) => real.messages.create({ ...a, model }, o), countTokens: (a, o) => real.messages.countTokens({ ...a, model }, o) } };
  const started = Date.now();
  const res = await handle(new Request("https://fn.test/policy-read", {
    method: "POST", headers: { Authorization: "Bearer made-up" },
    body: JSON.stringify({ policyId: POLICY, keys, pdf: readFileSync(join(dir, f)).toString("base64") }),
  }), {
    admin: fakeDb({ policy_reads: [] }), userDb: () => fakeDb({ desk_policies: [{ id: POLICY }] }),
    userClient: async () => ({ data: { user: { id: STAFF } } }),
    anthropic, loadCovers: async () => covers, hasKeys: true,
  });
  if (real.over ?? real.failed) throw real.over ?? real.failed; // not read, so not saved: a later run reads it
  const reading = await res.json(), call = real.calls.at(-1);
  appendFileSync(file, JSON.stringify({
    file: f, rep, model: call?.model ?? model, status: res.status, ms: Date.now() - started, asked: keys.length, keys,
    reading, usage: call?.usage ?? null, usd: call?.usd ?? 0, stop: call?.res?.stop_reason ?? null,
  }) + "\n");
  process.stdout.write(reading.ok ? "." : "x");
});
console.log("\nsaved to", file);
