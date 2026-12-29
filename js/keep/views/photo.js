// keep/views/photo.js — a picked photo or receipt, made ready to send. A photo is redrawn
// smaller as a JPEG, which also drops what a phone hides in it, such as where it was taken.
import { PDF_MAX, fitWithin } from "../logic/inventory.js";

const isPdf = async (file) => new TextDecoder("latin1").decode(await file.slice(0, 5).arrayBuffer()) === "%PDF-";

// → { ok, file } or { ok: false, error }. The file's own bytes decide what it is.
export async function readyToSend(file, { pdf = false } = {}) {
  const refuse = (why) => ({ ok: false, error: `${file.name || "That file"} ${why}` });
  try {
    if (await isPdf(file)) {
      if (!pdf) return refuse("is a PDF. Add it as a receipt instead.");
      if (file.size > PDF_MAX) return refuse("is over 5 MB. Try a photo of it.");
      return { ok: true, file: new Blob([file], { type: "application/pdf" }) };
    }
    const picture = await decode(file);
    const canvas = document.createElement("canvas");
    const { width, height } = fitWithin(picture.naturalWidth, picture.naturalHeight);
    Object.assign(canvas, { width, height });
    const pen = canvas.getContext("2d");
    pen.fillStyle = "#fff"; // behind a see-through picture, where a JPEG would be black
    pen.fillRect(0, 0, width, height);
    pen.drawImage(picture, 0, 0, width, height);
    const jpeg = await new Promise((done) => { canvas.toBlob(done, "image/jpeg", 0.8); });
    if (jpeg) return { ok: true, file: jpeg };
  } catch { /* not a picture this browser can open */ }
  return refuse("couldn't be read as a photo. Try a JPEG or PNG.");
}

// An <img> turns a phone's photo the right way up in every browser this app supports.
async function decode(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth) throw new Error("no size");
    return img;
  } finally { URL.revokeObjectURL(url); }
}
