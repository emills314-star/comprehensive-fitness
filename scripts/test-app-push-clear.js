"use strict";

// Clear this app's data with push cleanup that could not reach the server (Astra re-review, finding 8): the
// credentials a pending revocation needs survive the clear (and nothing else does), and the retry then reaches
// the server with them. Synthetic ids only; fetch, localStorage and IndexedDB are fakes.

const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const url = (f) => pathToFileURL(path.join(ROOT, "app", "lib", f)).href;

const map = new Map();
Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: {
  get length() { return map.size; },
  key: (i) => [...map.keys()][i] ?? null,
  getItem: (k) => (map.has(k) ? map.get(k) : null),
  setItem: (k, v) => map.set(k, String(v)),
  removeItem: (k) => map.delete(k),
  clear() { throw new Error("never"); }
} });
globalThis.indexedDB = undefined;

(async () => {
  const push = await import(url("push.js"));
  const store = await import(url("store.js"));
  const calls = [];
  let online = false;
  globalThis.fetch = async (p, init) => {
    calls.push({ path: p, auth: init.headers.Authorization || null });
    if (!online) throw new Error("offline");
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  map.set("sc:push:installationId", "sc_synthetic_install_01");
  map.set("sc:push:token", "synthetic-bearer");
  map.set("sc:push:enabled", "1");
  map.set("sc:state", JSON.stringify({ savedAt: "2026-12-01T00:00:00.000Z", value: { marker: "erase me" } }));

  // The order clear-go uses.
  const off = await push.disablePush().catch(() => ({ ok: false }));
  assert.equal(off.ok, false, "offline: the server could not be told");
  const retry = off.ok ? null : push.pendingRevokeIdentity();
  assert.deepEqual(retry, { installationId: "sc_synthetic_install_01", token: "synthetic-bearer" });
  await store.clearAppData();
  push.keepPendingRevoke(retry);
  assert.deepEqual([...map.keys()].sort(), ["sc:gen", "sc:push:clearRetry", "sc:push:installationId", "sc:push:pendingRevoke", "sc:push:token"], "only the retry credentials and the clear generation remain");

  online = true;
  calls.length = 0;
  const r = await push.retryPendingRevoke();
  assert.equal(r.ok, true);
  assert.deepEqual(calls.map((c) => [c.path, c.auth]), [["/api/push/revoke", "Bearer synthetic-bearer"]]);
  assert.equal(map.get("sc:push:pendingRevoke"), undefined, "the retry clears the flag");
  assert.deepEqual([...map.keys()], ["sc:gen"], "and disposes of the identity kept only for it (Astra final check)");

  // An identity registered again after the Clear is in use: a later successful retry must not remove it.
  map.set("sc:push:installationId", "sc_synthetic_install_02"); map.set("sc:push:token", "bearer-2");
  push.keepPendingRevoke({ installationId: "sc_synthetic_install_02", token: "bearer-2" });
  map.delete("sc:push:clearRetry"); // what a successful enable does
  map.set("sc:push:pendingRevoke", "1");
  assert.equal((await push.retryPendingRevoke()).ok, true);
  assert.equal(map.get("sc:push:installationId"), "sc_synthetic_install_02", "an ordinary retry keeps the identity");
  // A retry for identity A still in flight when a Clear leaves identity B pending: B stays pending (Astra confirmation).
  map.clear(); map.set("sc:gen", "g");
  map.set("sc:push:installationId", "sc_synthetic_install_0A"); map.set("sc:push:token", "bearer-A"); map.set("sc:push:pendingRevoke", "1");
  let releaseA;
  globalThis.fetch = (p, init) => new Promise((resolve) => { releaseA = () => resolve({ ok: true, status: 200, json: async () => ({ ok: true }) }); });
  const inFlight = push.retryPendingRevoke();
  push.keepPendingRevoke({ installationId: "sc_synthetic_install_0B", token: "bearer-B" });
  releaseA();
  await inFlight;
  assert.equal(map.get("sc:push:pendingRevoke"), "1", "B is still pending");
  assert.equal(map.get("sc:push:installationId"), "sc_synthetic_install_0B");
  assert.equal(map.get("sc:push:token"), "bearer-B");
  console.log("ok - a clear with failed push cleanup keeps only what the revocation retry needs, and the retry reaches the server");
  console.log("\napp push clear: 1/1 passed");
})().catch((error) => { console.error("not ok -", error.stack || error); process.exit(1); });
