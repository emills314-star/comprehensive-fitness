"use strict";

// Unit half of the D-032 test for the Strong + Coach app: saving, loading, the
// draft and clearAppData use only the "strong-coach" IndexedDB database and
// "sc:" localStorage keys. The old app's "comprehensive-fitness" database and
// un-prefixed localStorage keys are never opened, read, written or deleted.
// (The browser half runs later with the UI under Playwright.)

const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const STORE_URL = pathToFileURL(path.join(ROOT, "app", "lib", "store.js")).href;
let instance = 0;
const freshStore = () => import(`${STORE_URL}?instance=${instance += 1}`);

// ---------------------------------------------------------------- fakes

function makeIndexedDB() {
  const databases = new Map(); // name -> { version, stores: Map<name, Map<key, value>> }
  const log = [];
  const failures = { transaction: false, open: false, gate: null };
  const conns = [];
  const later = (fn) => setImmediate(fn);
  const clone = (value) => (value === undefined ? undefined : structuredClone(value));

  function connection(name) {
    const record = databases.get(name);
    const conn = {
      name,
      onversionchange: null,
      closed: false,
      get version() { return record.version; },
      objectStoreNames: { contains: (store) => record.stores.has(store) },
      createObjectStore(store) { record.stores.set(store, new Map()); return {}; },
      close() { this.closed = true; log.push(["close", name]); },
      transaction(storeName, mode) {
        log.push(["transaction", name, storeName, mode]);
        if (failures.transaction) throw new Error("synthetic transaction failure");
        if (!record.stores.has(storeName)) throw new Error("NotFoundError");
        const data = record.stores.get(storeName);
        const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
        let pending = 0;
        const done = () => { if (--pending === 0) later(() => tx.oncomplete && tx.oncomplete()); };
        const req = (fn) => {
          pending += 1;
          const request = { result: undefined, error: null, onsuccess: null, onerror: null };
          later(() => { request.result = fn(); request.onsuccess && request.onsuccess(); done(); });
          return request;
        };
        tx.objectStore = () => ({
          get: (key) => { log.push(["get", name, storeName, key]); return req(() => clone(data.get(key))); },
          put: (value, key) => {
            log.push(["put", name, storeName, key]);
            if (!failures.gate) return req(() => { data.set(key, clone(value)); return key; });
            // A held write: it lands when the gate opens, in whatever database exists by then (a recreated one after
            // a delete), as a real write queued across deleteDatabase does.
            pending += 1;
            const request = { result: undefined, error: null, onsuccess: null, onerror: null };
            failures.gate.then(() => later(() => {
              if (!databases.has(name)) databases.set(name, { version: 1, stores: new Map([[storeName, new Map()]]) });
              databases.get(name).stores.get(storeName).set(key, clone(value));
              request.result = key; request.onsuccess && request.onsuccess(); done();
            }));
            return request;
          },
          delete: (key) => { log.push(["delete", name, storeName, key]); return req(() => { data.delete(key); }); }
        });
        return tx;
      }
    };
    conns.push(conn);
    return conn;
  }

  const factory = {
    open(name, version = 1) {
      log.push(["open", name, version]);
      const request = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
      later(() => {
        if (failures.open) { request.error = new Error("synthetic open failure"); request.onerror && request.onerror(); return; }
        const existing = databases.get(name);
        const upgrade = !existing || version > existing.version;
        if (!existing) databases.set(name, { version, stores: new Map() });
        else if (upgrade) existing.version = version;
        request.result = connection(name);
        if (upgrade && request.onupgradeneeded) request.onupgradeneeded({ oldVersion: existing ? existing.version : 0 });
        request.onsuccess && request.onsuccess();
      });
      return request;
    },
    deleteDatabase(name) {
      log.push(["deleteDatabase", name]);
      conns.filter((c) => c.name === name && !c.closed).forEach((c) => c.onversionchange && c.onversionchange());
      const request = { onsuccess: null, onerror: null, onblocked: null };
      later(() => { databases.delete(name); request.onsuccess && request.onsuccess(); });
      return request;
    }
  };
  return { factory, databases, log, failures };
}

