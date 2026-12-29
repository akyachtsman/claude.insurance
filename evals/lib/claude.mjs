// evals/lib/claude.mjs — the one place the tests reach Claude: the client, the price of
// each call, a ledger of what was spent, and a ceiling that stops a run before it passes it.
//
// The key is read from INS_EVAL_ANTHROPIC_KEY, never from ANTHROPIC_API_KEY: in a Claude
// Code session that name and ANTHROPIC_BASE_URL belong to the session itself.
import Anthropic from "@anthropic-ai/sdk";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

// Dollars for a million tokens, input and output. Cache reads and writes are priced from
// the input rate (0.1x and 1.25x); nothing here caches yet, so they only matter if it does.
export const PRICES = {
  "claude-fable-5-2": [8, 40],
  "claude-opus-5-6": [4, 20],
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-6": [2, 10],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};

export function costOf(model, usage) {
  const [inp, out] = PRICES[model] ?? PRICES["claude-fable-5-2"]; // unknown: assume the dearest
  const u = usage ?? {};
  return ((u.input_tokens ?? 0) * inp + (u.cache_read_input_tokens ?? 0) * inp * 0.1 +
    (u.cache_creation_input_tokens ?? 0) * inp * 1.25 + (u.output_tokens ?? 0) * out) / 1e6;
}

// One line per billed call, kept outside the repository so every session adds to the same
// total. An estimate from the published prices, not the bill.
export const LEDGER = process.env.INS_EVAL_LEDGER || "/mnt/project-files/evals/ledger.jsonl";
// Where the tests stop for good, over every run in the ledger.
export const CEILING = Number(process.env.INS_EVAL_CEILING || 30);
if (!(CEILING > 0 && CEILING < Infinity)) throw new Error("INS_EVAL_CEILING must be a number of dollars, such as 5");

export function spentSoFar() {
  if (!existsSync(LEDGER)) return 0;
  return readFileSync(LEDGER, "utf8").split("\n").filter(Boolean)
    .reduce((sum, line) => { try { return sum + (JSON.parse(line).usd || 0); } catch { return sum; } }, 0);
}

let spent = null;
const flying = new Set();
/** Read what is spent, and prove the ledger can be written: one that can't would hide the rest. */
export function openLedger() {
  if (spent != null) return spent;
  mkdirSync(dirname(LEDGER), { recursive: true });
  appendFileSync(LEDGER, "");
  return spent = spentSoFar();
}
export function record(entry) {
  openLedger();
  spent += entry.usd;
  appendFileSync(LEDGER, JSON.stringify(entry) + "\n");
}

export class OverBudget extends Error {
  constructor(total) { super(`the spend ceiling of $${CEILING} is reached ($${total.toFixed(2)} spent)`); this.name = "OverBudget"; }
}

/** A client whose every billed call lands in the ledger. `tag` says what the call was for. */
export function client({ tag, maxRetries = 2 } = {}) {
  const apiKey = process.env.INS_EVAL_ANTHROPIC_KEY;
  if (!apiKey) throw new Error("INS_EVAL_ANTHROPIC_KEY is not set");
  const sdk = new Anthropic({ apiKey, baseURL: "https://api.anthropic.com", maxRetries });
  openLedger();
  const calls = [], self = {};
  // A call that never got its answer (no connection, a rate limit, a fault on the other side)
  // says nothing about the case, so the runner must not save it. A refused document (400) does,
  // but not a 400 that says the account has no credit left.
  const noted = (e) => { if (![400, 413, 422].includes(e?.status) || /credit|billing/i.test(e?.message ?? "")) self.failed = e; return e; };
  const billed = async (kind, fn, args) => {
    // Near the ceiling, wait for the calls still out: each may cost up to fifteen cents.
    while (flying.size && spent + (flying.size + 1) * 0.15 > CEILING) await Promise.race(flying);
    // Kept as well as thrown: a function's own handle() turns what is thrown here into "no answer".
    if (spent >= CEILING) throw self.over = new OverBudget(spent);
    let landed;
    const out = new Promise((done) => { landed = done; });
    flying.add(out);
    const started = Date.now();
    let res;
    try { res = await fn(); self.failed = null; } catch (e) { throw noted(e); } finally { flying.delete(out); landed(); }
    const usd = costOf(res.model ?? args.model, res.usage);
    const call = { at: new Date().toISOString(), tag, kind, model: res.model ?? args.model, usage: res.usage, usd, ms: Date.now() - started, stop: res.stop_reason ?? null };
    record(call);
    calls.push({ ...call, args, res });
    return res;
  };
  return Object.assign(self, {
    calls,
    messages: {
      create: (args, opts) => billed("create", () => sdk.messages.create(args, opts), args),
      // Free, so not in the ledger.
      countTokens: (args, opts) => sdk.messages.countTokens(args, opts).catch((e) => { throw noted(e); }),
    },
  });
}

/** A stand-in that answers without a key or a cent, to prove a runner's plumbing. */
export function stubClient(reply) {
  const calls = [];
  return {
    calls,
    messages: {
      create: async (args) => {
        const res = { model: args.model, stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: "text", text: reply(args) }] };
        calls.push({ args, res, usd: 0, ms: 0, model: args.model, usage: res.usage });
        return res;
      },
      countTokens: async () => ({ input_tokens: 1000 }),
    },
  };
}

/** Run `work` over `items`, at most `limit` at once. One failure never stops the rest, and any
 *  item left undone is said and makes the step end as failed: a rerun picks it up. */
export async function pool(items, limit, work) {
  const out = new Array(items.length);
  let next = 0, stop = null;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && !stop) {
      const i = next++;
      try { out[i] = await work(items[i], i); }
      catch (e) { if (e instanceof OverBudget) stop = e; out[i] = { error: String(e?.message ?? e), status: e?.status ?? null }; }
    }
  }));
  if (stop) console.error(String(stop.message));
  const failures = out.filter((o) => o?.error), undone = failures.length + items.length - next;
  if (undone > 0) {
    process.exitCode = 1;
    console.error(`${undone} of ${items.length} not done. ${[...new Set(failures.map((f) => f.error))].slice(0, 5).join(" | ")}`);
  }
  return out;
}

/** The text of a reply, by block type: the first block can be a thinking block. */
export const textOf = (res) => (res?.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");

/** Ask for an answer in a fixed shape and get it back parsed, or null when it did not end cleanly. */
export async function structured(c, { model, system, user, schema, effort = "medium", maxTokens = 8000 }) {
  const res = await c.messages.create({
    model, max_tokens: maxTokens, system, messages: [{ role: "user", content: user }],
    output_config: { effort, format: { type: "json_schema", schema } },
  });
  if (res.stop_reason !== "end_turn") return { value: null, stop: res.stop_reason };
  try { return { value: JSON.parse(textOf(res)), stop: res.stop_reason }; } catch { return { value: null, stop: "unparsable" }; }
}
