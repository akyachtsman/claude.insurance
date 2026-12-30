// sending.js — whether a save, a message or an upload is still on its way, so that a
// reload can ask first. js/supabase.js sends everything through `tracked`.
let running = 0;
export const sending = () => running > 0;

export async function tracked(url, options) {
  if (/^(GET|HEAD)$/i.test(options?.method || "GET")) return fetch(url, options);
  running += 1;
  try { return await fetch(url, options); } finally { running -= 1; }
}