function makeLocalStorage() {
  const map = new Map();
  const log = [];
  const storage = {
    get length() { return map.size; },
    key(index) { return [...map.keys()][index] ?? null; },
    getItem(key) { log.push(["get", key]); return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { log.push(["set", key]); map.set(key, String(value)); },
    removeItem(key) { log.push(["remove", key]); map.delete(key); },
    clear() { log.push(["clear"]); throw new Error("localStorage.clear() must never be called"); }
  };
  return { storage, map, log };
}

// ------------------------------------------------------- old app's record

const OLD_RECORD = Object.freeze({ appDataVersion: 3, sessions: [{ id: "s1", title: "Old workout" }], exercises: [], sets: [] });
const OLD_LOCAL = Object.freeze({
  "comprehensive-fitness-data": JSON.stringify({ legacy: true }),
  "comprehensive-fitness-active-draft": JSON.stringify({ draft: "old" }),
  "theme": "light",
  "scx": "not ours: no colon"
});

function install() {
  const idb = makeIndexedDB();
  const ls = makeLocalStorage();
  idb.databases.set("comprehensive-fitness", { version: 4, stores: new Map([["state", new Map([["app-data", structuredClone(OLD_RECORD)]])]]) });
  Object.entries(OLD_LOCAL).forEach(([key, value]) => ls.map.set(key, value));
  globalThis.indexedDB = idb.factory;
  Object.defineProperty(globalThis, "localStorage", { value: ls.storage, configurable: true, writable: true });
  return { idb, ls };
}

function assertOldAppUntouched({ idb, ls }) {
  const old = idb.databases.get("comprehensive-fitness");
  assert.ok(old, "the old database still exists");
  assert.equal(old.version, 4);
  assert.deepEqual(old.stores.get("state").get("app-data"), OLD_RECORD, "the old record is byte-identical");
  idb.log.forEach((entry) => assert.notEqual(entry[1], "comprehensive-fitness", `touched the old database: ${JSON.stringify(entry)}`));
  idb.log.filter((entry) => entry[0] === "open" || entry[0] === "deleteDatabase").forEach((entry) => assert.equal(entry[1], "strong-coach"));
  Object.entries(OLD_LOCAL).forEach(([key, value]) => assert.equal(ls.map.get(key), value, `un-prefixed key changed: ${key}`));
  ls.log.forEach((entry) => {
    assert.notEqual(entry[0], "clear", "localStorage.clear() was called");
    assert.ok(String(entry[1]).startsWith("sc:"), `touched an un-prefixed localStorage key: ${entry[1]}`);
  });
}

// ------------------------------------------------------------------ tests

const STATE = { schema: "strong-coach-state", version: 1, settings: { units: "kg" }, exercises: [], templates: [], workouts: [{ id: "w_1", exercises: [] }] };
const DRAFT = { id: "d_1", name: "Upper A", exercises: [], rest: null };

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("first run: nothing stored, empty results, old app untouched", async () => {
  const env = install();
  const store = await freshStore();
  const loaded = await store.loadState();
  assert.deepEqual(loaded, { state: null, from: null, savedAt: null, error: null });
  assert.equal((await store.loadDraft()).draft, null);
  assert.ok(env.idb.databases.has("strong-coach"));
  assert.ok(env.idb.databases.get("strong-coach").stores.has("kv"));
  assertOldAppUntouched(env);
});

test("save and load the state and the draft in strong-coach/kv", async () => {
  const env = install();
  const store = await freshStore();
  assert.deepEqual(await store.saveState(STATE), { ok: true, to: "indexedDB", error: null });
  assert.deepEqual((await store.saveDraft(DRAFT)).to, "indexedDB");
  const kv = env.idb.databases.get("strong-coach").stores.get("kv");
  assert.deepEqual([...kv.keys()].sort(), ["draft", "state"]);
  const loaded = await store.loadState();
  assert.deepEqual(loaded.state, STATE);
  assert.equal(loaded.from, "indexedDB");
  assert.deepEqual((await store.loadDraft()).draft, DRAFT);
  await store.saveDraft(null);
  assert.equal((await store.loadDraft()).draft, null, "saveDraft(null) removes the draft");
  assert.ok(!kv.has("draft"));
  assertOldAppUntouched(env);
});

test("an IndexedDB failure falls back to sc:state and reports it; the newer copy wins", async () => {
  const env = install();
  const store = await freshStore();
  await store.saveState({ ...STATE, marker: "idb" });
  env.idb.failures.transaction = true;
  const saved = await store.saveState({ ...STATE, marker: "fallback" });
  assert.equal(saved.ok, true);
  assert.equal(saved.to, "localStorage");
  assert.match(saved.error, /synthetic transaction failure/);
  assert.ok(env.ls.map.has("sc:state"));
  const draftSaved = await store.saveDraft(DRAFT);
  assert.equal(draftSaved.to, "localStorage");
  assert.ok(env.ls.map.has("sc:draft"));
  const whileFailing = await store.loadState();
  assert.equal(whileFailing.state.marker, "fallback");
  assert.equal(whileFailing.from, "localStorage");
  assert.match(whileFailing.error, /synthetic/);
  env.idb.failures.transaction = false;
  const recovered = await store.loadState();
  assert.equal(recovered.state.marker, "fallback", "the newer fallback copy beats the older IndexedDB copy");
  await store.saveState({ ...STATE, marker: "idb-again" });
  assert.ok(!env.ls.map.has("sc:state"), "a successful save clears the fallback copy");
  assert.equal((await store.loadState()).state.marker, "idb-again");
  assert.equal(typeof store.lastStorageError(), "string");
  assertOldAppUntouched(env);
});

test("no IndexedDB at all: localStorage fallback only, under sc:", async () => {
  const env = install();
  globalThis.indexedDB = undefined;
  const store = await freshStore();
  const saved = await store.saveState(STATE);
  assert.equal(saved.to, "localStorage");
  assert.deepEqual((await store.loadState()).state, STATE);
  assert.equal((await store.openStore()).ok, false);
  assertOldAppUntouched(env);
});

test("open failure is reported, not thrown", async () => {
  const env = install();
  env.idb.failures.open = true;
  const store = await freshStore();
  const opened = await store.openStore();
  assert.equal(opened.ok, false);
  assert.match(opened.error, /synthetic open failure/);
  const loaded = await store.loadState();
  assert.equal(loaded.state, null);
  assert.match(loaded.error, /synthetic open failure/);
  assertOldAppUntouched(env);
});

test("clearAppData deletes only strong-coach and sc: keys", async () => {
  const env = install();
  const store = await freshStore();
  await store.saveState(STATE);
  await store.saveDraft(DRAFT);
  env.ls.map.set("sc:push:installationId", "sc_123456789012");
  env.ls.map.set("sc:theme", "dark");
  env.ls.map.set("sc:state", JSON.stringify({ savedAt: "x", value: STATE }));
  const result = await store.clearAppData();
  assert.deepEqual(result, { ok: true, removedKeys: 3, error: null });
  assert.ok(!env.idb.databases.has("strong-coach"));
  assert.deepEqual([...env.ls.map.keys()].sort(), Object.keys(OLD_LOCAL).concat(["sc:gen"]).sort(), "only the clear generation stamp remains");
  assert.deepEqual(env.idb.log.filter((entry) => entry[0] === "deleteDatabase"), [["deleteDatabase", "strong-coach"]]);
  const after = await store.loadState();
  assert.equal(after.state, null, "after clearing, the app starts empty");
  assertOldAppUntouched(env);
});

test("getLocal/setLocal stay under sc:", async () => {
  const env = install();
  const store = await freshStore();
  assert.equal(store.setLocal("theme", "dark"), true);
  assert.equal(env.ls.map.get("sc:theme"), "dark");
  assert.equal(store.getLocal("theme"), "dark");
  store.setLocal("theme", null);
  assert.ok(!env.ls.map.has("sc:theme"));
  assert.equal(store.getLocal("theme"), null);
  assertOldAppUntouched(env);
});

test("storageEstimate reports what the browser offers", async () => {
  install();
  const store = await freshStore();
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { storage: { estimate: async () => ({ usage: 1024, quota: 2048 }), persisted: async () => true, persist: async () => true } }, configurable: true });
  try {
    assert.deepEqual(await store.storageEstimate(), { usage: 1024, quota: 2048, persisted: true });
    assert.equal(await store.requestPersistence(), true);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original); else delete globalThis.navigator;
  }
});

