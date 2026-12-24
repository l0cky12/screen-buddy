/* global self, caches, fetch, URL, Request */
const prefix = "screen-buddy-lessons-";
const cacheName = prefix + self.manifest.build;
const assets = new Set(self.manifest.assets);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) =>
        cache.addAll(
          ["/", ...assets].map(
            (path) => new Request(path, { cache: "reload", credentials: "omit" }),
          ),
        ),
      ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter(
        (key) => key.startsWith(prefix) && key !== cacheName,
      );
      await Promise.all(old.map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const { origin, pathname } = new URL(request.url);
  if (origin !== self.location.origin) return;

  // Always request the current page online. Never cache an API response,
  // a user-selected image, a route payload or a personalized navigation.
  if (request.mode === "navigate" && pathname === "/") {
    event.respondWith(
      fetch(request).catch(async () => {
        const page = await (await caches.open(cacheName)).match("/");
        if (!page) throw new Error("The offline lesson is unavailable.");
        return page;
      }),
    );
  } else if (assets.has(pathname)) {
    event.respondWith(
      caches.open(cacheName).then(async (cache) => (await cache.match(pathname)) ?? fetch(request)),
    );
  }
});
