"use strict";

// The lock-screen rest card (app/lib/push.js showRestCard): a quiet local notification with the rest's end time
// and the next set, shown when the page hides during a rest. It shares the rest alert's tag; the worker side
// (wording the server's private alert from the card) is in test-app-sw.js (D-027: nothing workout-derived goes to the server). Synthetic data only.

const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const map = new Map();
Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: {
  getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k)
} });

function fakeRegistration() {
  const shown = [];
  return {
    scope: "http://localhost/app/", shown,
    async showNotification(title, options) {
      for (let i = shown.length - 1; i >= 0; i--) if (shown[i].tag === options.tag) shown.splice(i, 1);
      shown.push({ title, ...options, close() { const i = shown.indexOf(this); if (i >= 0) shown.splice(i, 1); } });
    },
    async getNotifications(filter = {}) { return shown.filter((n) => !filter.tag || n.tag === filter.tag); }
  };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

(async () => {
  const push = await import(pathToFileURL(path.join(ROOT, "app", "lib", "push.js")).href);
  const reg = fakeRegistration();
  Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: { serviceWorker: { getRegistration: async () => reg } } });
  globalThis.location = { href: "http://localhost/app/" };
  globalThis.Notification = { permission: "granted" };
  const endsAt = Date.now() + 90_000;
  const next = { name: "Bench Press", set: "Set 3, 185 × 8" };

  test("the card gives the end time, the next set and progress", () => {
    const t = push.restCardText({ endsAt, next, progress: { done: 8, total: 20 } });
    assert.match(t.title, /^Rest until /);
    assert.equal(t.body, "Next: Bench Press · Set 3, 185 × 8\n8 of 20 sets done");
    assert.equal(t.alert, "Bench Press · Set 3, 185 × 8");
    assert.equal(push.restCardText({ endsAt, next: null }).alert, "");
  });

  test("no card without rest alerts on, permission, or a running rest", async () => {
    map.delete("sc:push:enabled");
    assert.equal(await push.showRestCard({ workoutId: "wk_syn", endsAt, next }), false);
    map.set("sc:push:enabled", "1");
    globalThis.Notification = { permission: "denied" };
    assert.equal(await push.showRestCard({ workoutId: "wk_syn", endsAt, next }), false);
    globalThis.Notification = { permission: "granted" };
    assert.equal(await push.showRestCard({ workoutId: "wk_syn", endsAt: Date.now() - 1, next }), false);
    assert.equal(reg.shown.length, 0);
  });

  test("the card is quiet, uses the rest alert's tag and replaces itself", async () => {
    assert.equal(await push.primeRestCard(), true);
    assert.equal(await push.showRestCard({ workoutId: "wk_syn", endsAt, next }), true);
    assert.equal(await push.showRestCard({ workoutId: "wk_syn", endsAt: endsAt + 15_000, next }), true);
    assert.equal(reg.shown.length, 1);
    const card = reg.shown[0];
    assert.equal(card.tag, push.restTag("wk_syn"));
    assert.equal(card.tag, "fitness-rest-wk_syn", "api/push/deliver.js tags the rest alert fitness-rest-<workoutId>");
    assert.equal(card.silent, true);
    assert.equal(card.data.kind, push.REST_CARD_KIND);
  });

  test("clearRestCard closes cards and leaves other notifications", async () => {
    await reg.showNotification("Rest complete", { tag: "fitness-rest-wk_done", data: { workoutId: "wk_done" } });
    await push.clearRestCard();
    assert.deepEqual(reg.shown.map((n) => n.title), ["Rest complete"]);
  });

  let passed = 0;
  for (const { name, fn } of tests) {
    try { await fn(); passed += 1; console.log(`ok - ${name}`); }
    catch (error) { console.error(`not ok - ${name}\n  ${error.stack || error.message}`); }
  }
  console.log(`\nrest card: ${passed}/${tests.length} passed`);
  if (passed !== tests.length) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
