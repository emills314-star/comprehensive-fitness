const { isRedisConfigured, redis } = require("../_lib/redis");
const { configuredPublicAppUrl, pushConfigured } = require("../_lib/push");
const { apiHandler, json, methodNotAllowed } = require("../_lib/response");

// Upstash deletes a free database after 14 days without requests (it did, 2026-12). A weekly Vercel cron
// (vercel.json "crons") calls this endpoint with ?keepalive=1, and one small write keeps the database in use.
// It is not a separate function because the Hobby plan allows 12 per deployment. Only Vercel's cron runner
// (its user agent, or the CRON_SECRET bearer when that variable is set) triggers the write; anyone else gets
// the ordinary config response.
const KEEPALIVE_KEY = "cf:keepalive";
const KEEPALIVE_TTL_SECONDS = 40 * 24 * 60 * 60;

function keepaliveRequested(req) {
  if (req.query && req.query.keepalive === "1") return true;
  try {
    return new URL(String(req.url || "/"), "https://local.invalid").searchParams.get("keepalive") === "1";
  } catch {
    return false;
  }
}

function fromVercelCron(req) {
  const secret = process.env.CRON_SECRET || "";
  const authorization = String(req.headers?.authorization || "");
  if (secret) return authorization === `Bearer ${secret}`;
  return String(req.headers?.["user-agent"] || "").startsWith("vercel-cron/");
}

module.exports = apiHandler(async function handler(req, res) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  if (keepaliveRequested(req) && fromVercelCron(req)) {
    if (!isRedisConfigured()) return json(res, 503, { keepalive: "unconfigured" });
    await redis(["SET", KEEPALIVE_KEY, new Date().toISOString(), "EX", String(KEEPALIVE_TTL_SECONDS)]);
    return json(res, 200, { keepalive: "ok" });
  }
  const configured = isRedisConfigured() && pushConfigured();
  return json(res, 200, {
    configured,
    publicKey: configured ? process.env.VAPID_PUBLIC_KEY : "",
    scheduler: configured ? "qstash" : "unavailable",
    publicAppUrlConfigured: Boolean(configuredPublicAppUrl())
  });
});

module.exports.KEEPALIVE_KEY = KEEPALIVE_KEY;
