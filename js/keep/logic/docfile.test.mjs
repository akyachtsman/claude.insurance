// node --test js/keep/logic/docfile.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPdf, docLines, docName, docKind } from "./docfile.js";

test("docName / docKind read both legacy strings and typed { name, kind } records", () => {
  assert.equal(docName("Declarations page"), "Declarations page");
  assert.equal(docKind("Declarations page"), "");
  assert.equal(docName({ name: "Full policy", kind: "policy" }), "Full policy");
  assert.equal(docKind({ name: "Full policy", kind: "policy" }), "policy");
  assert.equal(docName(null), "");
  assert.equal(docName({}), "");
});

test("buildPdf: produces a structurally valid minimal PDF", () => {
  const pdf = buildPdf(["Declarations page", "Personal auto"]);
  assert.ok(pdf.startsWith("%PDF-1.4"), "PDF header");
  assert.ok(pdf.trimEnd().endsWith("%%EOF"), "EOF marker");
  assert.ok(pdf.includes("xref"), "xref table");
  assert.ok(pdf.includes("/Root 1 0 R"), "trailer root");
  assert.ok(pdf.includes("(Declarations page) Tj"), "renders the title");
  assert.ok(pdf.includes("(Personal auto) Tj"), "renders context");
});

test("buildPdf: escapes PDF special characters", () => {
  const pdf = buildPdf(["a (b) c\\d"]);
  assert.ok(pdf.includes("(a \\(b\\) c\\\\d) Tj"));
});

test("buildPdf: sanitizes non-ASCII so /Length stays byte-accurate", () => {
  const pdf = buildPdf(["Auto · Tesla — dec"]);
  assert.ok(!/[^\x00-\x7F]/.test(pdf), "no non-ASCII bytes leak in");
  // /Length must equal the actual content-stream byte length.
  const m = pdf.match(/<<\/Length (\d+)>>\nstream\n([\s\S]*?)\nendstream/);
  assert.ok(m, "has a content stream");
  assert.equal(Number(m[1]), m[2].length, "/Length matches stream length");
});

test("buildPdf: accepts a single string", () => {
  assert.ok(buildPdf("Solo").includes("(Solo) Tj"));
});

test("docLines: includes the name, context, and the demo disclaimer", () => {
  const lines = docLines("Full policy", ["Homeowners", "123 Marina Way"]);
  assert.equal(lines[0], "Full policy");
  assert.ok(lines.includes("Homeowners"));
  assert.ok(lines.some((l) => /placeholder/i.test(l)), "has the placeholder disclaimer");
});

test("docLines: drops empty context entries", () => {
  const lines = docLines("ID cards", ["Auto", "", null, undefined]);
  assert.deepEqual(lines.slice(0, 2), ["ID cards", "Auto"]);
});

test("buildPdf: the index points at every object, so a strict reader opens it", () => {
  const pdf = buildPdf(["Title", "Second", "Third"]);
  const start = Number(pdf.match(/startxref\n(\d+)\n%%EOF$/)[1]);
  const [, count, table] = pdf.slice(start).match(/^xref\n0 (\d+)\n([\s\S]*?)trailer\n<<\/Size \1\//);
  const entries = table.match(/.{18} \n/g);
  assert.equal(entries.length, Number(count));
  entries.slice(1).forEach((e, i) => assert.ok(pdf.slice(Number(e.slice(0, 10))).startsWith(`${i + 1} 0 obj\n`), `object ${i + 1}`));
});

test("buildPdf: the name is the heading and the lines run down the page", () => {
  const ops = [...buildPdf(["Title", "Second", "Third"]).matchAll(/F1 (\d+) Tf 72 (\d+) Td/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.ok(ops[0][0] > ops[1][0] && ops[1][0] === ops[2][0]);
  assert.ok(ops[0][1] - ops[1][1] > ops[1][1] - ops[2][1] && ops[2][1] < ops[1][1]);
});
