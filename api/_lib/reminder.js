// Inactivity reminder for the Strong Coach app (/app/). Shared by
// api/_lib/reminder-endpoint.js (schedule, replace, cancel; served at /api/push/reminder) and api/push/deliver.js
// (delivery of kind "reminder").
//
// D-027: the reminder carries no workout content. The server stores and sends
// only the day count; the body is one fixed line built from it.

const crypto = require("node:crypto");
const { RETENTION_SECONDS, installationKey, reminderKey } = require("./keys");
const { getHash, redis } = require("./redis");
const { configureWebPush, pushEndpointAllowed } = require("./push");

const REMINDER_KIND = "reminder";
const REMINDER_NOTIFICATION_ID = "reminder";
const REMINDER_MAX_DAYS = 7;
const REMINDER_MAX_REQUEST_DAYS = 30;
const REMINDER_TITLE = "Strong Coach";
const REMINDER_URL = "/app/";
const REMINDER_TAG = "strong-coach-reminder";
const REMINDER_CLAIM_SECONDS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

function reminderBody(days) {
  const count = Math.max(1, Math.min(REMINDER_MAX_DAYS, Math.floor(Number(days) || 1)));
  return `It's been ${count} ${count === 1 ? "day" : "days"} since your last workout.`;
}

function reminderPayload(days) {
  return {
    kind: REMINDER_KIND,
    title: REMINDER_TITLE,
    body: reminderBody(days),
    tag: REMINDER_TAG,
    url: REMINDER_URL
  };
}

// KEYS: record, timers index, installation. ARGV: ttl, token, then field/value pairs.
const PREPARE_REMINDER_SCRIPT = [
  "-- reminder_prepare_v1",
  "local installationStatus=redis.call('HGET',KEYS[3],'status')",
  "local installationActive=redis.call('HGET',KEYS[3],'active')",
  "if (installationStatus and installationStatus ~= 'active') or installationActive ~= '1' then return {'revoked',''} end",
  "local previousMessage=redis.call('HGET',KEYS[1],'messageId') or ''",
  "redis.call('DEL',KEYS[1])",
  "redis.call('HSET',KEYS[1],unpack(ARGV,3))",
  "redis.call('EXPIRE',KEYS[1],ARGV[1])",
  "redis.call('SADD',KEYS[2],KEYS[1])",
  "redis.call('EXPIRE',KEYS[2],ARGV[1])",
  "return {'prepared',previousMessage}"
].join("\n");

// KEYS: record, installation. ARGV: token, messageId, ttl.
const FINALIZE_REMINDER_SCRIPT = [
  "-- reminder_finalize_v1",
  "local installationStatus=redis.call('HGET',KEYS[2],'status')",
  "local installationActive=redis.call('HGET',KEYS[2],'active')",
  "if (installationStatus and installationStatus ~= 'active') or installationActive ~= '1' then return 'revoked' end",
  "if redis.call('HGET',KEYS[1],'token') ~= ARGV[1] then return 'replaced' end",
  "local currentStatus=redis.call('HGET',KEYS[1],'status')",
  "if currentStatus == 'delivering' or currentStatus == 'retrying' or currentStatus == 'delivered' then redis.call('HSET',KEYS[1],'messageId',ARGV[2]); return currentStatus end",
  "if currentStatus ~= 'scheduling' then return currentStatus or 'missing' end",
  "redis.call('HSET',KEYS[1],'status','scheduled','messageId',ARGV[2],'schedulingError','')",
  "redis.call('EXPIRE',KEYS[1],ARGV[3])",
  "return 'scheduled'"
].join("\n");

// KEYS: record. ARGV: token, error.
const FAIL_REMINDER_SCRIPT = [
  "-- reminder_publish_failed_v1",
  "if redis.call('HGET',KEYS[1],'token') ~= ARGV[1] then return 'replaced' end",
  "if redis.call('HGET',KEYS[1],'status') ~= 'scheduling' then return redis.call('HGET',KEYS[1],'status') or 'missing' end",
  "redis.call('HSET',KEYS[1],'status','publish_failed','schedulingError',ARGV[2])",
  "return 'publish_failed'"
].join("\n");

// KEYS: record. ARGV: canceledAt, reason, ttl. Returns {status, messageId}.
const CANCEL_REMINDER_SCRIPT = [
  "-- reminder_cancel_v1",
  "if redis.call('EXISTS',KEYS[1]) == 0 then return {'missing',''} end",
  "local currentStatus=redis.call('HGET',KEYS[1],'status') or ''",
  "local messageId=redis.call('HGET',KEYS[1],'messageId') or ''",
  "if currentStatus ~= 'scheduling' and currentStatus ~= 'scheduled' and currentStatus ~= 'retrying' and currentStatus ~= 'publish_failed' and currentStatus ~= 'delivering' then return {'inactive',''} end",
  "redis.call('HSET',KEYS[1],'status','canceled','canceledAt',ARGV[1],'cancelReason',ARGV[2])",
  "redis.call('HDEL',KEYS[1],'deliveryAttemptToken','deliveryClaimedAt','deliveryClaimExpiresAtMs')",
  "redis.call('EXPIRE',KEYS[1],ARGV[3])",
  "return {'canceled',messageId}"
].join("\n");

