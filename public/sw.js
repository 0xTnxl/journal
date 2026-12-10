// Offline support: app shell + hashed assets + music are cached as they are used.
const APP = "journal-v1";
const MUSIC = "journal-music-v1";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.add("/")).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== APP && k !== MUSIC).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(req, fallback) {
  const cache = await caches.open(APP);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return (await cache.match(req)) || (fallback && (await cache.match(fallback))) || Response.error();
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

  // music: cache the whole file the first time it plays, serve it offline afterwards
  if (url.pathname.startsWith("/music/") && !url.pathname.endsWith(".json")) {
    e.respondWith(
      (async () => {
        const cache = await caches.open(MUSIC);
        const hit = await cache.match(url.pathname);
        if (hit) return hit;
        const res = await fetch(url.pathname); // full file, not a range request
        if (res.ok) cache.put(url.pathname, res.clone());
        return res;
      })(),
    );
    return;
  }

  // hashed build assets never change
  if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(
      caches.open(APP).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  e.respondWith(networkFirst(req, req.mode === "navigate" ? "/" : undefined));
});
