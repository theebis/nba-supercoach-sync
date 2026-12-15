/* SCHOOPS offline layer (service worker). Keeps the site working on bad signal and lets it be installed.
   Rules, chosen so a deploy can never leave anyone stuck on an old version:
   - The page itself (index.html) and the data: network first; if the network fails or takes over 4 s,
     use the last saved copy. So you always get the newest version when you have signal.
   - Scripts/styles with a ?v=N version and icons: saved copy first (a new version has a new address).
   - Live scores (ESPN), analytics and everything else: straight to the network, never saved.
   Bump VERSION to clear old saved copies. */
const VERSION = "sclab-v27";
const SHELL = [
  "./", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png",
  "grain.js?v=2", "sclab.css?v=14", "sclab.js?v=4", "pricing.js?v=9",
  "court.js?v=52", "tradelab.js?v=70", "planner.js?v=10", "account.js?v=9",
  "briefing.js?v=9", "captains.js?v=14", "live.js?v=48", "schedule.js?v=4",
  "playerctx.js?v=2", "week.js?v=4", "trackrecord.js?v=1", "notify.js?v=12",
  "importmatch.js?v=18", "importer.js?v=25", "share.js?v=6", "rivals.js?v=22",
  "h2h.js?v=31", "edge.js?v=6", "season.js?v=16", "compare.js?v=3",
  "recap.js?v=7", "mobile.js?v=16"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const isData = (u) => /supercoach_data\.json$|\/history\/round_\d+\.json$|projection_params\.json$/.test(u.pathname);
const isVersioned = (u) => u.origin === self.location.origin && (u.searchParams.has("v") || u.pathname.includes("/icons/"));
const isPage = (req, u) => req.mode === "navigate" || (u.origin === self.location.origin && /\/$|index\.html$/.test(u.pathname));

// The same data file is fetched with a different ?cb= every time; save it under one name
const keyFor = (u) => (isData(u) ? u.origin + u.pathname : u.href);

async function networkFirst(req, u) {
  const cache = await caches.open(VERSION);
  try {
    const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 4000))]);
    if (res && res.ok) {
      cache.put(keyFor(u), res.clone());
      return res;
    }
    const hit = await cache.match(keyFor(u));
    if (hit) return hit;
    return res;
  } catch (err) {
    const hit = await cache.match(keyFor(u));
    if (hit) return hit;
    if (req.mode === "navigate") { const shell = await cache.match("./"); if (shell) return shell; }
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && res.ok) cache.put(req, res.clone());
  return res;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (isPage(req, u) || isData(u)) { e.respondWith(networkFirst(req, u)); return; }
  if (isVersioned(u)) { e.respondWith(cacheFirst(req)); return; }
  // everything else (ESPN live data, photos, analytics): normal network
});

// Phone notifications (late-out alerts, scripts/send_alerts.mjs via the data sync): show them, and open SCHOOPS on tap
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: "SC Lab", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "SC Lab", {
    body: d.body || "", tag: d.tag || undefined, data: { url: d.url || "./" }, icon: "icons/icon-192.png", badge: "icons/icon-192.png"
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const raw = (e.notification.data && e.notification.data.url) || "./";
  let url = "./";
  try {
    const parsed = new URL(raw, self.registration.scope);
    if (parsed.origin === self.location.origin) url = parsed.href;
  } catch (err) {}
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => c.url.startsWith(self.registration.scope));
    if (open) { open.focus(); return open.navigate ? open.navigate(url) : null; }
    return self.clients.openWindow(url);
  }));
});
