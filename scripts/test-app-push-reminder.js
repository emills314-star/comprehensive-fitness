"use strict";

// /api/push/reminder and the "reminder" delivery kind (Strong Coach app,
// APP_BUILD_SPEC §3.2): schedule, replace, cancel, the 7-day cap, the fixed
// body (day count only, D-027) and delivery. Redis and QStash are mocked the
// way the existing push tests mock them (Module._load); the reminder's Redis
// scripts are emulated in memory by their tag.

const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const INSTALLATION_ID = "sc_installation_123456";
const TOKEN = "synthetic-reminder-token";
const DAY_S = 24 * 60 * 60;

function request(body, overrides = {}) {
  return {
    // As Vercel delivers it after the vercel.json rewrite of /api/push/reminder.
    method: "POST", url: "/api/push/schedule?endpoint=reminder", query: { endpoint: "reminder" }, body,
    socket: { remoteAddress: "198.51.100.44" },
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", "upstash-signature": "synthetic-signature", ...(overrides.headers || {}) },
    ...overrides
  };
}

function response() {
  return {
    headers: {}, statusCode: 0, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return body; }
  };
}

// ------------------------------------------------------ Redis emulator

function makeRedis() {
  const hashes = new Map();
  const sets = new Map();
  const ttls = new Map();
  const commands = [];
  const hash = (key) => { if (!hashes.has(key)) hashes.set(key, {}); return hashes.get(key); };
  const active = (key) => { const h = hashes.get(key) || {}; return !(h.status && h.status !== "active") && h.active === "1"; };
  const pairs = (list) => { const out = {}; for (let i = 0; i < list.length; i += 2) out[list[i]] = String(list[i + 1]); return out; };
  const scripts = {
    reminder_prepare_v1([rec, idx, inst], [ttl, , ...fields]) {
      if (!active(inst)) return ["revoked", ""];
      const previous = (hashes.get(rec) || {}).messageId || "";
      hashes.set(rec, pairs(fields));
      ttls.set(rec, Number(ttl));
      if (!sets.has(idx)) sets.set(idx, new Set());
      sets.get(idx).add(rec);
      return ["prepared", previous];
    },
    reminder_finalize_v1([rec, inst], [token, messageId, ttl]) {
      if (!active(inst)) return "revoked";
      const h = hashes.get(rec) || {};
      if (h.token !== token) return "replaced";
      if (["delivering", "retrying", "delivered"].includes(h.status)) { h.messageId = messageId; return h.status; }
      if (h.status !== "scheduling") return h.status || "missing";
      Object.assign(h, { status: "scheduled", messageId, schedulingError: "" });
      ttls.set(rec, Number(ttl));
      return "scheduled";
    },
    reminder_publish_failed_v1([rec], [token, error]) {
      const h = hashes.get(rec) || {};
      if (h.token !== token) return "replaced";
      if (h.status !== "scheduling") return h.status || "missing";
      Object.assign(h, { status: "publish_failed", schedulingError: error });
      return "publish_failed";
    },
    reminder_cancel_v1([rec], [at, reason]) {
      if (!hashes.has(rec)) return ["missing", ""];
      const h = hashes.get(rec);
      if (!["scheduling", "scheduled", "retrying", "publish_failed", "delivering"].includes(h.status)) return ["inactive", ""];
      Object.assign(h, { status: "canceled", canceledAt: at, cancelReason: reason });
      delete h.deliveryAttemptToken;
      return ["canceled", h.messageId || ""];
    },
    reminder_delivery_claim_v1([rec, inst], [token, attempt, nowIso, claimExpires, nowMs]) {
      if (!active(inst)) return "revoked";
      if (!hashes.has(rec)) return "missing";
      const h = hashes.get(rec);
      if (h.kind !== "reminder" || h.token !== token) return "stale";
      if (h.status === "delivering") { if (Number(h.deliveryClaimExpiresAtMs || 0) > Number(nowMs)) return "busy"; }
      else if (!["scheduling", "scheduled", "retrying"].includes(h.status)) return h.status || "missing";
      Object.assign(h, { status: "delivering", deliveryAttemptToken: attempt, deliveryClaimedAt: nowIso, deliveryClaimExpiresAtMs: claimExpires });
      h.deliveryAttemptNumber = String(Number(h.deliveryAttemptNumber || 0) + 1);
      return "claimed";
    },
    reminder_delivery_confirm_v1([rec, inst], [token, attempt]) {
      if (!active(inst)) return "revoked";
      const h = hashes.get(rec) || {};
      if (h.status !== "delivering" || h.token !== token || h.deliveryAttemptToken !== attempt) return "claim_lost";
      return "confirmed";
    },
    reminder_delivery_finish_v1([rec, inst], [token, attempt, outcome, nowIso, detail]) {
      const h = hashes.get(rec) || {};
      if (h.status !== "delivering" || h.token !== token || h.deliveryAttemptToken !== attempt) return "claim_lost";
      Object.assign(h, { status: outcome, deliveryError: detail });
      if (outcome === "delivered") { h.deliveredAt = nowIso; hash(inst).lastSuccessfulDeliveryAt = nowIso; }
      if (outcome === "invalid-subscription") Object.assign(hash(inst), { active: "0", status: "inactive", invalidAt: nowIso });
      delete h.deliveryAttemptToken;
      return outcome;
    }
  };
  const after = {}; // tag -> hook run right after that script (to interleave a cancel with a delivery)
  async function redis(command) {
    commands.push(command);
    const [name, ...rest] = command;
    if (name === "EVAL") {
      const [script, numKeys, ...args] = rest;
      const tag = String(script).match(/^-- (\S+)/)?.[1];
      if (!scripts[tag]) throw new Error(`Unexpected script ${tag}`);
      const n = Number(numKeys);
      const out = scripts[tag](args.slice(0, n), args.slice(n));
      if (after[tag]) await after[tag]();
      return out;
    }
    if (name === "HGETALL") return Object.entries(hashes.get(rest[0]) || {}).flat();
    if (name === "EXPIRE") return 1;
    throw new Error(`Unexpected Redis ${JSON.stringify(command)}`);
  }
  const arrayToHash = (value) => { const out = {}; for (let i = 0; i < value.length; i += 2) out[value[i]] = value[i + 1]; return out; };
  return { hashes, sets, ttls, commands, redis, after, getHash: async (key) => arrayToHash(await redis(["HGETALL", key])) };
}

