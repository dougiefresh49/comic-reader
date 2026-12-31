/* Cache public reader routes only on explicit download. Online navigation
 * always gets live data. Hashed Next assets and comic media are cache-first.
 */
const CACHE_NAME = "comic-reader-v1";
const MEDIA = /^\/storage\/v1\/object\/public\/comic-(pages|audio)\//;
const READER_PAGE = /^\/book\/[^/]+\/[^/]+\/\d+$/;
const SHELF = /^\/(?:(?:book|series)\/[^/]+)?$/;
const isRoute = (path) => READER_PAGE.test(path) || SHELF.test(path);
const STATIC = /^\/(?:_next\/static\/|favicon\.ico$)/;
// Next's _rsc query varies with the originating page. Store a full route
// response (no router state header) separately from the HTML for cold opens.
const flightKey = (path) => path + "?_rsc=offline";

self.addEventListener("install", (e) => {
  e.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const { origin, pathname } = new URL(request.url);
  const local = origin === self.location.origin;
  const flight = request.headers.get("RSC") === "1";
  if (local && isRoute(pathname) && (flight || request.mode === "navigate")) {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const key = flight ? flightKey(pathname) : pathname;
        return (
          (await cache.match(key, { ignoreVary: true })) ?? Response.error()
        );
      }),
    );
    return;
  }

  const media = MEDIA.test(pathname);
  if (!media && !(local && STATIC.test(pathname))) return;
  event.respondWith(
    (async () => {
      // A browser that denies Cache Storage must still load the app online.
      const cache = await caches.open(CACHE_NAME).catch(() => null);
      const cached = await cache?.match(request).catch(() => null);
      if (cached) return cached;
      const fresh = await fetch(request);
      if (cache && media && fresh.status === 200) {
        cache.put(request, fresh.clone()).catch(() => {});
      }
      return fresh;
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (data?.type !== "PREFETCH" || !Array.isArray(data.urls)) return;
  event.waitUntil(prefetch(data.urls, event.ports[0]));
});

async function prefetch(urls, port) {
  let done = 0;
  let failed = 0;
  const assets = new Set();
  // Include the scripts and styles named in each document and the fonts
  // named in CSS. New builds give these files different hashes.
  async function download(cache, path) {
    const url = new URL(path, self.location.origin);
    const local = url.origin === self.location.origin;
    const route = local && isRoute(url.pathname);
    if (
      !route &&
      !MEDIA.test(url.pathname) &&
      !(local && STATIC.test(url.pathname))
    ) {
      throw new Error("Unexpected download URL");
    }
    const res = await fetch(url, { cache: "no-cache" });
    if (res.status !== 200 || res.redirected)
      throw new Error("Download failed");
    if (route || url.pathname.endsWith(".css")) {
      const text = await res.clone().text();
      if (
        route &&
        (!text.includes("/_next/static/chunks/") ||
          (READER_PAGE.test(url.pathname) &&
            !text.includes("data-reader-page")))
      ) {
        throw new Error("Incomplete page");
      }
      for (const [, asset] of text.matchAll(
        /(?:src="|href="|url\(["']?)(\/_next\/static\/[^"'()\s>]+|\/favicon\.ico)/g,
      )) {
        if (!assets.has(asset)) {
          assets.add(asset);
          urls.push(asset);
        }
      }
    }
    await cache.put(url, res);
    if (route) {
      const key = flightKey(url.pathname);
      const flight = await fetch(key, {
        headers: { RSC: "1" },
        cache: "no-cache",
      });
      if (
        !flight.ok ||
        !flight.headers.get("content-type")?.startsWith("text/x-component") ||
        (READER_PAGE.test(url.pathname) &&
          !(await flight.clone().text()).includes("data-reader-page"))
      ) {
        throw new Error("Missing navigation data");
      }
      await cache.put(key, flight);
    }
  }

  try {
    const cache = await caches.open(CACHE_NAME);
    let idx = 0;
    async function worker() {
      while (idx < urls.length) {
        try {
          await download(cache, urls[idx++]);
        } catch {
          failed++;
        }
        done++;
        port?.postMessage({ done, total: urls.length, failed });
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
  } catch {
    failed++;
  }
  port?.postMessage({
    done,
    total: urls.length,
    failed,
    complete: true,
    reader: true,
  });
  port?.close();
}
