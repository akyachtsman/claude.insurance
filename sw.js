// sw.js — opens the ID cards saved on this device when there is no connection. The Keep
// registers it only for someone who turns that on (js/keep/views/saved-cards.js) and
// removes it at sign-out. It keeps the page below and nothing else: every other request
// goes to the network untouched, so a deploy is never held back by a stored copy.

const CACHE = "keep-cards";
const FILES = ["id-cards.html", "js/cards-page.js", "js/keep/card-store.js", "styles/tokens.css"]
  .map((file) => new URL(file, self.registration.scope).href);

const fill = async () => (await caches.open(CACHE)).addAll(FILES.map((url) => new Request(url, { cache: "reload" })));
const saved = async (url) => (await caches.open(CACHE)).match(url);

self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(fill()); });
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
// The Keep asks for this each time it checks the cards, so the page stays current.
self.addEventListener("message", (e) => { if (e.data === "refresh") e.waitUntil(fill()); });

self.addEventListener("fetch", (e) => {
  const url = e.request.url.split("#")[0];
  // The app asks for its own files with ?v=, so these exact addresses are the page's alone.
  if (FILES.includes(url)) e.respondWith(saved(url).then((hit) => hit || fetch(e.request)));
  else if (e.request.mode === "navigate") {
    // Past the browser's own copy of the app's page: with no connection that one opens to
    // an error, and the cards are never offered.
    e.respondWith(fetch(e.request, { cache: "no-cache" }).catch(async () => (await saved(FILES[0])) || Response.error()));
  }
});
