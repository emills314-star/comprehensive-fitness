// Backup export and import for the Strong + Coach app (APP_BUILD_SPEC §3.2).
//
// Pure: no DOM, no storage. The file is the whole state wrapped in
//   { format: "strong-coach-backup", version: 1, exportedAt, app: "Strong Coach", state }
// A backup of a newer version is refused whole, with the reason; nothing is
// partially read. Core's model.validateState runs on top of these structural
// checks at integration (pass it as `validate`).

export const BACKUP_FORMAT = "strong-coach-backup";
export const BACKUP_VERSION = 1;
export const STATE_SCHEMA = "strong-coach-state";
export const STATE_VERSION = 1;
export const MAX_BACKUP_BYTES = 64 * 1024 * 1024;

const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function pad(value) { return String(value).padStart(2, "0"); }

function localStamp(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * @param {object} state the whole strong-coach-state
 * @param {{now?: number|string|Date}} options
 * @returns {{filename: string, text: string, mime: string}}
 */
export function exportBackup(state, options = {}) {
  if (!state || typeof state !== "object" || Array.isArray(state)) throw new TypeError("There is no app state to back up.");
  const now = options.now === undefined ? new Date() : new Date(options.now);
  const payload = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    app: "Strong Coach",
    counts: { workouts: (state.workouts || []).length, exercises: (state.exercises || []).length, templates: (state.templates || []).length },
    state
  };
  return {
    filename: `strong-coach-backup-${localStamp(now)}.json`,
    text: JSON.stringify(payload),
    mime: "application/json"
  };
}

function fail(error) {
  return { ok: false, state: null, error };
}

/**
 * @param {string} text the file's contents
 * @param {{validate?: (state) => {ok: boolean, errors?: string[]}}} options
 * @returns {{ok: true, state: object, error: null, exportedAt: string|null} | {ok: false, state: null, error: string}}
 */
export function parseBackup(text, options = {}) {
  if (typeof text !== "string" || !text.trim()) return fail("The file is empty.");
  if (text.length > MAX_BACKUP_BYTES) return fail("The file is too large to be a Strong Coach backup.");
  let payload;
  try {
    payload = JSON.parse(text.replace(/^﻿/, ""), (key, value) => (BLOCKED_KEYS.has(key) ? undefined : value));
  } catch {
    return fail("This file is not a Strong Coach backup (it is not valid JSON).");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return fail("This file is not a Strong Coach backup.");
  if (payload.format !== BACKUP_FORMAT) {
    if (payload.backupSchemaVersion || payload.appDataVersion) return fail("This is a backup from the old Comprehensive Fitness app. Import your workouts from a Strong export instead.");
    return fail("This file is not a Strong Coach backup.");
  }
  const version = payload.version;
  if (!Number.isInteger(version) || version < 1) return fail("This backup has an unreadable version.");
  if (version > BACKUP_VERSION) {
    return fail(`This backup was made by a newer version of Strong Coach (backup version ${version}; this app reads version ${BACKUP_VERSION}). Update the app and try again. Nothing was imported.`);
  }
  const state = payload.state;
  if (!state || typeof state !== "object" || Array.isArray(state)) return fail("This backup has no app data in it.");
  if (state.schema !== STATE_SCHEMA) return fail("This backup's data is not in the Strong Coach format.");
  if (!Number.isInteger(state.version) || state.version < 1) return fail("This backup's data has an unreadable version.");
  if (state.version > STATE_VERSION) {
    return fail(`This backup holds data from a newer version of Strong Coach (data version ${state.version}). Update the app and try again. Nothing was imported.`);
  }
  for (const key of ["exercises", "templates", "workouts"]) {
    if (!Array.isArray(state[key])) return fail(`This backup is damaged: "${key}" is missing.`);
  }
  if (!state.settings || typeof state.settings !== "object" || Array.isArray(state.settings)) return fail("This backup is damaged: the settings are missing.");
  const ids = new Set();
  for (const workout of state.workouts) {
    if (!workout || typeof workout !== "object" || typeof workout.id !== "string" || !Array.isArray(workout.exercises)) {
      return fail("This backup is damaged: a workout is unreadable.");
    }
    if (ids.has(workout.id)) return fail("This backup is damaged: two workouts share an id.");
    ids.add(workout.id);
  }
  if (typeof options.validate === "function") {
    let verdict;
    try { verdict = options.validate(state); } catch (error) { return fail("This backup did not validate: " + String(error?.message || error)); }
    if (verdict && verdict.ok === false) return fail("This backup did not validate: " + (verdict.errors || []).slice(0, 3).join("; "));
  }
  return { ok: true, state, error: null, exportedAt: typeof payload.exportedAt === "string" ? payload.exportedAt : null };
}