function makeQStash() {
  const published = [];
  const deleted = [];
  let failNext = false;
  return {
    published, deleted,
    failNextPublish() { failNext = true; },
    client: () => ({
      publishJSON: async (message) => {
        if (failNext) { failNext = false; throw new Error("synthetic publish failure"); }
        published.push(message);
        return { messageId: `msg-${published.length}` };
      },
      messages: { delete: async (id) => { deleted.push(id); } }
    })
  };
}

function load(target, mocks) {
  const original = Module._load;
  const resolvedTargets = [target, "../api/_lib/reminder", "../api/_lib/reminder-endpoint", "../api/push/schedule", "../api/push/deliver"].map((name) => require.resolve(name));
  resolvedTargets.forEach((resolved) => { delete require.cache[resolved]; });
  Module._load = function mocked(requestName, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, requestName)) return mocks[requestName];
    return original.call(this, requestName, parent, isMain);
  };
  try { return require(target); } finally { Module._load = original; }
}

function harness(options = {}) {
  const redis = makeRedis();
  const qstash = makeQStash();
  const sent = [];
  let sendFailure = null;
  redis.hashes.set(`cf:install:${INSTALLATION_ID}`, {
    installationId: INSTALLATION_ID, active: options.inactive ? "0" : "1", status: options.inactive ? "inactive" : "active",
    endpoint: "https://web.push.apple.com/synthetic", p256dh: "p256", auth: "auth"
  });
  const redisMock = { redis: redis.redis, getHash: redis.getHash };
  const pushMock = {
    publicAppUrl: () => "https://coach.example",
    configuredPublicAppUrl: () => "https://coach.example",
    qstashClient: qstash.client,
    qstashReceiver: () => ({ verify: async () => true }),
    pushEndpointAllowed: () => true,
    configureWebPush: () => ({
      sendNotification: async (subscription, payload, opts) => {
        if (sendFailure) { const error = sendFailure; sendFailure = null; throw error; }
        sent.push({ subscription, payload: JSON.parse(payload), opts });
      }
    })
  };
  const calls = { authorize: 0, rate: [] };
  const securityMock = {
    authorizeInstallation: async (_req, id) => { calls.authorize += 1; return options.unauthorized ? null : { installationId: id, active: "1", status: "active" }; },
    checkRateLimit: async (scope, subject, limit, windowSeconds) => { calls.rate.push([scope, subject, limit, windowSeconds]); return options.rateLimited ? { allowed: false, retryAfter: 60 } : { allowed: true }; },
    rateLimitResponse: (res, result) => { res.setHeader("Retry-After", String(result.retryAfter)); return res.status(429).json({ error: "Request rate limit exceeded." }); }
  };
  const timerLoads = [];
  const mocks = {
    "../_lib/redis": redisMock, "./redis": redisMock,
    "../_lib/push": pushMock, "./push": pushMock,
    "../_lib/security": securityMock, "./security": securityMock,
    "./schedule": { loadTimerRecord: async (installationId, notificationId) => { timerLoads.push(notificationId); return { key: "rest-key", record: {} }; } }
  };
  const reminder = load("../api/push/schedule", mocks); // the reminder is served by schedule.js (Hobby function limit)
  const deliver = load("../api/push/deliver", mocks);
  return {
    redis, qstash, sent, calls, timerLoads,
    failNextSend(error) { sendFailure = error; },
    async call(body, method = "POST", extra = {}) { const res = response(); await reminder(request(body, { method, ...extra }), res); return res; },
    async deliver(body) { const res = response(); await deliver(request(body, { url: "/api/push/deliver" }), res); return res; },
    record: () => redis.hashes.get(`cf:timer:${INSTALLATION_ID}:reminder`)
  };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("schedule: one record per installation, QStash notBefore = now + days", async () => {
  const h = harness();
  const before = Math.floor(Date.now() / 1000);
  const res = await h.call({ installationId: INSTALLATION_ID, days: 4 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, "scheduled");
  assert.equal(res.body.days, 4);
  assert.equal(res.body.body, "It's been 4 days since your last workout.");
  assert.equal(h.qstash.published.length, 1);
  const message = h.qstash.published[0];
  assert.equal(message.url, "https://coach.example/api/push/deliver");
  assert.deepEqual(Object.keys(message.body).sort(), ["installationId", "kind", "notificationId", "token"]);
  assert.equal(message.body.kind, "reminder");
  assert.equal(message.body.notificationId, "reminder");
  assert.ok(message.notBefore >= before + 4 * DAY_S && message.notBefore <= before + 4 * DAY_S + 5);
  assert.equal(message.retries, 3);
  const record = h.record();
  assert.equal(record.status, "scheduled");
  assert.equal(record.messageId, "msg-1");
  assert.equal(record.installationId, INSTALLATION_ID);
  assert.equal(record.days, "4");
  assert.ok(h.redis.sets.get(`cf:timers:${INSTALLATION_ID}`).has(`cf:timer:${INSTALLATION_ID}:reminder`), "indexed for installation deletion");
  assert.equal(h.redis.ttls.get(`cf:timer:${INSTALLATION_ID}:reminder`), 8 * DAY_S);
  assert.deepEqual(h.calls.rate[0], ["push-reminder", INSTALLATION_ID, 180, 3600], "rate limited like schedule.js");
  assert.equal(h.calls.authorize, 1);
});

test("replace: a new schedule supersedes the old one, whose message is deleted and inert", async () => {
  const h = harness();
  await h.call({ installationId: INSTALLATION_ID, days: 4 });
  const oldToken = h.qstash.published[0].body.token;
  const res = await h.call({ installationId: INSTALLATION_ID, days: 5 });
  assert.equal(res.body.status, "scheduled");
  assert.deepEqual(h.qstash.deleted, ["msg-1"]);
  const record = h.record();
  assert.equal(record.days, "5");
  assert.notEqual(record.token, oldToken);
  assert.equal(record.messageId, "msg-2");
  const stale = await h.deliver(h.qstash.published[0].body);
  assert.equal(stale.body.status, "stale");
  assert.equal(h.sent.length, 0, "the replaced reminder never fires");
  const fresh = await h.deliver(h.qstash.published[1].body);
  assert.equal(fresh.body.status, "delivered");
  assert.equal(h.sent[0].payload.body, "It's been 5 days since your last workout.");
});

test("the delay is capped at 7 days; out-of-range day counts are refused", async () => {
  const h = harness();
  const now = Math.floor(Date.now() / 1000);
  const res = await h.call({ installationId: INSTALLATION_ID, days: 30 });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.days, 7);
  assert.ok(h.qstash.published[0].notBefore <= now + 7 * DAY_S + 5, "never more than 7 days ahead");
  assert.equal(res.body.body, "It's been 7 days since your last workout.");
  for (const days of [0, -1, 2.5, 31, "x", null]) {
    const bad = await h.call({ installationId: INSTALLATION_ID, days });
    assert.equal(bad.statusCode, 400, `days=${days}`);
  }
  const one = await h.call({ installationId: INSTALLATION_ID, days: 1 });
  assert.equal(one.body.body, "It's been 1 day since your last workout.");
});

test("cancel by POST action or DELETE; delivery after cancel sends nothing", async () => {
  const h = harness();
  await h.call({ installationId: INSTALLATION_ID, days: 3 });
  const canceled = await h.call({ installationId: INSTALLATION_ID, action: "cancel" });
  assert.equal(canceled.statusCode, 200);
  assert.equal(canceled.body.status, "canceled");
  assert.deepEqual(h.qstash.deleted, ["msg-1"]);
  assert.equal(h.record().status, "canceled");
  const late = await h.deliver(h.qstash.published[0].body);
  assert.equal(late.statusCode, 200);
  assert.equal(h.sent.length, 0);
  const again = await h.call({ installationId: INSTALLATION_ID, action: "cancel" });
  assert.equal(again.body.status, "not-found", "cancelling twice is harmless");
  await h.call({ installationId: INSTALLATION_ID, days: 3 });
  const viaDelete = await h.call({ installationId: INSTALLATION_ID }, "DELETE");
  assert.equal(viaDelete.body.status, "canceled");
  assert.equal((await h.call({ installationId: INSTALLATION_ID, action: "pause" })).statusCode, 400);
});

test("a reminder canceled or revoked after the delivery claim is not sent (Astra)", async () => {
  for (const what of ["cancel", "revoke"]) {
    const h = harness();
    await h.call({ installationId: INSTALLATION_ID, days: 3 });
    h.redis.after.reminder_delivery_claim_v1 = async () => {
      delete h.redis.after.reminder_delivery_claim_v1;
      if (what === "cancel") await h.call({ installationId: INSTALLATION_ID, action: "cancel" });
      else Object.assign(h.redis.hashes.get(`cf:install:${INSTALLATION_ID}`), { active: "0", status: "inactive" });
    };
    const res = await h.deliver(h.qstash.published[0].body);
    assert.equal(res.statusCode, 200, what);
    assert.ok(what === "cancel" ? res.body.status === "inactive" : ["inactive", "invalid-subscription"].includes(res.body.status), what + ": " + res.body.status);
    assert.equal(h.sent.length, 0, what + ": nothing reached the push provider");
  }
});

test("authorization, rate limit, method and revoked installations", async () => {
  assert.equal((await harness({ unauthorized: true }).call({ installationId: INSTALLATION_ID, days: 4 })).statusCode, 401);
  const limited = await harness({ rateLimited: true }).call({ installationId: INSTALLATION_ID, days: 4 });
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers["Retry-After"], "60");
  const h = harness();
  assert.equal((await h.call({ installationId: "short", days: 4 })).statusCode, 400);
  assert.equal((await h.call({ installationId: INSTALLATION_ID, days: 4 }, "GET")).statusCode, 405);
  const revoked = await harness({ inactive: true }).call({ installationId: INSTALLATION_ID, days: 4 });
  assert.equal(revoked.statusCode, 410);
  assert.equal(h.qstash.published.length, 0);
});

