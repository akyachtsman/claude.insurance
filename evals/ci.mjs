// evals/ci.mjs — runs the steps named in evals/request.json on a GitHub runner, where the
// test key lives, and keeps everything it learns out of the public log: each step's output
// goes to a file under evals/out/, which the workflow seals before it uploads it.
// The public log gets only whether the key is set and how many steps ended cleanly.
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const request = JSON.parse(readFileSync(join(here, "request.json"), "utf8"));
const out = join(here, "out");
mkdirSync(out, { recursive: true });
const log = join(out, "log.txt");

const hasKey = Boolean(process.env.INS_EVAL_ANTHROPIC_KEY);
console.log(`test key: ${hasKey ? "set" : "NOT set"}`);
appendFileSync(log, `request ${request.id}\nkey ${hasKey ? "set" : "not set"}\n`);

// Only the test scripts in this folder can be named.
const ALLOWED = /^(help|pdf)\/(run|grade)\.mjs$/;
const env = { ...process.env, INS_EVAL_LEDGER: join(out, "ledger.jsonl"), INS_EVAL_CEILING: String(Number(request.ceiling) || 1) };
let clean = 0, failed = 0;
for (const [script, ...args] of hasKey ? request.steps : []) {
  if (!ALLOWED.test(script) || args.some((a) => typeof a !== "string")) { failed++; appendFileSync(log, `\n== refused: ${script}\n`); continue; }
  appendFileSync(log, `\n== ${script} ${args.join(" ")}\n`);
  const res = spawnSync(process.execPath, [join(here, script), ...args], { cwd: here, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 40 * 60_000 });
  appendFileSync(log, `${res.stdout ?? ""}\n${res.stderr ?? ""}\nexit ${res.status}\n`);
  if (res.status === 0) clean++; else failed++;
}
console.log(`steps: ${clean} ended cleanly, ${failed} did not`);
if (!hasKey || failed) process.exitCode = 1;
