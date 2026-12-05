// Persistence for the Strong + Coach app (APP_BUILD_SPEC §1 and §3.2, D-032).
//
// IndexedDB database "strong-coach", object store "kv", keys "state" and
// "draft". localStorage is used only under the "sc:" prefix: "sc:state" and
// "sc:draft" hold a fallback copy when IndexedDB fails.
//
// D-032: this module never opens the old app's "comprehensive-fitness"
// database, never reads or writes an un-prefixed localStorage key, never calls
// localStorage.clear(), and never deletes any database except "strong-coach".
//
// Every function resolves (never rejects). Results carry an `error` string
// when something failed so the UI can say so.

export const DB_NAME = "strong-coach";
export const DB_VERSION = 1;
export const STORE_NAME = "kv";
export const KEY_PREFIX = "sc:";
const FALLBACK_KEYS = Object.freeze({ state: "sc:state", draft: "sc:draft" });

let dbPromise = null;
let lastError = null;

function idb() {
  try { return globalThis.indexedDB || null; } catch { return null; }
}

function local() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

function message(error) {
  return String(error?.message || error?.name || error || "Unknown storage error");
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed."));
  });
}

/**
 * Opens (once) the "strong-coach" database.
 * @returns {Promise<{ok: boolean, db: IDBDatabase|null, error: string|null}>}
 */
export function openStore() {
  if (dbPromise) return dbPromise;
  const factory = idb();
  if (!factory) {
    lastError = "IndexedDB is unavailable.";
    return Promise.resolve({ ok: false, db: null, error: lastError });
  }
  dbPromise = new Promise((resolve) => {
    let request;
    try { request = factory.open(DB_NAME, DB_VERSION); } catch (error) {
      resolve({ ok: false, db: null, error: message(error) });
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { try { db.close(); } catch { /* closing is best effort */ } dbPromise = null; };
      resolve({ ok: true, db, error: null });
    };
    request.onerror = () => resolve({ ok: false, db: null, error: message(request.error) });
    request.onblocked = () => resolve({ ok: false, db: null, error: "The app's database is blocked by another open tab." });
  }).then((result) => {
    if (!result.ok) { dbPromise = null; lastError = result.error; }
    return result;
  });
  return dbPromise;
}

async function idbGet(key) {
  const opened = await openStore();
  if (!opened.ok) throw new Error(opened.error);
  const tx = opened.db.transaction(STORE_NAME, "readonly");
  return requestResult(tx.objectStore(STORE_NAME).get(key));
}

// One put (or delete) in one readwrite transaction: resolves on complete.
async function idbWrite(key, value) {
  const opened = await openStore();
  if (!opened.ok) throw new Error(opened.error);
  return new Promise((resolve, reject) => {
    const tx = opened.db.transaction(STORE_NAME, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IndexedDB write failed."));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB write was aborted."));
    const store = tx.objectStore(STORE_NAME);
    if (value === undefined) store.delete(key);
    else store.put(value, key);
  });
}

function readFallback(key) {
  const storage = local();
  if (!storage) return null;
  try {
    const raw = storage.getItem(FALLBACK_KEYS[key]);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && "value" in parsed ? parsed : null;
  } catch { return null; }
}

function writeFallback(key, record) {
  const storage = local();
  if (!storage) throw new Error("localStorage is unavailable.");
  if (record === undefined) storage.removeItem(FALLBACK_KEYS[key]);
  else storage.setItem(FALLBACK_KEYS[key], JSON.stringify(record));
}

// Writes the fallback copy unless the copy already there is newer (Astra re-review: an older save that fell back
// overwrote a newer page-exit copy, in either order). Returns false when the newer copy was kept.
function writeFallbackIfNewer(key, record) {
  const existing = ofThisGen(readFallback(key));
  // A tie keeps the copy already there (stamps only order writes within a page).
  if (existing && String(existing.savedAt || "") >= String(record.savedAt || "")) return false;
  writeFallback(key, record);
  return true;
}