test("a failed publish is reported and leaves no live reminder", async () => {
  const h = harness();
  h.qstash.failNextPublish();
  const res = await h.call({ installationId: INSTALLATION_ID, days: 4 });
  assert.equal(res.statusCode, 502);
  assert.equal(h.record().status, "publish_failed");
});

test("D-027: only the day count reaches the server; extra workout fields are dropped", async () => {
  const h = harness();
  await h.call({ installationId: INSTALLATION_ID, days: 4, workoutName: "Upper A", exerciseName: "Bench Press (Barbell)", note: "felt heavy" });
  const stored = JSON.stringify(h.record()) + JSON.stringify(h.qstash.published);
  for (const text of ["Upper A", "Bench", "felt heavy"]) assert.ok(!stored.includes(text), `"${text}" reached the server state`);
  await h.deliver(h.qstash.published[0].body);
  assert.deepEqual(h.sent[0].payload, { kind: "reminder", title: "Strong Coach", body: "It's been 4 days since your last workout.", tag: "strong-coach-reminder", url: "/app/" });
  assert.match(h.sent[0].payload.body, /^It's been \d day(s)? since your last workout\.$/);
});

test("delivery kind 'reminder': Strong Coach title, opens /app/, delivered once, retried on failure", async () => {
  const h = harness();
  await h.call({ installationId: INSTALLATION_ID, days: 4 });
  const body = h.qstash.published[0].body;
  h.failNextSend(new Error("transient"));
  const failed = await h.deliver(body);
  assert.equal(failed.statusCode, 500, "QStash retries a transient failure");
  assert.equal(h.record().status, "retrying");
  const retried = await h.deliver(body);
  assert.equal(retried.body.status, "delivered");
  assert.equal(retried.body.kind, "reminder");
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].payload.title, "Strong Coach");
  assert.equal(h.sent[0].payload.url, "/app/");
  assert.equal(h.sent[0].subscription.endpoint, "https://web.push.apple.com/synthetic");
  const duplicate = await h.deliver(body);
  assert.equal(duplicate.statusCode, 200);
  assert.equal(h.sent.length, 1, "a duplicate QStash call does not notify twice");
  assert.deepEqual(h.timerLoads, [], "the rest-timer path is never consulted for a reminder");
});

