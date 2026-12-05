/*
 * Service worker for the Strong + Coach app. Scope: /app/ (registered as
 * navigator.serviceWorker.register("/app/sw.js", { scope: "/app/" })).
 * A classic script, not a module.
 *
 * Caches: only "strong-coach-*" caches are created or deleted here; the old
 * app's "comprehensive-fitness-pwa-*" caches are never touched (D-032).
 * Bump CACHE_NAME on every deploy that changes a file under /app/: the new
 * version is the update signal and keeps the module graph consistent.
 *
 * Fetch policy:
 *   /api/*                    network only (falls back to a JSON 503 offline)
 *   precached /app/ files     from this version's cache only; a missing entry comes from the network uncached.
 *                             A cache is never refreshed in place: a new version arrives as a new
 *                             worker whose install fills its own cache in one step (Astra final
 *                             review: background revalidation mixed two releases in one cache).
 *   /app/ navigations         the cached /app/index.html when precached
 *   anything else             not intercepted
 *
 * ---------------------------------------------------------------------------
 * Message protocol (page <-> worker). All messages are plain objects with a
 * `type`. The page sends to every worker of the registration (active,
 * waiting, installing) so a waiting worker knows too.
 *
 * Page -> worker
 *   { type: "SC_DRAFT_STATE", open: boolean }
 *       Sent on load and whenever a workout draft opens or closes. The worker
 *       remembers it per client.
 *   { type: "SC_SKIP_WAITING", draftOpen: boolean }
 *       Sent to registration.waiting when the user accepts an update. The
 *       worker activates only if draftOpen is false AND every other live
 *       /app/ window answers open: false. Every other window is asked again
 *       with SC_DRAFT_QUERY at that moment (earlier reports may be stale);
 *       one that does not answer within 1.5 s defers the update (Astra final
 *       review and re-review). Replies to the sender with
 *       { type: "SC_UPDATE", status: "activating" | "deferred" }.
 *       The page reloads on navigator.serviceWorker "controllerchange".
 *   { type: "SC_CANCEL_REST", ids: string[] }
 *       A rest alert was cancelled; a push for any of these timer or
 *       notification ids that still arrives is dropped.
 *   { type: "SC_GET_VERSION" }
 *       Replies { type: "SC_VERSION", cacheName }.
 *
 * Worker -> page
 *   { type: "SC_DRAFT_QUERY" }                 "report your draft state" (answered with SC_DRAFT_STATE)
 *   { type: "SC_PUSH", payload }               a push arrived while an /app/ window was visible
 *                                              (no system notification is shown then)
 *   { type: "SC_NOTIFICATION_CLICK", payload } a notification was tapped and an /app/ window exists
 *   { type: "SC_UPDATE", status }              reply to SC_SKIP_WAITING
 *   { type: "SC_VERSION", cacheName }          reply to SC_GET_VERSION
 *
 * The worker never calls skipWaiting() on its own: without an
 * SC_SKIP_WAITING it waits, as service workers do, until every /app/ window
 * has closed.
 * ---------------------------------------------------------------------------
 */
const CACHE_NAME = "strong-coach-v44";
const CACHE_PREFIX = "strong-coach-";
const SCOPE_PATH = "/app/";

// Every file under /app/ that the page or the module graph loads. A test
// (scripts/test-app-sw.js) walks the imports of app/main.js and app/lib/*.js
// and fails when an imported module is missing here.
const PRECACHE = [
  "/app/index.html",
  "/app/styles.css",
  "/app/main.js",
  "/app/manifest.webmanifest",
  "/app/icons/icon-180.png",
  "/app/icons/icon-192.png",
  "/app/icons/icon-512.png",
  "/app/icons/icon-maskable-512.png",
  "/app/lib/model.js",
  "/app/lib/commands.js",
  "/app/lib/history.js",
  "/app/lib/coach.js",
  "/app/lib/store.js",
  "/app/lib/strong-csv.js",
  "/app/lib/backup.js",
  "/app/lib/push.js",
  "/app/ui/actions.js",
  "/app/ui/ctx.js",
  "/app/ui/data.js",
  "/app/ui/exercises.js",
  "/app/ui/finish.js",
  "/app/ui/format.js",
  "/app/ui/history.js",
  "/app/ui/home.js",
  "/app/ui/icons.js",
  "/app/ui/importer.js",
  "/app/ui/modals.js",
  "/app/ui/parts.js",
  "/app/ui/plates.js",
  "/app/ui/settings.js",
  "/app/ui/start.js",
  "/app/ui/workout.js"
];

const PRECACHE_SET = new Set(PRECACHE);
const CANCELED_TTL_MS = 26 * 60 * 60 * 1000;
const canceledRests = new Map();
const draftOpenByClient = new Map();
const runningByClient = new Map(); // client id -> true when that window runs the app (not "open in another tab")