// Undoes a write that landed after Clear: deletes the key only if it still holds this save's stamp, so a newer
// post-Clear save is never removed.
async function idbDeleteIfStamp(key, savedAt) {
  const opened = await openStore();
  if (!opened.ok) return;
  await new Promise((resolve) => {
    const tx = opened.db.transaction(STORE_NAME, "readwrite");
    tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => { if (req.result && req.result.savedAt === savedAt) store.delete(key); };
  });
}

// Removes the localStorage copy only when it is not newer than what IndexedDB now holds: an
// emergency copy written at page hide must survive a slower, older IndexedDB save finishing later.
function removeFallbackQuietly(key, savedAt) {
  try {
    const existing = readFallback(key);
    if (existing && savedAt && String(existing.savedAt || "") > String(savedAt)) return;
    local()?.removeItem(FALLBACK_KEYS[key]);
  } catch { /* nothing to remove */ }
}

// A copy belongs to the generation it was written in. One from before a Clear is ignored on load, so a page that
// boots while another tab is clearing cannot read erased data back (Astra final check). Copies written before
// generations existed (no `gen` field, builds before v39) are kept on upgrade: a Clear deletes every copy, so an
// untagged copy that is still there was saved after any Clear (Astra confirmation: an upgrade hid valid history).
function ofThisGen(record) { return record && (record.gen === undefined || String(record.gen) === pageGen) ? record : null; }

async function load(key) {
  const startGen = pageGen;
  const fallback = ofThisGen(readFallback(key));
  let stored = null;
  let error = null;
  try { stored = await idbGet(key); } catch (caught) { error = message(caught); }
  const fromIdb = ofThisGen(stored && typeof stored === "object" && "value" in stored ? stored : null);
  // A Clear happened while this load waited (also one this page has adopted meanwhile): nothing from before it.
  if (staleGen() || pageGen !== startGen) return { value: null, from: null, savedAt: null, error };
  // Later saves in this page stamp after every copy already stored, even when the clock is behind (Terra r11).
  for (const c of [fallback, fromIdb]) { const ms = c && Date.parse(c.savedAt); if (ms > lastStampMs) lastStampMs = ms; }
  // The newer of the two copies wins (a fallback written while IndexedDB was failing).
  if (fallback && (!fromIdb || String(fallback.savedAt || "") > String(fromIdb.savedAt || ""))) {
    return { value: fallback.value, from: "localStorage", savedAt: fallback.savedAt || null, error };
  }
  if (fromIdb) return { value: fromIdb.value, from: "indexedDB", savedAt: fromIdb.savedAt || null, error };
  return { value: null, from: null, savedAt: null, error };
}

// Save stamps strictly increase within a page, so a fallback copy written in the same
// millisecond as an earlier IndexedDB copy is still recognised as the newer one.
let lastStampMs = 0;
function nextStamp() {
  lastStampMs = Math.max(Date.now(), lastStampMs + 1);
  return new Date(lastStampMs).toISOString();
}

// ---------- clear generation (Astra final review and re-review) ----------
// Clear this app's data writes a new generation to "sc:gen" BEFORE it deletes anything. A page keeps the generation
// it loaded with; once it no longer matches, that page's saves are refused. A save already in flight when Clear began
// is fenced: the generation is checked again after the write lands, and a write that crossed the Clear is undone
// (its stamp is deleted from the recreated database), so erased data can never come back.
const GEN_KEY = "sc:gen";
function storedGen() { try { return local()?.getItem(GEN_KEY) || "0"; } catch { return "0"; } }
let pageGen = storedGen();
/** After another tab cleared the data: this page continues on the new generation. */
export function adoptGeneration() { pageGen = storedGen(); }
function staleGen() { return storedGen() !== pageGen; }
const STALE = Object.freeze({ ok: false, stale: true, to: null, error: "This app's data was cleared in another tab." });

