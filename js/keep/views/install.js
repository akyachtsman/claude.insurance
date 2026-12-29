// keep/views/install.js — "On your phone": put the Keep on a home screen. Where the
// browser offers to install it (Chrome, Edge) that is a button; elsewhere it is the
// two taps to do it by hand. Hidden once the Keep is running from a home screen.

import { el } from "../../dom.js";
import { detailGroup } from "./shell.js";

// The browser makes its offer once, soon after the page loads, so it is kept here
// until the Account page asks for it. js/main.js keeps one made before this file came.
let offer = window.HARBORLINE_INSTALL || null;
let redraw = () => {};
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); offer = e; redraw(); });
window.addEventListener("appinstalled", () => { offer = null; redraw(); });

export const installed = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
// An iPad reports itself as a Mac, and is told apart by its touch screen.
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export function installSection() {
  if (installed()) return null;
  const body = el("div", { class: "k-install" });
  redraw = () => {
    const how = offer ? "Open the Keep from an icon, without the browser around it."
      : isApple() ? "In Safari, tap Share, then Add to Home Screen."
        : "On your phone, open this site, then choose Add to Home screen in the browser's menu. On an iPhone it is under Share.";
    const button = offer && el("button", { class: "btn btn-secondary", attrs: { type: "button" }, text: "Install the Keep", on: { click: async () => {
      const asked = offer;
      offer = null;               // the browser lets each offer be used once
      await asked.prompt();
      redraw();
    } } });
    body.replaceChildren(...[el("p", { text: how }), button].filter(Boolean));
  };
  redraw();
  return detailGroup("home", "On your phone", [body]);
}