function isApiPath(pathname) {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function cacheKeyFor(url) {
  if (url.search) return null;
  if (url.pathname === SCOPE_PATH && PRECACHE_SET.has("/app/index.html")) return "/app/index.html";
  return PRECACHE_SET.has(url.pathname) ? url.pathname : null;
}

function cacheable(response) {
  if (!response || !response.ok || !["basic", "default"].includes(response.type)) return false;
  const policy = String(response.headers.get("Cache-Control") || "").toLowerCase();
  return !policy.includes("no-store") && !policy.includes("private");
}

function rememberCanceled(ids, now) {
  for (const [id, expiresAt] of canceledRests) if (expiresAt <= now) canceledRests.delete(id);
  (Array.isArray(ids) ? ids : []).slice(0, 8).forEach((id) => {
    if (typeof id === "string" && id) canceledRests.set(id.slice(0, 160), now + CANCELED_TTL_MS);
  });
  while (canceledRests.size > 256) canceledRests.delete(canceledRests.keys().next().value);
}

function payloadCanceled(payload, now) {
  return [payload.timerId, payload.notificationId].some((id) => {
    const expiresAt = canceledRests.get(String(id || ""));
    return Boolean(expiresAt && expiresAt > now);
  });
}

// The next-set line of the page's lock-screen rest card for this alert's workout, or "" (app/lib/push.js
// showRestCard). A card for another workout, or none, leaves the server's private wording.
async function restCardAlert(payload) {
  try {
    if (!payload.workoutId || !self.registration || typeof self.registration.getNotifications !== "function") return "";
    const shown = await self.registration.getNotifications({ tag: String(payload.tag || "") });
    const card = shown.find((n) => n.data && n.data.kind === "rest-card" && n.data.workoutId === payload.workoutId);
    return card && typeof card.data.alertBody === "string" ? card.data.alertBody.slice(0, 200) : "";
  } catch { return ""; }
}

// Notifications only ever open the app's own scope.
function notificationUrl(value, origin) {
  try {
    const target = new URL(value || SCOPE_PATH, origin);
    if (target.origin !== origin || !target.pathname.startsWith(SCOPE_PATH)) return origin + SCOPE_PATH;
    return target.href;
  } catch {
    return origin + SCOPE_PATH;
  }
}

// A precached file missing from this version's cache is fetched but never stored: the network may already serve
// the next release, and storing it would mix two releases in one cache (Astra re-review). Only install fills a cache.
async function fromNetwork(request) {
  try {
    return await fetch(request, { cache: "no-cache" });
  } catch {
    return null;
  }
}

async function cacheFirst(event, key) {
  const cached = await caches.match(key, { cacheName: CACHE_NAME });
  if (cached) return cached;
  // A hole in an installed cache can only be mended by a complete new install: look for one now. Until then the
  // file comes from the network, which may be a newer release (ASSUMPTION: browsers evict a whole origin's caches,
  // not single entries, so this needs a damaged cache; Astra final check).
  try { self.registration && self.registration.update && self.registration.update().catch(() => undefined); } catch { /* no registration */ }
  const fresh = await fromNetwork(event.request);
  return fresh || Response.error();
}

const DRAFT_QUERY_MS = 1500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function inScope(client) { try { return new URL(client.url).pathname.startsWith(SCOPE_PATH); } catch { return false; } }

// True when any live /app/ window has a workout open, or does not answer. Every window other than the sender is
// asked again at decision time: an earlier report may be out of date (Astra re-review).
async function anyLiveDraftOpen(senderId) {
  const windows = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter(inScope);
  const live = new Set(windows.map((client) => client.id));
  for (const id of [...draftOpenByClient.keys()]) if (!live.has(id) || id !== senderId) draftOpenByClient.delete(id);
  const unknown = windows.filter((client) => !draftOpenByClient.has(client.id));
  if (unknown.length) {
    unknown.forEach((client) => { try { client.postMessage({ type: "SC_DRAFT_QUERY" }); } catch { /* window gone */ } });
    const deadline = Date.now() + DRAFT_QUERY_MS;
    while (unknown.some((client) => !draftOpenByClient.has(client.id)) && Date.now() < deadline) await sleep(50);
    if (unknown.some((client) => !draftOpenByClient.has(client.id))) return true;
  }
  return windows.some((client) => draftOpenByClient.get(client.id) === true);
}

if (typeof self !== "undefined" && self.addEventListener) {
  self.addEventListener("install", (event) => {
    // Fresh from the network (not the HTTP cache), all or nothing: addAll fails the install if any file fails.
    event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" })))));
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil(
      caches.keys()
        .then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key))))
        .then(() => self.clients.claim())
    );
  });

  self.addEventListener("message", (event) => {
    const data = event.data || {};
    const sourceId = event.source && event.source.id;
    const reply = (message) => { try { event.source && event.source.postMessage(message); } catch { /* sender gone */ } };
    if (data.type === "SC_DRAFT_STATE") {
      if (sourceId) { draftOpenByClient.set(sourceId, data.open === true); runningByClient.set(sourceId, data.running !== false); }
    } else if (data.type === "SC_CANCEL_REST") {
      rememberCanceled(data.ids, Date.now());
    } else if (data.type === "SC_GET_VERSION") {
      reply({ type: "SC_VERSION", cacheName: CACHE_NAME });
    } else if (data.type === "SC_SKIP_WAITING") {
      if (sourceId && typeof data.draftOpen === "boolean") draftOpenByClient.set(sourceId, data.draftOpen);
      event.waitUntil(anyLiveDraftOpen(sourceId).then((open) => {
        if (open || data.draftOpen !== false) { reply({ type: "SC_UPDATE", status: "deferred" }); return undefined; }
        reply({ type: "SC_UPDATE", status: "activating" });
        return self.skipWaiting();
      }));
    }
  });

  self.addEventListener("fetch", (event) => {
    const request = event.request;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (isApiPath(url.pathname)) {
      event.respondWith(fetch(request).catch(() => new Response(JSON.stringify({ error: "You are offline." }), {
        status: 503, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
      })));
      return;
    }
    if (request.method !== "GET" || !url.pathname.startsWith(SCOPE_PATH)) return;
    if (request.mode === "navigate") {
      if (!PRECACHE_SET.has("/app/index.html")) return;
      if (url.pathname !== SCOPE_PATH && url.pathname !== "/app/index.html") return;
      event.respondWith(cacheFirst(event, "/app/index.html"));
      return;
    }
    const key = cacheKeyFor(url);
    if (!key) return;
    event.respondWith(cacheFirst(event, key));
  });

  self.addEventListener("push", (event) => {
    let payload = {};
    try { payload = (event.data && event.data.json()) || {}; } catch { payload = {}; }
    event.waitUntil((async () => {
      if (payloadCanceled(payload, Date.now())) return;
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Only a window known to run the app handles the alert itself; otherwise (a waiting window, or a worker that
      // restarted and does not know) the system notification is shown.
      const visible = windows.find((client) => client.visibilityState === "visible" && inScope(client) && runningByClient.get(client.id) === true);
      if (visible) {
        visible.postMessage({ type: "SC_PUSH", payload });
        return;
      }
      const reminder = payload.kind === "reminder";
      // The server's rest alert is private ("Your next set is ready.", D-027). When the page left a lock-screen
      // rest card for this workout, its next-set line words the alert instead; the alert replaces the card.
      const cardText = reminder ? "" : await restCardAlert(payload);
      await self.registration.showNotification(String(payload.title || (reminder ? "Strong Coach" : "Rest complete")).slice(0, 80), {
        body: String(cardText ? "Go: " + cardText : payload.body || (reminder ? "Time for a workout." : "Your next set is ready.")).slice(0, 240),
        tag: String(payload.tag || (reminder ? "strong-coach-reminder" : "strong-coach-rest")).slice(0, 160),
        renotify: !reminder,
        silent: false,
        icon: "/app/icons/icon-192.png",
        badge: "/app/icons/icon-192.png",
        vibrate: reminder ? undefined : [250, 120, 250, 120, 450],
        data: { ...payload, url: notificationUrl(payload.url, self.location.origin) }
      });
    })());
  });

  self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const payload = event.notification.data || {};
    const target = notificationUrl(payload.url, self.location.origin);
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
        const inApp = windows.filter(inScope);
        // A restarted worker knows no window's role: ask them briefly, so the click opens the running app, not a
        // window that only waits for it (Astra confirmation of v41).
        if (inApp.length > 1 && !inApp.some((client) => runningByClient.get(client.id) === true)) {
          inApp.forEach((client) => { try { client.postMessage({ type: "SC_DRAFT_QUERY" }); } catch { /* window gone */ } });
          const deadline = Date.now() + 500;
          while (!inApp.some((client) => runningByClient.get(client.id) === true) && Date.now() < deadline) await sleep(25);
        }
        const existing = inApp.find((client) => runningByClient.get(client.id) === true) || inApp.find((client) => runningByClient.get(client.id) !== false) || inApp[0];
        if (existing) {
          existing.postMessage({ type: "SC_NOTIFICATION_CLICK", payload: { ...payload, url: target } });
          return existing.focus();
        }
        return self.clients.openWindow(target);
      })
    );
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { CACHE_NAME, PRECACHE, cacheKeyFor, notificationUrl, payloadCanceled, rememberCanceled, restCardAlert };
}