// ---------- owner (Astra confirmation of v40) ----------
// The page holding the app lock writes its id to "sc:owner". A browser may take the lock away from a suspended page
// (WebKit does on suspension and the back/forward cache) and give it to a waiting tab, which then claims "sc:owner".
// From that moment the old page's saves, including its page-exit copies, are refused, so two pages never write.
// A page that never claimed (no Web Locks) writes as before.
const OWNER_KEY = "sc:owner";
let writerId = null;
export function claimWriter(id) { writerId = String(id); try { local()?.setItem(OWNER_KEY, writerId); } catch { /* storage blocked */ } }
export function isWriter() {
  if (!writerId) return true;
  try { const owner = local()?.getItem(OWNER_KEY); return !owner || owner === writerId; } catch { return true; }
}
const NOT_OWNER = Object.freeze({ ok: false, notOwner: true, to: null, error: "Strong Coach is open in another tab." });

async function save(key, value) {
  if (staleGen()) return STALE;
  if (!isWriter()) return NOT_OWNER;
  const savedAt = nextStamp();
  const gen = pageGen;
  const record = value === null || value === undefined ? undefined : { savedAt, gen, value };
  try {
    await idbWrite(key, record);
    if (staleGen()) {
      // The write crossed a Clear (it landed in the deleted or the recreated database): undo it.
      if (record) await idbDeleteIfStamp(key, savedAt).catch(() => undefined);
      return STALE;
    }
    removeFallbackQuietly(key, savedAt);
    return { ok: true, to: "indexedDB", error: null };
  } catch (caught) {
    const idbError = message(caught);
    lastError = idbError;
    if (staleGen()) return STALE; // the failed write resumed after a Clear: never write the old data to the fallback
    try {
      // A removal that could not reach IndexedDB leaves a stamped "removed" copy, so the older IndexedDB record
      // cannot come back on the next load (Astra final review: a discarded workout returned).
      const wrote = writeFallbackIfNewer(key, record || { savedAt, gen, value: null });
      return wrote ? { ok: true, to: "localStorage", error: idbError } : { ok: true, to: "localStorage", superseded: true, error: idbError };
    } catch (fallbackError) {
      return { ok: false, to: null, error: idbError + "; fallback failed: " + message(fallbackError) };
    }
  }
}

/** @returns {Promise<{state: object|null, from: "indexedDB"|"localStorage"|null, savedAt: string|null, error: string|null}>} */
export async function loadState() {
  const result = await load("state");
  return { state: result.value, from: result.from, savedAt: result.savedAt, error: result.error };
}

/** @returns {Promise<{ok: boolean, to: "indexedDB"|"localStorage"|null, error: string|null}>} */
export function saveState(state) {
  if (!state || typeof state !== "object") return Promise.resolve({ ok: false, to: null, error: "No state to save." });
  return save("state", state);
}

/** @returns {Promise<{draft: object|null, from: "indexedDB"|"localStorage"|null, savedAt: string|null, error: string|null}>} */
export async function loadDraft() {
  const result = await load("draft");
  return { draft: result.value, from: result.from, savedAt: result.savedAt, error: result.error };
}

/**
 * Synchronous emergency save of the active workout to localStorage (under "sc:draft"), for
 * pagehide and visibilitychange, when an IndexedDB write may not finish before the page goes.
 * The newer of the two copies wins on load; the next IndexedDB save clears this one.
 * @returns {{ok: boolean, error: string|null}}
 */
export function saveDraftNow(draft) {
  if (staleGen()) return { ok: false, stale: true, error: STALE.error };
  if (!isWriter()) return NOT_OWNER;
  try {
    // Never over a newer copy, e.g. a removal another tab stamped later (Astra final check).
    const wrote = writeFallbackIfNewer("draft", { savedAt: nextStamp(), gen: pageGen, value: draft ?? null });
    return wrote ? { ok: true, error: null } : { ok: true, superseded: true, error: null };
  } catch (caught) { return { ok: false, error: message(caught) }; }
}