test("saveDraftNow: a page-hide copy outlives an older IndexedDB save that finishes later (Terra r2)", async () => {
  const env = install();
  const store = await freshStore();
  await store.saveDraft({ id: "d", step: 1 });
  const slow = store.saveDraft({ id: "d", step: 2 }); // in flight, stamped before the hide
  const now = store.saveDraftNow({ id: "d", step: 3 });
  assert.equal(now.ok, true);
  assert.ok(env.ls.map.has("sc:draft"), "the emergency copy is under sc:");
  await slow;
  assert.equal((await store.loadDraft()).draft.step, 3, "the newest copy wins after the slower save lands");
  await store.saveDraft({ id: "d", step: 4 });
  assert.ok(!env.ls.map.has("sc:draft"), "a newer IndexedDB save clears the emergency copy");
  assert.equal((await store.loadDraft()).draft.step, 4);
  store.saveDraftNow(null);
  assert.equal((await store.loadDraft()).draft, null, "a hide after the workout closed records no draft");
  assertOldAppUntouched(env);
});

test("saveStateNow: a page-hide copy of the state wins over an older in-flight save (Terra r10)", async () => {
  const env = install();
  const store = await freshStore();
  const base = (await store.loadState()).state;
  const mk = (n) => ({ ...(base || {}), marker: n });
  await store.saveState(mk(1));
  const slow = store.saveState(mk(2));
  assert.equal(store.saveStateNow(mk(3)).ok, true);
  assert.ok(env.ls.map.has("sc:state"), "the emergency copy is under sc:");
  await slow;
  assert.equal((await store.loadState()).state.marker, 3);
  await store.saveState(mk(4));
  assert.ok(!env.ls.map.has("sc:state"), "a newer IndexedDB save clears the emergency copy");
  assert.equal(store.saveStateNow(null).ok, false);
  assertOldAppUntouched(env);
});

