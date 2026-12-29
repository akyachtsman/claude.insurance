// keep/logic/docfile.js — the files a broker keeps under a policy: what each is
// called, which files may be added, and the name one is saved under. Pure + tested.
// The same limits as the `policy-files` bucket (20261229015251_policy_documents.sql).

export const DOC_KINDS = Object.freeze({
  declarations: "Declarations page", policy: "Full policy", id_cards: "ID card", endorsement: "Endorsement",
  certificate: "Certificate of insurance", appraisal: "Appraisal", other: "Other document",
});
export const kindLabel = (kind) => DOC_KINDS[kind] || DOC_KINDS.other;

export const DOC_MAX = 10 * 1024 * 1024;
export const DOC_NAME_MAX = 120;
export const DOC_TYPES = Object.freeze({ "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" });

// What a file is by its first bytes, whatever it is called. "" when it is none of ours.
export function typeOfFile(bytes) {
  const at = (from, text) => [...text].every((c, i) => bytes[from + i] === c.charCodeAt(0));
  if (at(0, "%PDF-")) return "application/pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && at(1, "PNG")) return "image/png";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  return "";
}

// Why a file can't be added, or "".
export function documentProblem({ name, size }, bytes) {
  if (!size) return `${name} is empty.`;
  if (!typeOfFile(bytes)) return `${name} is not a PDF or a photo this can keep. Save it as a PDF, JPEG or PNG first.`;
  if (size > DOC_MAX) return `${name} is larger than 10 MB. Save a smaller copy and try again.`;
  return "";
}

// The name the file is saved under: what the page calls it, with its own ending.
export function downloadName({ name, type }) {
  const clean = String(name || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[ .]+|[ .]+$/g, "");
  return `${clean || "document"}.${DOC_TYPES[type] || "pdf"}`;
}