// KEYS: record, installation. ARGV: token, attemptToken, nowIso, claimExpiresMs, nowMs, ttl.
const CLAIM_REMINDER_SCRIPT = [
  "-- reminder_delivery_claim_v1",
  "local installationStatus=redis.call('HGET',KEYS[2],'status')",
  "local installationActive=redis.call('HGET',KEYS[2],'active')",
  "if (installationStatus and installationStatus ~= 'active') or installationActive ~= '1' then return 'revoked' end",
  "if redis.call('EXISTS',KEYS[1]) == 0 then return 'missing' end",
  "if redis.call('HGET',KEYS[1],'kind') ~= 'reminder' then return 'stale' end",
  "if redis.call('HGET',KEYS[1],'token') ~= ARGV[1] then return 'stale' end",
  "local currentStatus=redis.call('HGET',KEYS[1],'status')",
  "if currentStatus == 'delivering' then",
  "if tonumber(redis.call('HGET',KEYS[1],'deliveryClaimExpiresAtMs') or '0') > tonumber(ARGV[5]) then return 'busy' end",
  "elseif currentStatus ~= 'scheduling' and currentStatus ~= 'scheduled' and currentStatus ~= 'retrying' then return currentStatus or 'missing' end",
  "redis.call('HSET',KEYS[1],'status','delivering','deliveryAttemptToken',ARGV[2],'deliveryClaimedAt',ARGV[3],'deliveryClaimExpiresAtMs',ARGV[4])",
  "redis.call('HINCRBY',KEYS[1],'deliveryAttemptNumber',1)",
  "redis.call('EXPIRE',KEYS[1],ARGV[6])",
  "return 'claimed'"
].join("\n");

// KEYS: record, installation. ARGV: token, attemptToken, outcome, nowIso, detail, installationTtl.
// outcome: delivered | retrying | invalid-subscription
const FINISH_REMINDER_SCRIPT = [
  "-- reminder_delivery_finish_v1",
  "if redis.call('HGET',KEYS[1],'status') ~= 'delivering' then return 'claim_lost' end",
  "if redis.call('HGET',KEYS[1],'token') ~= ARGV[1] then return 'claim_lost' end",
  "if redis.call('HGET',KEYS[1],'deliveryAttemptToken') ~= ARGV[2] then return 'claim_lost' end",
  "redis.call('HSET',KEYS[1],'status',ARGV[3],'deliveryError',ARGV[5])",
  "if ARGV[3] == 'delivered' then redis.call('HSET',KEYS[1],'deliveredAt',ARGV[4]); redis.call('HSET',KEYS[2],'lastSuccessfulDeliveryAt',ARGV[4]) end",
  "if ARGV[3] == 'invalid-subscription' then redis.call('HSET',KEYS[2],'active','0','status','inactive','invalidAt',ARGV[4]); redis.call('EXPIRE',KEYS[2],ARGV[6]) end",
  "redis.call('HDEL',KEYS[1],'deliveryAttemptToken','deliveryClaimedAt','deliveryClaimExpiresAtMs')",
  "return ARGV[3]"
].join("\n");

// KEYS: record, installation. ARGV: token, attemptToken. Run immediately before the provider call, so a reminder
// canceled, replaced or revoked after the claim is not sent (Astra final review; the rest path does the same in
// deliver.js). A request already handed to the provider stays outside this guarantee.
const CONFIRM_REMINDER_SCRIPT = [
  "-- reminder_delivery_confirm_v1",
  "local installationStatus=redis.call('HGET',KEYS[2],'status')",
  "local installationActive=redis.call('HGET',KEYS[2],'active')",
  "if (installationStatus and installationStatus ~= 'active') or installationActive ~= '1' then return 'revoked' end",
  "if redis.call('HGET',KEYS[1],'status') ~= 'delivering' then return 'claim_lost' end",
  "if redis.call('HGET',KEYS[1],'token') ~= ARGV[1] then return 'claim_lost' end",
  "if redis.call('HGET',KEYS[1],'deliveryAttemptToken') ~= ARGV[2] then return 'claim_lost' end",
  "return 'confirmed'"
].join("\n");

function newReminderToken() {
  return crypto.randomBytes(18).toString("base64url");
}

