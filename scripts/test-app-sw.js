"use strict";

// Strong + Coach app service worker (APP_BUILD_SPEC §3.2): every module the
// app's module graph imports is precached, every precached file exists, the
// cache name is versioned, and updates never skip waiting on their own.
// Works over whatever files exist under app/ (the UI workstream adds
// app/index.html, app/main.js, app/styles.css and app/ui/*.js later; they
// must be added to PRECACHE in app/sw.js).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const APP = path.join(ROOT, "app");
const SW_PATH = path.join(APP, "sw.js");
let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed += 1; console.log(`ok - ${name}`); }
  catch (error) { failures.push(name); console.error(`not ok - ${name}\n  ${error.message}`); }
}

const source = fs.readFileSync(SW_PATH, "utf8");

function parsePrecache(text) {
  const match = text.match(/const PRECACHE = \[([\s\S]*?)\];/);
  assert.ok(match, "app/sw.js must declare `const PRECACHE = [ ... ];`");
  const body = match[1].replace(/\/\/[^\n]*/g, "");
  const entries = [...body.matchAll(/"([^"]+)"|'([^']+)'/g)].map((m) => m[1] || m[2]);
  const leftover = body.replace(/"[^"]*"|'[^']*'/g, "").replace(/[\s,]/g, "");
  assert.equal(leftover, "", "PRECACHE must be a plain list of string literals");
  return entries;
}

