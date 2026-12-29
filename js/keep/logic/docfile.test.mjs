// node --test js/keep/logic/docfile.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DOC_KINDS, DOC_MAX, DOC_NAME_MAX, DOC_TYPES, documentProblem, downloadName, savedName, storedPath, kindLabel, typeOfFile } from "./docfile.js";

const bytes = (...parts) => Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : [p])));
const PDF = bytes("%PDF-1.7");

test("typeOfFile reads the contents, not the name", () => {
  assert.equal(typeOfFile(PDF), "application/pdf");
  assert.equal(typeOfFile(bytes(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg");
  assert.equal(typeOfFile(bytes(0x89, "PNG", 0x0d)), "image/png");
  assert.equal(typeOfFile(bytes("RIFF", 1, 2, 3, 4, "WEBPVP8 ")), "image/webp");
  for (const other of [bytes("<html>"), bytes("RIFF", 1, 2, 3, 4, "WAVE"), bytes("PK"), bytes(), bytes(" %PDF-")]) assert.equal(typeOfFile(other), "");
});

test("documentProblem names the file and says why", () => {
  assert.equal(documentProblem({ name: "dec.pdf", size: 10 }, PDF), "");
  assert.equal(documentProblem({ name: "dec.pdf", size: DOC_MAX }, PDF), "");
  assert.match(documentProblem({ name: "dec.pdf", size: DOC_MAX + 1 }, PDF), /^dec\.pdf is larger than 10 MB/);
  assert.match(documentProblem({ name: "dec.pdf", size: 0 }, bytes()), /empty/);
  assert.match(documentProblem({ name: "dec.pdf", size: 10 }, bytes("<html>")), /^dec\.pdf is not a PDF or a photo/);
});

test("downloadName keeps the page's words and is safe as a file name", () => {
  assert.equal(downloadName({ name: "ID card, Tesla", type: "image/png" }), "ID card, Tesla.png");
  assert.equal(downloadName({ name: "../2026/27: policy?", type: "application/pdf" }), "2026 27 policy.pdf");
  assert.equal(downloadName({ name: " .. ", type: "application/pdf" }), "document.pdf");
});

test("an unknown kind still reads as something", () => { assert.equal(kindLabel("passport"), "Other document"); });

test("the page's kinds, types and limits are the database's", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261229015251_policy_documents.sql", import.meta.url), "utf8");
  const list = (re) => [...sql.match(re)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(list(/check \(kind in \(([^)]+)\)/), Object.keys(DOC_KINDS).sort());
  assert.deepEqual(list(/check \(file_type in \(([^)]+)\)/), Object.keys(DOC_TYPES).sort());
  assert.deepEqual(list(/array\[([^\]]+)\]/), Object.keys(DOC_TYPES).sort());
  assert.ok(sql.includes(`false, ${DOC_MAX},`), "the size limit");
  assert.ok(sql.includes(`between 1 and ${DOC_NAME_MAX})`), "the name length");
});

test("a sent file is saved under a name whose ending it may carry", () => {
  for (const ok of ["Claim photo.jpg", "IMG_1.HEIC", "a.b.pdf", "scan.jfif"]) assert.equal(savedName(ok), ok);
  assert.equal(savedName("Claim.pdf.exe"), "Claim.pdf.exe.pdf");
  assert.equal(savedName("form.html"), "form.html.pdf");
  assert.equal(savedName("Claim\u202efdp.exe"), "Claim fdp.exe.pdf", "nothing turns the ending around");
  assert.equal(savedName("../x.pdf"), "x.pdf");
  assert.equal(savedName(""), "document.pdf");
});

test("a stored path never leaves its folder", () => {
  const id = "10000000-0000-4000-8000-000000000001";
  assert.ok(storedPath(`${id}/${id}/Claim..photo-1.jpg`));
  for (const bad of ["", null, id, `${id}/../../auth/v1/logout`, `${id}/./x.pdf`, `${id}//x.pdf`, `${id}/x.pdf?scope=global`, `${id}/x#y`, `${id}/%2e%2e/x`, `${id}/..\\x`]) assert.equal(storedPath(bad), false, String(bad));
});