test("after a reload, saves stamp after every stored copy even if the clock has not moved (Terra r11)", async () => {
  const env = install();
  const realNow = Date.now;
  Date.now = () => 1_800_000_000_000;
  try {
    const page1 = await freshStore();
    await page1.saveState({ marker: "applied" });
    page1.saveStateNow({ marker: "applied" }); // leaving page 1: emergency copy, a later stamp
    const page2 = await freshStore(); // the reload: a new module, its stamp counter reset
    assert.equal((await page2.loadState()).state.marker, "applied");
    await page2.saveState({ marker: "undone" });
    assert.equal((await page2.loadState()).state.marker, "undone", "the newer save wins over page 1's copy");
    const page3 = await freshStore();
    assert.equal((await page3.loadState()).state.marker, "undone");
  } finally { Date.now = realNow; }
  assertOldAppUntouched(env);
});

test("the module source never names the old database or clears localStorage", async () => {
  const source = require("node:fs").readFileSync(path.join(ROOT, "app", "lib", "store.js"), "utf8").replace(/\/\/[^\n]*/g, "");
  assert.doesNotMatch(source, /comprehensive-fitness/);
  assert.doesNotMatch(source, /\.clear\(\)/);
  assert.match(source, /export const DB_NAME = "strong-coach";/);
});

test("a removal that cannot reach IndexedDB leaves a removal copy, so the old draft does not return (Astra)", async () => {
  const env = install();
  const store = await freshStore();
  await store.saveDraft(DRAFT);
  env.idb.failures.transaction = true;
  const removed = await store.saveDraft(null);
  assert.equal(removed.ok, true);
  assert.equal(removed.to, "localStorage");
  env.idb.failures.transaction = false;
  assert.equal((await store.loadDraft()).draft, null, "the discarded draft stays discarded after IndexedDB recovers");
  assertOldAppUntouched(env);
});

test("after a clear in another tab, this tab's queued saves are refused until it adopts the new generation (Astra)", async () => {
  const env = install();
  const tabA = await freshStore();
  const tabB = await freshStore();
  await tabB.saveState({ ...STATE, marker: "before" });
  await tabA.clearAppData();
  const stale = await tabB.saveState({ ...STATE, marker: "stale" });
  assert.equal(stale.ok, false);
  assert.equal(stale.stale, true);
  assert.equal(tabB.saveStateNow({ ...STATE, marker: "stale-now" }).ok, false, "emergency copies are refused too");
  assert.equal(tabB.saveDraftNow(DRAFT).ok, false);
  assert.equal((await tabA.loadState()).state, null, "nothing from before the clear came back");
  assert.equal((await tabA.saveState({ ...STATE, marker: "after" })).ok, true, "the clearing tab keeps saving");
  tabB.adoptGeneration();
  assert.equal((await tabB.saveState({ ...STATE, marker: "adopted" })).ok, true);
  assertOldAppUntouched(env);
});

