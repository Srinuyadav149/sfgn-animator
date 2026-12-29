/**
 * Minimal zero-dependency Service Worker for SFGN Animator Studio.
 *
 * Strategy:
 * - `/api/*` requests always bypass the cache (live compile / frame bridge).
 * - Icons are cache-first for instant app launches.
 * - App shell (HTML/JS/CSS), WASM binary, starter scenes, and `lib/*.sfgn` use
 *   network-first with cache fallback: fresh edits always show up immediately
 *   when online, while the full WASM studio still opens offline.
 */

const CACHE_NAME = "sfgn-animator-v10";

const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./manifest.webmanifest",
  "./app.js",
  "./backend.js",
  "./storage.js",
  "./intel-worker.js",
  "./docs-data.js",
  "./highlight.js",
  "./renderer-canvas2d.js",
  "./renderer-webgpu.js",
  "./exporter.js",
  "./audio-sync.js",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
];

function getOptionalAssets() {
  // When served via `python3 -m http.server` from the repo root (`/web/`),
  // `scenes/` and `lib/` live one level above `web/`. On `anim-server`, they share `/`.
  const inWebSubdir = new URL(self.registration.scope).pathname.endsWith("/web/");
  const root = inWebSubdir ? ".." : ".";
  return [
    "./pkg/anim_wasm.wasm",
    `${root}/lib/ui.sfgn`,
    `${root}/lib/math.sfgn`,
    `${root}/lib/bits.sfgn`,
    `${root}/lib/charts.sfgn`,
    `${root}/scenes/01_hello_shapes.sfgn`,
    `${root}/scenes/02_swar_nibbles.sfgn`,
    `${root}/scenes/03_chinna64_core.sfgn`,
    `${root}/scenes/04_solar_orbit.sfgn`,
    `${root}/scenes/05_sorting_bars.sfgn`,
    `${root}/scenes/06_portal_demo.sfgn`,
    `${root}/scenes/07_lib_showcase.sfgn`,
  ];
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Bypass stale HTTP 304 cache entries so HTML and JS never get mixed across versions.
      await Promise.all(
        APP_SHELL.map(async (url) => {
          const resp = await fetch(new Request(url, { cache: "reload" }));
          if (!resp.ok) throw new Error(`APP_SHELL fetch failed: ${url} (${resp.status})`);
          await cache.put(url, resp);
        }),
      );
      // Warm optional assets individually so install succeeds even without WASM built yet.
      await Promise.allSettled(
        getOptionalAssets().map(async (url) => {
          const resp = await fetch(new Request(url, { cache: "no-store" }));
          if (resp.ok) await cache.put(url, resp);
        }),
      );
    }),
  );
  self.skipWaiting();
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Icons rarely change: serve cache-first.
  if (url.pathname.includes("/icons/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((resp) => {
            if (resp.ok) {
              const copy = resp.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
            return resp;
          }),
      ),
    );
    return;
  }

  // Network-first with offline cache fallback for code, WASM, scenes, and libs.
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return resp;
      })
      .catch(async () => {
        const hit = await caches.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === "navigate") {
          const shell = await caches.match("./index.html");
          if (shell) return shell;
        }
        return Response.error();
      }),
  );
});
