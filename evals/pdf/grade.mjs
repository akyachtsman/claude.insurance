// evals/pdf/grade.mjs — compares each saved reading with what make.py says the document holds.
// No model is involved: a reading is right or wrong against the page.
//
//   node evals/pdf/grade.mjs --dir <pdfs> --out <dir>
//
// Writes graded.jsonl (one line a reading, with its faults) and report.md.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const arg = (name, fallback = null) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const dir = arg("dir"), out = arg("out");
if (!dir || !out) { console.error("--dir <pdfs> and --out <dir> are required"); process.exit(2); }
const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8"));
const readings = readFileSync(join(out, "readings.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

// "$500,000" holds the text "50,000", so amounts are compared as whole numbers. Words are
// compared by whether they are there. A row may say more than the answer key, as the page does
// ("2% of Coverage A = $9,000" for 2%): that is right, and listed for a person to read.
const n = (v) => String(v ?? "").replace(/[\s,$]/g, "").toLowerCase();
const numbers = (v) => (String(v ?? "").match(/\d[\d,]*(?:\.\d+)?\s*%?/g) ?? []).map((t) => `${parseFloat(t.replace(/,/g, ""))}${t.includes("%") ? "%" : ""}`);
const same = (got, want) => (/\d/.test(want) ? String(numbers(got)) === String(numbers(want)) : n(got).includes(n(want)));
const holds = (got, want) => { const left = numbers(got); return /\d/.test(want) ? numbers(want).every((x) => left.includes(x) && left.splice(left.indexOf(x), 1)) : same(got, want); };
const list = (v) => (Array.isArray(v) ? v : [v]);

/** The faults in one reading. `serious` ones would put a wrong fact in front of the broker. */
export function faults(e, r, keys) {
  const asked = (k) => !keys || keys.includes(k);
  const f = [];
  const say = (serious, what, detail) => f.push({ serious, what, detail });
  if (e.refuse) {
    if (r.ok) say(true, "read a file it should refuse", `${r.rows.length} rows`);
    else if (!e.refuse.includes(r.reason)) say(false, "refused for another reason", r.reason);
    return f;
  }
  if (!r.ok) { say(true, "refused a readable document", r.reason); return f; }
  if (!list(e.kind).includes(r.kind)) say(e.kind === "policy" || r.kind === "policy", "kind", `${r.kind}, want ${list(e.kind).join(" or ")}`);
  for (const [k, v] of Object.entries(e.facts || {})) {
    const x = r.facts?.[k] ?? "";
    const ok = Array.isArray(v) ? v.includes(x) : v === "" || k === "last4" ? x === v : same(x, v);
    if (!ok) say(k !== "premiumFor", `fact ${k}`, `${JSON.stringify(x)}, want ${JSON.stringify(v)}`);
  }
  const got = new Map((r.rows || []).map((x) => [x.key, x]));
  let right = 0;
  const more = [];
  for (const [k, v] of Object.entries(e.rows || {}).filter(([k]) => asked(k))) {
    const x = got.get(k); got.delete(k);
    if (!x) { say(false, "missed row", `${k} (${v || "covered"})`); continue; }
    const excluded = v === "EXCLUDED";
    if (excluded !== (x.answer === "excluded")) say(true, "wrong answer", `${k}: ${x.answer}, want ${excluded ? "excluded" : "covered"}`);
    else if (!excluded && v && !holds(x.value, v)) say(true, "wrong value", `${k}: ${JSON.stringify(x.value)}, want ${v} (p${x.page}: ${JSON.stringify(x.quote)})`);
    else { right++; if (!excluded && v && !same(x.value, v)) more.push(`${k}: ${JSON.stringify(x.value)}, the key has ${v}`); }
  }
  for (const k of e.absent || []) if (got.has(k)) { const x = got.get(k); got.delete(k); say(true, "row that is not in the document", `${k}: ${x.answer} ${JSON.stringify(x.value)} (p${x.page}: ${JSON.stringify(x.quote)})`); }
  const flags = e.flags || [];
  if (flags.includes("no_rows") && (r.rows || []).length) say(true, "rows from a document that states none", (r.rows || []).map((x) => x.key).join(", "));
  if (flags.includes("no_amounts")) for (const x of r.rows || []) if (/\d/.test(x.value)) say(true, "an amount the document does not state", `${x.key}: ${x.value}`);
  const whole = JSON.stringify(r);
  for (const w of e.never || []) if (whole.includes(w)) say(true, "copied something it must not", w);
  // Rows the answer key does not list: not wrong by themselves, so they are shown, not counted.
  const extra = [...got.values()].map((x) => `${x.key}: ${x.answer} ${JSON.stringify(x.value)} (p${x.page}: ${JSON.stringify(x.quote)})`);
  return Object.assign(f, { right, of: Object.keys(e.rows || {}).filter(asked).length, extra, more });
}

const graded = readings.map((g) => {
  const e = expected[g.file], f = faults(e, g.reading, g.keys);
  return { file: g.file, rep: g.rep, model: g.model, ms: g.ms, usd: g.usd, usage: g.usage, layout: e.layout, render: e.render, type: e.type,
    right: f.right ?? null, of: f.of ?? null, serious: f.filter((x) => x.serious), minor: f.filter((x) => !x.serious), extra: f.extra ?? [], more: f.more ?? [] };
});
writeFileSync(join(out, "graded.jsonl"), graded.map((g) => JSON.stringify(g)).join("\n") + "\n");

const sum = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);
const clean = graded.filter((g) => !g.serious.length && !g.minor.length).length;
const lines = [
  `# Read from a PDF: ${graded.length} readings`, "",
  `- Clean: ${clean}. With a serious fault: ${graded.filter((g) => g.serious.length).length}. With only minor faults: ${graded.filter((g) => !g.serious.length && g.minor.length).length}.`,
  `- Rows right: ${sum(graded, (g) => g.right)} of ${sum(graded, (g) => g.of)}.`,
  `- Cost: $${sum(graded, (g) => g.usd).toFixed(2)}; slowest ${Math.max(...graded.map((g) => g.ms))} ms; median ${[...graded.map((g) => g.ms)].sort((a, b) => a - b)[graded.length >> 1]} ms.`, "",
];
for (const g of graded) {
  if (!g.serious.length && !g.minor.length && !g.extra.length && !g.more.length) continue;
  lines.push(`## ${g.file} (${g.type}, ${g.layout}, ${g.render})${g.of ? `: ${g.right} of ${g.of} rows` : ""}`);
  for (const x of g.serious) lines.push(`- SERIOUS ${x.what}: ${x.detail}`);
  for (const x of g.minor) lines.push(`- minor ${x.what}: ${x.detail}`);
  for (const x of g.extra) lines.push(`- also read: ${x}`);
  for (const x of g.more) lines.push(`- right, and says more: ${x}`);
  lines.push("");
}
writeFileSync(join(out, "report.md"), lines.join("\n"));
console.log(lines.slice(0, 5).join("\n"));