test("a save already in flight when another tab clears is undone, so a fresh load finds nothing (Astra re-review)", async () => {
  const env = install();
  const tabA = await freshStore();
  const tabB = await freshStore();
  await tabB.saveState({ ...STATE, marker: "before" });
  let open; env.idb.failures.gate = new Promise((resolve) => { open = resolve; });
  const inFlight = tabB.saveState({ ...STATE, marker: "in-flight" });
  await new Promise((resolve) => setTimeout(resolve, 20)); // the write is queued, held by the gate
  const cleared = await tabA.clearAppData();
  assert.equal(cleared.ok, true);
  env.idb.failures.gate = null;
  open();
  const r = await inFlight;
  assert.equal(r.ok, false);
  assert.equal(r.stale, true);
  const fresh = await freshStore();
  assert.equal((await fresh.loadState()).state, null, "the erased workout did not come back");
  assertOldAppUntouched(env);
});

test("a failed write that resumes after a clear writes no fallback copy (Astra re-review)", async () => {
  const env = install();
  const tabA = await freshStore();
  const tabB = await freshStore();
  await tabB.saveState({ ...STATE, marker: "before" });
  env.idb.failures.open = true;
  const pending = tabB.saveState({ ...STATE, marker: "resumed" }); // its open fails on a later tick
  env.idb.failures.open = false;
  localStorage.setItem("sc:gen", "cleared-elsewhere"); // another tab's clear happened in between
  const r = await pending;
  assert.equal(r.stale, true);
  assert.equal(localStorage.getItem("sc:state"), null, "no fallback copy of the erased data");
  assertOldAppUntouched(env);
});

test("the emergency saves report stale after a clear (Astra re-review)", async () => {
  const env = install();
  const tabA = await freshStore();
  const tabB = await freshStore();
  await tabA.clearAppData();
  assert.equal(tabB.saveDraftNow(DRAFT).stale, true);
  assert.equal(tabB.saveStateNow(STATE).stale, true);
  assertOldAppUntouched(env);
});

test("an older save that falls back never replaces a newer fallback copy, in either order (Astra re-review)", async () => {
  const env = install();
  const store = await freshStore();
  env.idb.failures.transaction = true;
  const older = store.saveDraft({ ...DRAFT, marker: "older" });
  store.saveDraftNow({ ...DRAFT, marker: "newer" });
  const r = await older;
  assert.equal(r.superseded, true);
  assert.equal((await store.loadDraft()).draft.marker, "newer");
  const removal = store.saveDraft(null); // an older removal still pending
  store.saveDraftNow({ ...DRAFT, marker: "newest" });
  await removal;
  assert.equal((await store.loadDraft()).draft.marker, "newest", "the newer workout survives the older removal");
  env.idb.failures.transaction = false;
  assertOldAppUntouched(env);
});

test("a page that boots while another tab clears ignores copies from before the clear (Astra final check)", async () => {
  const env = install();
  const old = await freshStore();
  await old.saveState({ ...STATE, marker: "erased" });
  old.saveStateNow({ ...STATE, marker: "erased-fallback" });
  localStorage.setItem("sc:gen", "new-generation"); // the clearing tab's first step; deletion still pending
  const booting = await freshStore(); // boots on the new generation
  const r = await booting.loadState();
  assert.equal(r.state, null, "neither the IndexedDB nor the fallback copy of the erased data is loaded");
  assert.equal((await booting.saveState({ ...STATE, marker: "fresh" })).ok, true);
  assert.equal((await (await freshStore()).loadState()).state.marker, "fresh");
  assertOldAppUntouched(env);
});

test("copies written before generations existed still load on a never-cleared install", async () => {
  const env = install();
  localStorage.setItem("sc:state", JSON.stringify({ savedAt: "2026-12-01T00:00:00.000Z", value: { ...STATE, marker: "legacy" } }));
  assert.equal((await (await freshStore()).loadState()).state.marker, "legacy");
  assertOldAppUntouched(env);
});