const PRECACHE = parsePrecache(source);
const precached = new Set(PRECACHE);
const toUrl = (file) => "/" + path.relative(ROOT, file).split(path.sep).join("/");
const toFile = (url) => path.join(ROOT, ...url.replace(/^\//, "").split("/"));

function listJs(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
    .map((entry) => path.join(directory, entry.name));
}

function specifiers(text) {
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
  const found = [];
  for (const m of stripped.matchAll(/\bimport\s+(?:[\w*\s{},$]+?\s+from\s+)?["']([^"']+)["']/g)) found.push(m[1]);
  for (const m of stripped.matchAll(/\bexport\s+(?:\*|\{[^}]*\})\s*(?:as\s+\w+\s+)?from\s+["']([^"']+)["']/g)) found.push(m[1]);
  for (const m of stripped.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) found.push(m[1]);
  return found;
}

function walkGraph(roots) {
  const seen = new Map(); // file -> importer
  const problems = [];
  const queue = roots.map((file) => [file, "(root)"]);
  while (queue.length) {
    const [file, importer] = queue.shift();
    if (seen.has(file)) continue;
    seen.set(file, importer);
    if (!fs.existsSync(file)) { problems.push(`${toUrl(file)} is imported by ${importer} but does not exist`); continue; }
    for (const specifier of specifiers(fs.readFileSync(file, "utf8"))) {
      if (!specifier.startsWith(".") && !specifier.startsWith("/")) { problems.push(`${toUrl(file)} imports a bare specifier "${specifier}" (no build step: use a relative path)`); continue; }
      const target = specifier.startsWith("/") ? toFile(specifier) : path.resolve(path.dirname(file), specifier);
      if (!target.startsWith(APP + path.sep)) { problems.push(`${toUrl(file)} imports ${specifier}, outside /app/ (cross-scope)`); continue; }
      queue.push([target, toUrl(file)]);
    }
  }
  return { files: [...seen.keys()], problems };
}

const roots = [
  path.join(APP, "main.js"),
  ...listJs(path.join(APP, "lib")),
  ...listJs(path.join(APP, "ui"))
].filter((file) => fs.existsSync(file));
const graph = walkGraph(roots);

check("CACHE_NAME is strong-coach-v<N>", () => {
  assert.match(source, /const CACHE_NAME = "strong-coach-v\d+";/);
});

check("PRECACHE entries are unique /app/ paths", () => {
  assert.equal(precached.size, PRECACHE.length, "duplicate PRECACHE entries");
  PRECACHE.forEach((url) => assert.ok(url.startsWith("/app/"), `${url} is outside /app/`));
});

check("every PRECACHE entry exists on disk", () => {
  const missing = PRECACHE.filter((url) => !fs.existsSync(toFile(url)));
  assert.deepEqual(missing, [], `precached but missing (install would fail): ${missing.join(", ")}`);
});

check("module graph has no missing, bare or cross-scope imports", () => {
  assert.deepEqual(graph.problems, []);
});

check("every module reachable from app/main.js and app/lib/*.js is precached", () => {
  assert.ok(graph.files.length > 0, "no app modules found");
  const missing = graph.files.map(toUrl).filter((url) => !precached.has(url));
  assert.deepEqual(missing, [], `imported but not precached: ${missing.join(", ")}`);
});

check("index.html and what it loads are precached (when the UI exists)", () => {
  const indexFile = path.join(APP, "index.html");
  if (!fs.existsSync(indexFile)) { console.log("  (app/index.html not written yet: skipped)"); return; }
  assert.ok(precached.has("/app/index.html"), "/app/index.html must be precached");
  const html = fs.readFileSync(indexFile, "utf8");
  const refs = [...html.matchAll(/\b(?:src|href)\s*=\s*["']([^"'#?]+)["']/g)].map((m) => m[1])
    .filter((ref) => !/^(?:https?:|data:|mailto:)/i.test(ref));
  const urls = refs.map((ref) => (ref.startsWith("/") ? ref : "/app/" + ref.replace(/^\.\//, "")));
  const missing = urls.filter((url) => url.startsWith("/app/") && url !== "/app/" && !precached.has(url));
  assert.deepEqual(missing, [], `referenced by index.html but not precached: ${missing.join(", ")}`);
  const outside = urls.filter((url) => !url.startsWith("/app/"));
  assert.deepEqual(outside, [], `index.html must not load files outside /app/: ${outside.join(", ")}`);
});

check("manifest scope, id and icons stay inside /app/ and are precached", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(APP, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.name, "Strong Coach");
  assert.equal(manifest.short_name, "Coach");
  assert.equal(manifest.id, "/app/");
  assert.equal(manifest.start_url, "/app/");
  assert.equal(manifest.scope, "/app/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.orientation, "portrait");
  assert.ok(manifest.icons.length >= 3);
  manifest.icons.forEach((icon) => {
    assert.ok(icon.src.startsWith("/app/icons/"), `${icon.src} must live under /app/icons/`);
    assert.ok(precached.has(icon.src), `${icon.src} must be precached`);
    assert.ok(fs.existsSync(toFile(icon.src)), `${icon.src} must exist`);
  });
  assert.ok(precached.has("/app/manifest.webmanifest"));
});

check("skipWaiting only in reply to SC_SKIP_WAITING, and only strong-coach caches are deleted", () => {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const calls = code.match(/skipWaiting\(\)/g) || [];
  assert.equal(calls.length, 1, "exactly one skipWaiting() call");
  const handler = source.slice(source.indexOf('data.type === "SC_SKIP_WAITING"'));
  assert.ok(handler.indexOf("skipWaiting()") > 0 && handler.indexOf("skipWaiting()") < handler.indexOf("self.addEventListener(\"fetch\""), "skipWaiting must sit in the SC_SKIP_WAITING branch");
  assert.match(source, /const CACHE_PREFIX = "strong-coach-";/);
  assert.match(source, /key\.startsWith\(CACHE_PREFIX\) && key !== CACHE_NAME/);
  assert.doesNotMatch(source.replace(/\/\*[\s\S]*?\*\//, ""), /comprehensive-fitness/, "the worker must not reference the old app's caches or database");
  assert.doesNotMatch(source, /indexedDB|localStorage/, "the worker keeps no storage of its own");
});

// Run the worker's handlers in a sandbox to check the draft protocol and the
// notification routing.
function sandbox() {
  const listeners = {};
  const posted = [];
  let skipped = 0;
  const windows = [];
  const shown = [];
  const opened = [];
  const self = {
    location: { origin: "https://coach.example" },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: async () => { skipped += 1; },
    clients: {
      matchAll: async () => windows,
      claim: async () => undefined,
      openWindow: async (url) => { opened.push(url); }
    },
    registration: { showNotification: async (title, options) => { shown.push({ title, options }); } }
  };
  const context = { self, URL, Response, console, setTimeout, module: { exports: {} }, caches: {}, fetch: async () => { throw new Error("offline"); } };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: "app/sw.js" });
  const dispatch = async (type, event) => {
    const waits = [];
    event.waitUntil = (promise) => waits.push(promise);
    listeners[type](event);
    await Promise.all(waits);
  };
  const client = (id, url = "https://coach.example/app/", visibilityState = "hidden") => {
    const c = { id, url, visibilityState, postMessage: (message) => posted.push({ id, message }), focus: async () => { c.focused = true; } };
    return c;
  };
  return { context, dispatch, client, windows, posted, shown, opened, skippedCount: () => skipped };
}

const asyncChecks = [];
function checkAsync(name, fn) { asyncChecks.push([name, fn]); }

checkAsync("update waits while any live window reports an open draft", async () => {
  const box = sandbox();
  const a = box.client("a"); const b = box.client("b");
  let aOpen = true; // window a answers the worker's query with its current state
  a.postMessage = (message) => { if (message.type === "SC_DRAFT_QUERY") setTimeout(() => box.dispatch("message", { data: { type: "SC_DRAFT_STATE", open: aOpen }, source: a }), 5); };
  box.windows.push(a, b);
  await box.dispatch("message", { data: { type: "SC_DRAFT_STATE", open: true }, source: a });
  await box.dispatch("message", { data: { type: "SC_SKIP_WAITING", draftOpen: false }, source: b });
  assert.equal(box.skippedCount(), 0, "a draft open in another window defers the update");
  assert.deepEqual(JSON.parse(JSON.stringify(box.posted.at(-1))), { id: "b", message: { type: "SC_UPDATE", status: "deferred" } });
  aOpen = false;
  await box.dispatch("message", { data: { type: "SC_DRAFT_STATE", open: false }, source: a });
  await box.dispatch("message", { data: { type: "SC_SKIP_WAITING", draftOpen: true }, source: b });
  assert.equal(box.skippedCount(), 0, "the sender's own open draft defers the update");
  await box.dispatch("message", { data: { type: "SC_SKIP_WAITING" }, source: b });
  assert.equal(box.skippedCount(), 0, "an unstated draft state defers the update");
  // A window that reported idle and then opened a workout without reporting (a synced draft) is asked again and defers
  // the update (Astra re-review).
  aOpen = true;
  await box.dispatch("message", { data: { type: "SC_SKIP_WAITING", draftOpen: false }, source: b });
  assert.equal(box.skippedCount(), 0, "a stale idle report is not trusted");
  aOpen = false;
  await box.dispatch("message", { data: { type: "SC_SKIP_WAITING", draftOpen: false }, source: b });
  assert.equal(box.skippedCount(), 1);
  assert.deepEqual(JSON.parse(JSON.stringify(box.posted.at(-1))), { id: "b", message: { type: "SC_UPDATE", status: "activating" } });
});

checkAsync("a window this worker never heard from is asked first; silence defers, an answer counts (Astra)", async () => {
  const box = sandbox();
  const silent = box.client("silent"); const me = box.client("me");
  box.windows.push(silent, me);
  await box.dispatch("message", { data: { type: "SC_SKIP_WAITING", draftOpen: false }, source: me });
  assert.equal(box.skippedCount(), 0, "an unanswered window defers the update");
  assert.ok(box.posted.some((p) => p.id === "silent" && p.message.type === "SC_DRAFT_QUERY"), "the unknown window was asked");
  // A window that answers the query with an open workout defers; with none open, the update proceeds.
  for (const open of [true, false]) {
    const b2 = sandbox();
    const other = b2.client("other"); const me2 = b2.client("me2");
    other.postMessage = (message) => { if (message.type === "SC_DRAFT_QUERY") setTimeout(() => b2.dispatch("message", { data: { type: "SC_DRAFT_STATE", open }, source: other }), 10); };
    b2.windows.push(other, me2);
    await b2.dispatch("message", { data: { type: "SC_SKIP_WAITING", draftOpen: false }, source: me2 });
    assert.equal(b2.skippedCount(), open ? 0 : 1, "answered open: " + open);
  }
  // The old app's window (outside /app/) is never asked and never blocks.
  const b3 = sandbox();
  const old = b3.client("old", "https://coach.example/"); const me3 = b3.client("me3");
  b3.windows.push(old, me3);
  await b3.dispatch("message", { data: { type: "SC_SKIP_WAITING", draftOpen: false }, source: me3 });
  assert.equal(b3.skippedCount(), 1);
});

checkAsync("a cached module is served as is and never refreshed in place, so one cache never mixes releases (Astra)", async () => {
  const box = sandbox();
  const store = new Map([["/app/lib/commands.js", new Response("cached v1")]]);
  let fetched = 0;
  box.context.caches.match = async (key) => (store.has(key) ? store.get(key).clone() : undefined);
  box.context.caches.open = async () => ({ match: async (key) => store.get(key), put: async (key, res) => { store.set(key, res); } });
  box.context.fetch = async () => { fetched += 1; return new Response("network v2", { status: 200 }); };
  let responded;
  const event = { request: { url: "https://coach.example/app/lib/commands.js", method: "GET", mode: "cors" }, respondWith: (p) => { responded = p; } };
  await box.dispatch("fetch", event);
  assert.equal(await (await responded).text(), "cached v1");
  assert.equal(fetched, 0, "no background refetch of a cached file");
  assert.equal(await store.get("/app/lib/commands.js").text(), "cached v1");
});

checkAsync("a missing cached module is served from the network but never stored beside this release (Astra re-review)", async () => {
  const box = sandbox();
  const store = new Map([["/app/main.js", new Response("v1 main")]]);
  let puts = 0;
  box.context.caches.match = async (key) => (store.has(key) ? store.get(key).clone() : undefined);
  box.context.caches.open = async () => ({ match: async (key) => store.get(key), put: async (key, res) => { puts += 1; store.set(key, res); } });
  box.context.fetch = async () => new Response("next-release commands", { status: 200 });
  let responded;
  const event = { request: { url: "https://coach.example/app/lib/commands.js", method: "GET", mode: "cors" }, respondWith: (p) => { responded = p; }, waitUntil: () => undefined };
  await box.dispatch("fetch", event);
  assert.equal(await (await responded).text(), "next-release commands");
  assert.equal(puts, 0, "nothing written into this version's cache");
  assert.equal(store.has("/app/lib/commands.js"), false);
});

checkAsync("a closed window's stale draft report does not block the update", async () => {
  const box = sandbox();
  const gone = box.client("gone"); const here = box.client("here");
  box.windows.push(here);
  await box.dispatch("message", { data: { type: "SC_DRAFT_STATE", open: true }, source: gone });
  await box.dispatch("message", { data: { type: "SC_SKIP_WAITING", draftOpen: false }, source: here });
  assert.equal(box.skippedCount(), 1);
});

checkAsync("a notification click after a worker restart focuses the running window, not the waiting one (Astra)", async () => {
  const box = sandbox();
  const waiting = box.client("w"); const owner = box.client("o");
  for (const [c, running] of [[waiting, false], [owner, true]]) {
    c.postMessage = (m) => { if (m.type === "SC_DRAFT_QUERY") setTimeout(() => box.dispatch("message", { data: { type: "SC_DRAFT_STATE", open: false, running }, source: c }), 5); };
  }
  box.windows.push(waiting, owner); // the waiting window comes first, and this worker knows neither role
  await box.dispatch("notificationclick", { notification: { data: { url: "/app/" }, close() {} } });
  assert.equal(owner.focused, true);
  assert.notEqual(waiting.focused, true);
});

checkAsync("reminder push shows a Strong Coach notification that opens /app/", async () => {
  const box = sandbox();
  const payload = { kind: "reminder", title: "Strong Coach", body: "It's been 4 days since your last workout.", tag: "strong-coach-reminder", url: "/app/" };
  await box.dispatch("push", { data: { json: () => payload } });
  assert.equal(box.shown.length, 1);
  assert.equal(box.shown[0].title, "Strong Coach");
  assert.equal(box.shown[0].options.data.url, "https://coach.example/app/");
  assert.equal(box.shown[0].options.icon, "/app/icons/icon-192.png");
  const notification = { data: box.shown[0].options.data, close() {} };
  await box.dispatch("notificationclick", { notification });
  assert.deepEqual(box.opened, ["https://coach.example/app/"]);
});

checkAsync("rest pushes from the shared backend open /app/, never the old app", async () => {
  const box = sandbox();
  await box.dispatch("push", { data: { json: () => ({ title: "Rest complete", body: "Your next set is ready.", url: "/?rest=complete#workout", timerId: "r_1" }) } });
  assert.equal(box.shown[0].options.data.url, "https://coach.example/app/");
  const existing = box.client("w1", "https://coach.example/app/");
  box.windows.push(existing, box.client("old", "https://coach.example/"));
  await box.dispatch("notificationclick", { notification: { data: box.shown[0].options.data, close() {} } });
  assert.equal(existing.focused, true, "focuses the existing /app/ window");
  assert.equal(box.posted.at(-1).message.type, "SC_NOTIFICATION_CLICK");
  assert.equal(box.context.module.exports.notificationUrl("https://evil.example/app/", "https://coach.example"), "https://coach.example/app/");
});

checkAsync("a rest alert takes its wording from the page's lock-screen card for the same workout", async () => {
  const box = sandbox();
  const cards = [{ tag: "fitness-rest-wk_a", data: { kind: "rest-card", workoutId: "wk_a", alertBody: "Bench Press · Set 3, 185 × 8" } }];
  box.context.self.registration.getNotifications = async (filter = {}) => cards.filter((n) => !filter.tag || n.tag === filter.tag);
  await box.dispatch("push", { data: { json: () => ({ title: "Rest complete", body: "Your next set is ready.", tag: "fitness-rest-wk_a", workoutId: "wk_a", timerId: "r_a" }) } });
  assert.equal(box.shown[0].options.body, "Go: Bench Press · Set 3, 185 × 8");
  assert.equal(box.shown[0].options.tag, "fitness-rest-wk_a", "replaces the card");
  assert.equal(box.shown[0].options.silent, false);
  await box.dispatch("push", { data: { json: () => ({ title: "Rest complete", body: "Your next set is ready.", tag: "fitness-rest-wk_b", workoutId: "wk_b", timerId: "r_b" }) } });
  assert.equal(box.shown[1].options.body, "Your next set is ready.", "no card for that workout: the private wording");
});

checkAsync("a cancelled rest push is dropped; a visible app window gets the push instead", async () => {
  const box = sandbox();
  await box.dispatch("message", { data: { type: "SC_CANCEL_REST", ids: ["r_cancel"] }, source: box.client("x") });
  await box.dispatch("push", { data: { json: () => ({ title: "Rest complete", timerId: "r_cancel" }) } });
  assert.equal(box.shown.length, 0);
  const v = box.client("v", "https://coach.example/app/", "visible");
  box.windows.push(v);
  await box.dispatch("message", { data: { type: "SC_DRAFT_STATE", open: true, running: true }, source: v });
  await box.dispatch("push", { data: { json: () => ({ title: "Rest complete", timerId: "r_other" }) } });
  assert.equal(box.shown.length, 0);
  assert.equal(box.posted.at(-1).message.type, "SC_PUSH");
});

checkAsync("a visible window that only waits for the app (open in another tab) never takes a push or blocks an update (Astra)", async () => {
  const box = sandbox();
  const waiting = box.client("w", "https://coach.example/app/", "visible");
  const owner = box.client("o", "https://coach.example/app/", "hidden");
  box.windows.push(waiting, owner);
  await box.dispatch("message", { data: { type: "SC_DRAFT_STATE", open: false, running: false }, source: waiting });
  await box.dispatch("message", { data: { type: "SC_DRAFT_STATE", open: true, running: true }, source: owner });
  await box.dispatch("push", { data: { json: () => ({ title: "Rest complete", timerId: "r_w" }) } });
  assert.equal(box.shown.length, 1, "the hidden owner gets the system notification");
  assert.equal(box.posted.some((p) => p.id === "w" && p.message.type === "SC_PUSH"), false);
  // A restarted worker that knows no window shows the notification too.
  const b2 = sandbox();
  b2.windows.push(b2.client("u", "https://coach.example/app/", "visible"));
  await b2.dispatch("push", { data: { json: () => ({ title: "Rest complete", timerId: "r_u" }) } });
  assert.equal(b2.shown.length, 1);
  // The waiting window answers the update query with no workout open, so it does not block an update.
  const b3 = sandbox();
  const w3 = b3.client("w3"); const me = b3.client("me");
  w3.postMessage = (m) => { if (m.type === "SC_DRAFT_QUERY") setTimeout(() => b3.dispatch("message", { data: { type: "SC_DRAFT_STATE", open: false, running: false }, source: w3 }), 5); };
  b3.windows.push(w3, me);
  await b3.dispatch("message", { data: { type: "SC_SKIP_WAITING", draftOpen: false }, source: me });
  assert.equal(b3.skippedCount(), 1);
});

(async () => {
  for (const [name, fn] of asyncChecks) {
    try { await fn(); passed += 1; console.log(`ok - ${name}`); }
    catch (error) { failures.push(name); console.error(`not ok - ${name}\n  ${error.message}`); }
  }
  console.log(`\napp service worker: ${passed} passed, ${failures.length} failed (${graph.files.length} modules walked; ${PRECACHE.length} precached)`);
  if (!fs.existsSync(path.join(APP, "main.js"))) console.log("NOTE: app/main.js does not exist yet; the UI must add its files to PRECACHE in app/sw.js.");
  if (failures.length) process.exit(1);
})();
