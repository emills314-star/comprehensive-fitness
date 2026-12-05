const crypto = require("crypto");

const RETENTION_SECONDS = Object.freeze({
  installation: 180 * 24 * 60 * 60,
  timer: 7 * 24 * 60 * 60,
  workout: 90 * 24 * 60 * 60,
  mutation: 90 * 24 * 60 * 60,
  // A reminder fires at most 7 days ahead; its record outlives that by a day.
  reminder: 8 * 24 * 60 * 60
});

function installationKey(installationId) {
  return `cf:install:${installationId}`;
}

function timerKey(installationId, notificationId) {
  return `cf:timer:${installationId}:${notificationId}`;
}

// One inactivity reminder per installation (Strong Coach app). It lives in the
// installation's scoped timer namespace and is added to `cf:timers:{id}`, so
// installation deletion discovers, revokes and deletes it like a rest timer.
function reminderKey(installationId) {
  return `cf:timer:${installationId}:reminder`;
}

function legacyTimerKey(notificationId) {
  return `cf:timer:${notificationId}`;
}

function activeTimerKey(installationId, workoutId) {
  return `cf:active:${installationId}:${workoutId}`;
}

function workoutKey(installationId, sessionId) {
  return `cf:workout:${installationId}:${sessionId}`;
}

function mutationKey(installationId, mutationId) {
  return `cf:mutation:${installationId}:${mutationId}`;
}

function installationTimersKey(installationId) {
  return `cf:timers:${installationId}`;
}

function installationWorkoutsKey(installationId) {
  return `cf:workouts:${installationId}`;
}

function installationMutationsKey(installationId) {
  return `cf:mutations:${installationId}`;
}

function installationDeletionKeysKey(installationId) {
  return `cf:delete:${installationId}:keys`;
}

function scopedTimerId(installationId, requestedId) {
  return `t_${crypto.createHash("sha256").update(`${installationId}:${requestedId}`).digest("base64url").slice(0, 40)}`;
}

module.exports = {
  RETENTION_SECONDS,
  activeTimerKey,
  installationKey,
  installationMutationsKey,
  installationDeletionKeysKey,
  installationTimersKey,
  installationWorkoutsKey,
  legacyTimerKey,
  mutationKey,
  reminderKey,
  scopedTimerId,
  timerKey,
  workoutKey
};
