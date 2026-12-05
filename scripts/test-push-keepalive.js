#!/usr/bin/env node
// Weekly Upstash keepalive: the Vercel cron in vercel.json calls /api/push/config?keepalive=1 and one small
// write keeps the free database from being deleted for inactivity. Only the cron runner triggers the write.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");

const root = path.join(__dirname, "..");
const target = path.join(root, "api", "push", "config.js");

function load(commands, env = {}) {
  const saved = {};
  for (const [key, value] of Object.entries({ UPSTASH_REDIS_REST_URL: "https://redis.example", UPSTASH_REDIS_REST_TOKEN: "synthetic", CRON_SECRET: "", ...env })) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  const redisMock = { isRedisConfigured: () => true, redis: async (command) => { commands.push(command); return "OK"; } };
  const original = Module._load;
  delete require.cache[require.resolve(target)];
  Module._load = function mocked(request, parent, isMain) {
    if (request === "../_lib/redis") return redisMock;
    return original.call(this, request, parent, isMain);
  };
  try { return { handler: require(target), restore: () => Object.entries(saved).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; }) }; }
  finally { Module._load = original; }
}

function response() {
  return {
    headers: {}, statusCode: 0, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return body; }
  };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("vercel.json runs the keepalive weekly on the config endpoint", () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
  const cron = (vercel.crons || []).find((entry) => entry.path === "/api/push/config?keepalive=1");
  assert.ok(cron, "keepalive cron missing");
  const fields = cron.schedule.split(" ");
  assert.equal(fields.length, 5);
  assert.notEqual(fields[4], "*", "at most weekly is enough and keeps within the Hobby once-a-day limit");
});

test("the cron runner's request writes the keepalive key", async () => {
  const commands = [];
  const { handler, restore } = load(commands);
  try {
    const res = response();
    await handler({ method: "GET", url: "/api/push/config?keepalive=1", query: { keepalive: "1" }, headers: { "user-agent": "vercel-cron/1.0" } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { keepalive: "ok" });
    assert.equal(commands.length, 1);
    assert.equal(commands[0][0], "SET");
    assert.equal(commands[0][1], "cf:keepalive");
  } finally { restore(); }
});

test("anyone else gets the ordinary config response and no write", async () => {
  const commands = [];
  const { handler, restore } = load(commands);
  try {
    const res = response();
    await handler({ method: "GET", url: "/api/push/config?keepalive=1", query: { keepalive: "1" }, headers: { "user-agent": "curl/8" } }, res);
    assert.equal(res.statusCode, 200);
    assert.ok("configured" in res.body);
    assert.equal(commands.length, 0);
  } finally { restore(); }
});

test("with CRON_SECRET set, only its bearer triggers the write", async () => {
  const commands = [];
  const { handler, restore } = load(commands, { CRON_SECRET: "synthetic-cron-secret" });
  try {
    await handler({ method: "GET", url: "/api/push/config?keepalive=1", headers: { "user-agent": "vercel-cron/1.0" } }, response());
    assert.equal(commands.length, 0);
    const res = response();
    await handler({ method: "GET", url: "/api/push/config?keepalive=1", headers: { authorization: "Bearer synthetic-cron-secret" } }, res);
    assert.deepEqual(res.body, { keepalive: "ok" });
    assert.equal(commands.length, 1);
  } finally { restore(); }
});

(async () => {
  let passed = 0;
  for (const { name, fn } of tests) {
    try { await fn(); passed += 1; console.log(`ok - ${name}`); }
    catch (error) { console.error(`not ok - ${name}\n  ${error.stack || error.message}`); }
  }
  console.log(`\npush keepalive: ${passed}/${tests.length} passed`);
  if (passed !== tests.length) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