function reminderDeduplicationId(installationId, token) {
  return `r_${crypto.createHash("sha256").update(`${installationId}:${token}`).digest("base64url").slice(0, 40)}`;
}

async function cancelReminder(installationId, reason, qstashClient) {
  const result = await redis([
    "EVAL", CANCEL_REMINDER_SCRIPT, "1", reminderKey(installationId),
    new Date().toISOString(), String(reason || "user").slice(0, 64), String(RETENTION_SECONDS.reminder)
  ]);
  const status = String(Array.isArray(result) ? result[0] : result || "missing");
  const messageId = String(Array.isArray(result) ? result[1] || "" : "");
  if (status === "canceled" && messageId) {
    try { await qstashClient().messages.delete(messageId); } catch { /* Redis cancellation is authoritative. */ }
  }
  return status;
}

// Delivery of a signed QStash call with kind "reminder". `json` and `res`
// come from deliver.js so the response contract is shared.
async function deliverReminder(body, res, json) {
  const installationId = String(body.installationId || "");
  const token = typeof body.token === "string" ? body.token : "";
  if (!token || token.length > 64) return json(res, 200, { status: "ignored" });
  const recordKey = reminderKey(installationId);
  const installKey = installationKey(installationId);
  const attemptToken = crypto.randomBytes(18).toString("base64url");
  const nowMs = Date.now();
  const claim = String(await redis([
    "EVAL", CLAIM_REMINDER_SCRIPT, "2", recordKey, installKey,
    token, attemptToken, new Date(nowMs).toISOString(), String(nowMs + REMINDER_CLAIM_SECONDS * 1000), String(nowMs),
    String(RETENTION_SECONDS.reminder)
  ]) || "");
  if (claim === "busy") return json(res, 503, { status: "in-flight", error: "Another delivery attempt still owns this reminder." });
  if (claim !== "claimed") return json(res, 200, { status: claim === "stale" ? "stale" : "inactive" });

  const finish = (outcome, detail = "") => redis([
    "EVAL", FINISH_REMINDER_SCRIPT, "2", recordKey, installKey,
    token, attemptToken, outcome, new Date().toISOString(), String(detail).slice(0, 240), String(RETENTION_SECONDS.installation)
  ]);
  const record = await getHash(recordKey);
  const installation = await getHash(installKey);
  if (installation.active !== "1" || (installation.status && installation.status !== "active") || !installation.endpoint || !pushEndpointAllowed(installation.endpoint)) {
    const state = String(await finish("invalid-subscription", "Push provider endpoint is not allowed.") || "");
    return json(res, 200, { status: state === "invalid-subscription" ? "invalid-subscription" : "inactive" });
  }
  const payload = JSON.stringify(reminderPayload(record.days));
  const confirmation = String(await redis(["EVAL", CONFIRM_REMINDER_SCRIPT, "2", recordKey, installKey, token, attemptToken]) || "");
  if (confirmation !== "confirmed") return json(res, 200, { status: "inactive" });
  try {
    await configureWebPush().sendNotification({
      endpoint: installation.endpoint,
      keys: { p256dh: installation.p256dh, auth: installation.auth }
    }, payload, { TTL: 12 * 60 * 60, urgency: "normal" });
    const state = String(await finish("delivered") || "");
    return json(res, 200, { status: state === "delivered" ? "delivered" : "inactive", kind: REMINDER_KIND });
  } catch (error) {
    if (error?.statusCode === 404 || error?.statusCode === 410) {
      const state = String(await finish("invalid-subscription", String(error.message || "Subscription expired")) || "");
      return json(res, 200, { status: state === "invalid-subscription" ? "invalid-subscription" : "inactive" });
    }
    const state = String(await finish("retrying", String(error?.message || error)) || "");
    if (state !== "retrying") return json(res, 200, { status: "inactive" });
    return json(res, 500, { error: "Reminder delivery failed and will be retried." });
  }
}

module.exports = {
  CANCEL_REMINDER_SCRIPT,
  CLAIM_REMINDER_SCRIPT,
  CONFIRM_REMINDER_SCRIPT,
  DAY_MS,
  FAIL_REMINDER_SCRIPT,
  FINALIZE_REMINDER_SCRIPT,
  FINISH_REMINDER_SCRIPT,
  PREPARE_REMINDER_SCRIPT,
  REMINDER_KIND,
  REMINDER_MAX_DAYS,
  REMINDER_MAX_REQUEST_DAYS,
  REMINDER_NOTIFICATION_ID,
  REMINDER_TAG,
  REMINDER_TITLE,
  REMINDER_URL,
  cancelReminder,
  deliverReminder,
  newReminderToken,
  reminderBody,
  reminderDeduplicationId,
  reminderPayload
};