test("an emergency copy never replaces a newer removal another page stamped (Astra final check)", async () => {
  const env = install();
  const realNow = Date.now;
  Date.now = () => 1_800_000_000_000;
  try {
    const page1 = await freshStore();
    const page2 = await freshStore();
    page1.saveDraftNow(DRAFT);
    page1.saveDraftNow(null); // a removal, one millisecond later
    const r = page2.saveDraftNow({ ...DRAFT, marker: "stale" }); // page 2's counter is behind
    assert.equal(r.superseded, true);
    assert.equal((await (await freshStore()).loadDraft()).draft, null, "the removal stands");
  } finally { Date.now = realNow; }
  assertOldAppUntouched(env);
});

test("upgrade: an untagged copy saved after an earlier clear still loads (Astra confirmation)", async () => {
  const env = install();
  localStorage.setItem("sc:gen", "cleared-before-v39");
  env.idb.databases.set("strong-coach", { version: 1, stores: new Map([["kv", new Map([["state", { savedAt: "2026-12-02T00:00:00.000Z", value: { ...STATE, marker: "after-old-clear" } }]])]]) });
  assert.equal((await (await freshStore()).loadState()).state.marker, "after-old-clear");
  assertOldAppUntouched(env);
});

test("a load that adopts a clear while it waits returns nothing (Astra confirmation)", async () => {
  const env = install();
  const page = await freshStore();
  await page.saveState({ ...STATE, marker: "erased" });
  const loading = page.loadState();
  localStorage.setItem("sc:gen", "cleared-meanwhile");
  page.adoptGeneration(); // what the cleared-message handler does
  assert.equal((await loading).state, null);
  assertOldAppUntouched(env);
});

test("a tie between two pages' emergency copies keeps the one already there", async () => {
  const env = install();
  const realNow = Date.now;
  Date.now = () => 1_800_000_000_000;
  try {
    const p1 = await freshStore(), p2 = await freshStore();
    p1.saveDraftNow(null);
    assert.equal(p2.saveDraftNow({ ...DRAFT, marker: "tied" }).superseded, true);
    assert.equal((await (await freshStore()).loadDraft()).draft, null);
  } finally { Date.now = realNow; }
  assertOldAppUntouched(env);
});

test("a page that lost the app to another tab writes nothing, including page-exit copies (Astra confirmation)", async () => {
  const env = install();
  const a = await freshStore(), b = await freshStore();
  a.claimWriter("page-a");
  assert.equal((await a.saveState({ ...STATE, marker: "a" })).ok, true);
  b.claimWriter("page-b"); // the browser handed the lock to b while a was suspended
  const r = await a.saveState({ ...STATE, marker: "a-late" });
  assert.equal(r.notOwner, true);
  assert.equal(a.saveDraftNow(DRAFT).notOwner, true);
  assert.equal(a.saveStateNow(STATE).notOwner, true);
  assert.equal((await b.loadState()).state.marker, "a");
  assert.equal((await b.saveState({ ...STATE, marker: "b" })).ok, true);
  await b.clearAppData();
  assert.equal(localStorage.getItem("sc:owner"), "page-b", "Clear keeps the owner id (no data)");
  assertOldAppUntouched(env);
});

test("a page that waited through a clear adopts it on taking over and saves normally (Astra confirmation)", async () => {
  const env = install();
  const waiting = await freshStore(); // evaluated before the clear
  const owner = await freshStore();
  owner.claimWriter("owner");
  await owner.clearAppData();
  await owner.saveState({ ...STATE, marker: "after-clear" });
  waiting.claimWriter("waiter"); waiting.adoptGeneration(); // what main.js own() does on taking the lock
  assert.equal((await waiting.loadState()).state.marker, "after-clear");
  assert.equal((await waiting.saveState({ ...STATE, marker: "takeover" })).ok, true);
  assert.equal((await (await freshStore()).loadState()).state.marker, "takeover");
  assertOldAppUntouched(env);
});

(async () => {
  let passed = 0;
  for (const { name, fn } of tests) {
    try { await fn(); passed += 1; console.log(`ok - ${name}`); }
    catch (error) { console.error(`not ok - ${name}\n  ${error.stack || error.message}`); }
  }
  console.log(`\nstore (D-032 unit half): ${passed}/${tests.length} passed`);
  if (passed !== tests.length) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