test("an expired subscription marks the installation inactive", async () => {
  const h = harness();
  await h.call({ installationId: INSTALLATION_ID, days: 4 });
  h.failNextSend(Object.assign(new Error("gone"), { statusCode: 410 }));
  const res = await h.deliver(h.qstash.published[0].body);
  assert.equal(res.body.status, "invalid-subscription");
  assert.equal(h.redis.hashes.get(`cf:install:${INSTALLATION_ID}`).active, "0");
});

test("rest-timer deliveries (no kind) still take the rest path", async () => {
  const h = harness();
  const res = await h.deliver({ installationId: INSTALLATION_ID, notificationId: "t_rest" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, "ignored", "the mocked rest record is empty, so the unchanged rest path ignores it");
  assert.deepEqual(h.timerLoads, ["t_rest"]);
  assert.ok(!h.redis.commands.some((command) => command[0] === "EVAL" && String(command[1]).includes("reminder_")), "no reminder script on the rest path");
  const bad = await h.deliver({ installationId: "x", notificationId: "reminder", kind: "reminder", token: "t" });
  assert.equal(bad.statusCode, 400);
});

test("keys and shared constants", () => {
  const keys = require("../api/_lib/keys");
  assert.equal(keys.reminderKey(INSTALLATION_ID), `cf:timer:${INSTALLATION_ID}:reminder`, "in the installation's timer namespace, so deletion sweeps it");
  assert.equal(keys.RETENTION_SECONDS.reminder, 8 * DAY_S);
  const lib = require("../api/_lib/reminder");
  assert.equal(lib.REMINDER_MAX_DAYS, 7);
  assert.equal(lib.reminderBody(4), "It's been 4 days since your last workout.");
  assert.equal(lib.reminderBody(99), "It's been 7 days since your last workout.");
  // A Lua "--" comment runs to the end of the line: the tag must sit on its
  // own line or the whole script would be a comment that returns nil.
  for (const name of Object.keys(lib).filter((key) => key.endsWith("_SCRIPT"))) {
    const lines = lib[name].split("\n");
    assert.match(lines[0], /^-- reminder_[a-z_]+_v\d+$/, `${name}: tag line`);
    assert.ok(lines.length > 2 && lines.slice(1).every((line) => !line.trimStart().startsWith("--")), `${name}: code is not commented out`);
  }
  const observability = require("node:fs").readFileSync(path.join(__dirname, "..", "api", "_lib", "observability.js"), "utf8");
  assert.match(observability, /"\/api\/push\/reminder"/);
});

test("routing: /api/push/reminder is rewritten to schedule.js, and the deployment stays within 12 functions", async () => {
  const root = path.join(__dirname, "..");
  const vercel = JSON.parse(require("node:fs").readFileSync(path.join(root, "vercel.json"), "utf8"));
  assert.ok((vercel.rewrites || []).some((r) => r.source === "/api/push/reminder" && r.destination === "/api/push/schedule?endpoint=reminder"));
  const functions = [];
  (function walk(dir) {
    for (const entry of require("node:fs").readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full); else if (entry.name.endsWith(".js")) functions.push(full);
    }
  })(path.join(root, "api"));
  assert.ok(functions.length <= 12, `Vercel Hobby allows 12 functions per deployment; api/ has ${functions.length}`);
  // The rewritten request and a direct one (local server) both reach the reminder; a plain schedule call does not.
  const rewritten = await harness().call({ installationId: INSTALLATION_ID, days: 3 });
  assert.equal(rewritten.statusCode, 200);
  assert.equal(rewritten.body.status, "scheduled");
  const direct = await harness().call({ installationId: INSTALLATION_ID, days: 3 }, "POST", { url: "/api/push/reminder", query: {} });
  assert.equal(direct.body.status, "scheduled");
  const h = harness();
  const plain = await h.call({ installationId: INSTALLATION_ID, days: 3 }, "POST", { url: "/api/push/schedule", query: {} });
  assert.notEqual(plain.body && plain.body.status, "scheduled");
  assert.equal(h.qstash.published.length, 0);
});

(async () => {
  let passed = 0;
  for (const { name, fn } of tests) {
    try { await fn(); passed += 1; console.log(`ok - ${name}`); }
    catch (error) { console.error(`not ok - ${name}\n  ${error.stack || error.message}`); }
  }
  console.log(`\npush reminder: ${passed}/${tests.length} passed`);
  if (passed !== tests.length) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