/**
 * Synchronous emergency copy of the state to localStorage, for a page that is being left while an IndexedDB
 * write may still be in flight (Terra r10: a coach decision lost on an immediate reload). The newer stamp wins on load.
 */
export function saveStateNow(state) {
  if (staleGen()) return { ok: false, stale: true, error: STALE.error };
  if (!isWriter()) return NOT_OWNER;
  try {
    if (!state || typeof state !== "object") return { ok: false, error: "No state to save." };
    const wrote = writeFallbackIfNewer("state", { savedAt: nextStamp(), gen: pageGen, value: state });
    return wrote ? { ok: true, error: null } : { ok: true, superseded: true, error: null };
  } catch (caught) { return { ok: false, error: message(caught) }; }
}

/** Saves the active workout; `null` removes it. */
export function saveDraft(draft) {
  return save("draft", draft ?? null);
}

/**
 * Deletes this app's data only: the "strong-coach" database and every
 * "sc:" localStorage key. Nothing else is touched.
 * @returns {Promise<{ok: boolean, removedKeys: number, error: string|null}>}
 */
export async function clearAppData() {
  let removedKeys = 0;
  const errors = [];
  // The new generation goes first: any save from before this moment that lands later is refused or undone.
  const storage = local();
  const gen = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  try { storage?.setItem(GEN_KEY, gen); } catch (error) { errors.push(message(error)); }
  pageGen = storedGen();
  if (dbPromise) {
    try { const opened = await dbPromise; opened.db?.close(); } catch { /* already closed */ }
    dbPromise = null;
  }
  const factory = idb();
  if (factory) {
    await new Promise((resolve) => {
      let settled = false;
      let timer = 0;
      const done = (error) => { if (settled) return; settled = true; clearTimeout(timer); if (error) errors.push(error); resolve(); };
      try {
        const request = factory.deleteDatabase(DB_NAME);
        request.onsuccess = () => done(null);
        request.onerror = () => done(message(request.error));
        request.onblocked = () => { /* waits for other tabs to close; onsuccess follows */ };
      } catch (error) { done(message(error)); }
      timer = setTimeout(() => done("Deleting the app's database is taking long; close other Strong Coach tabs."), 10000);
      if (settled) clearTimeout(timer);
    });
  }
  if (storage) {
    try {
      const keys = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (typeof key === "string" && key.startsWith(KEY_PREFIX) && key !== GEN_KEY && key !== OWNER_KEY) keys.push(key);
      }
      keys.forEach((key) => { storage.removeItem(key); removedKeys += 1; });
    } catch (error) { errors.push(message(error)); }
  }
  return { ok: errors.length === 0, removedKeys, error: errors.length ? errors.join("; ") : null };
}

/** @returns {Promise<{usage: number|null, quota: number|null, persisted: boolean|null}>} */
export async function storageEstimate() {
  const storage = globalThis.navigator?.storage;
  const result = { usage: null, quota: null, persisted: null };
  try {
    if (storage?.estimate) {
      const estimate = await storage.estimate();
      result.usage = Number.isFinite(estimate?.usage) ? estimate.usage : null;
      result.quota = Number.isFinite(estimate?.quota) ? estimate.quota : null;
    }
    if (storage?.persisted) result.persisted = Boolean(await storage.persisted());
  } catch { /* estimates are optional */ }
  return result;
}

/** Asks the browser to keep this origin's storage (best effort). */
export async function requestPersistence() {
  try { return Boolean(await globalThis.navigator?.storage?.persist?.()); } catch { return false; }
}

/** The last IndexedDB failure this session, if any. */
export function lastStorageError() {
  return lastError;
}

/** sc:-prefixed localStorage helpers for small settings (push identity etc.). */
export function getLocal(name) {
  try { return local()?.getItem(KEY_PREFIX + name) ?? null; } catch { return null; }
}

export function setLocal(name, value) {
  try {
    if (value === null || value === undefined) local()?.removeItem(KEY_PREFIX + name);
    else local()?.setItem(KEY_PREFIX + name, String(value));
    return true;
  } catch { return false; }
}
