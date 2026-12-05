// Inactivity reminder for the Strong Coach app (APP_BUILD_SPEC §3.2), served at /api/push/reminder.
//
// It is not its own function: the Vercel Hobby plan allows 12 functions per deployment, so vercel.json rewrites
// /api/push/reminder to /api/push/schedule?endpoint=reminder and schedule.js hands the request to reminderHandler.
//
//   POST   { installationId, days }              schedule, or replace the one reminder
//   POST   { installationId, action: "cancel" }  cancel
//   DELETE { installationId }                    cancel
//
// Authorized and rate limited like /api/push/schedule. One reminder per
// installation (`reminderKey` in _lib/keys.js). QStash `notBefore` is
// now + days, with days capped at 7. The pushed body is a fixed line holding
// only the day count; no workout content reaches the server (D-027).

const { authorizeInstallation, checkRateLimit, rateLimitResponse } = require("./security");
const { RETENTION_SECONDS, installationKey, installationTimersKey, reminderKey } = require("./keys");
const { redis } = require("./redis");
const { publicAppUrl, qstashClient } = require("./push");
const { apiHandler, json, methodNotAllowed } = require("./response");
const { validInstallationId, validInteger, validateJsonRequest } = require("./validation");
const {
  DAY_MS,
  FAIL_REMINDER_SCRIPT,
  FINALIZE_REMINDER_SCRIPT,
  PREPARE_REMINDER_SCRIPT,
  REMINDER_KIND,
  REMINDER_MAX_DAYS,
  REMINDER_MAX_REQUEST_DAYS,
  REMINDER_NOTIFICATION_ID,
  cancelReminder,
  newReminderToken,
  reminderBody,
  reminderDeduplicationId
} = require("./reminder");

async function deleteMessageQuietly(messageId) {
  if (!messageId) return;
  try { await qstashClient().messages.delete(messageId); } catch { /* the token check makes a stale message inert */ }
}

async function reminderHandler(req, res) {
  if (!["POST", "DELETE"].includes(req.method)) return methodNotAllowed(res, ["POST", "DELETE"]);
  const parsed = validateJsonRequest(req, 2 * 1024);
  if (!parsed.ok) return json(res, parsed.status, { error: parsed.error });
  const body = parsed.body;
  if (!validInstallationId(body.installationId)) return json(res, 400, { error: "A valid installation is required." });
  const installation = await authorizeInstallation(req, body.installationId);
  if (!installation) return json(res, 401, { error: "Installation authorization failed." });
  const limit = await checkRateLimit("push-reminder", body.installationId, 180, 60 * 60);
  if (!limit.allowed) return rateLimitResponse(res, limit);

  if (req.method === "DELETE" || body.action === "cancel") {
    const status = await cancelReminder(body.installationId, "user", qstashClient);
    return json(res, 200, { status: status === "canceled" ? "canceled" : "not-found", previous: status });
  }
  if (body.action != null && body.action !== "schedule") return json(res, 400, { error: "Unknown reminder action." });

  if (!validInteger(body.days, 1, REMINDER_MAX_REQUEST_DAYS)) {
    return json(res, 400, { error: `Reminder days must be a whole number from 1 to ${REMINDER_MAX_REQUEST_DAYS}.` });
  }
  const days = Math.min(REMINDER_MAX_DAYS, Number(body.days));
  const nowMs = Date.now();
  const dueAtMs = nowMs + days * DAY_MS;
  const token = newReminderToken();
  const recordKey = reminderKey(body.installationId);
  const installKey = installationKey(body.installationId);
  const record = {
    kind: REMINDER_KIND,
    notificationId: REMINDER_NOTIFICATION_ID,
    installationId: body.installationId,
    token,
    days: String(days),
    dueAt: new Date(dueAtMs).toISOString(),
    status: "scheduling",
    createdAt: new Date(nowMs).toISOString(),
    messageId: "",
    schedulingError: "",
    deliveryAttemptNumber: "0"
  };
  const prepared = await redis([
    "EVAL", PREPARE_REMINDER_SCRIPT, "3", recordKey, installationTimersKey(body.installationId), installKey,
    String(RETENTION_SECONDS.reminder), token,
    ...Object.entries(record).flatMap(([field, value]) => [field, String(value)])
  ]);
  const prepareStatus = String(Array.isArray(prepared) ? prepared[0] : prepared || "");
  const previousMessageId = String(Array.isArray(prepared) ? prepared[1] || "" : "");
  if (prepareStatus === "revoked") return json(res, 410, { status: "revoked", error: "This installation is deleting or deleted." });
  if (prepareStatus !== "prepared") return json(res, 409, { status: prepareStatus || "conflict", error: "The reminder could not be prepared." });
  if (previousMessageId) await deleteMessageQuietly(previousMessageId);

  let response;
  try {
    response = await qstashClient().publishJSON({
      url: `${publicAppUrl()}/api/push/deliver`,
      body: { installationId: body.installationId, notificationId: REMINDER_NOTIFICATION_ID, kind: REMINDER_KIND, token },
      notBefore: Math.ceil(dueAtMs / 1000),
      retries: 3,
      deduplicationId: reminderDeduplicationId(body.installationId, token),
      label: "strong-coach-reminder"
    });
  } catch (error) {
    await redis(["EVAL", FAIL_REMINDER_SCRIPT, "1", recordKey, token, String(error?.message || error).slice(0, 240)]);
    return json(res, 502, { status: "publish_failed", error: "Reminder scheduling failed and can be retried." });
  }
  const messageId = typeof response?.messageId === "string" ? response.messageId.slice(0, 256) : "";
  if (!messageId) {
    await redis(["EVAL", FAIL_REMINDER_SCRIPT, "1", recordKey, token, "Scheduler returned an invalid response."]);
    return json(res, 502, { status: "publish_failed", error: "The scheduler returned an invalid response." });
  }
  const finalized = String(await redis([
    "EVAL", FINALIZE_REMINDER_SCRIPT, "2", recordKey, installKey, token, messageId, String(RETENTION_SECONDS.reminder)
  ]) || "");
  if (finalized === "revoked") {
    await deleteMessageQuietly(messageId);
    return json(res, 410, { status: "revoked", error: "This installation is deleting or deleted." });
  }
  if (finalized !== "scheduled" && finalized !== "delivering" && finalized !== "retrying" && finalized !== "delivered") {
    // Replaced or canceled while publishing: this message must not fire.
    await deleteMessageQuietly(messageId);
    return json(res, 200, { status: finalized === "replaced" ? "replaced" : "canceled", idempotent: true });
  }
  return json(res, 200, { status: "scheduled", days, dueAt: record.dueAt, body: reminderBody(days) });
}

module.exports = apiHandler(reminderHandler);
module.exports.reminderHandler = reminderHandler;
