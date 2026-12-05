/*
 * Strong + Coach M0 data migration (plan §4.3, handoff M0 step 3).
 *
 * NOT WIRED: no page loads this file and the service worker does not cache
 * it. It exists so the migration can be rehearsed on a copy of the owner's
 * export before anything that changes stored data reaches the phone. Wiring it
 * into boot is a later, separately authorized change.
 *
 * What it does to an app-data v3 record, and nothing else:
 *   1. stamps a stored exercise identity on every session exercise, template
 *      exercise and active-draft exercise that has none, using the resolver the
 *      running build already uses (injected), adding only absent fields;
 *   2. adds an empty `coachState` record;
 *   3. appends one migration audit entry and sets appDataVersion 4.
 * It never changes a session, a set, a stored coach prescription, a unit, a
 * role, a template field other than the added identity fields, or
 * `dataRevision` (an older revision makes the app discard an active draft).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.FitnessDataMigration = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const SOURCE_APP_DATA_VERSION = 3;
  const TARGET_APP_DATA_VERSION = 4;
  const SOURCE_BACKUP_SCHEMA_VERSION = "comprehensive-fitness-backup/3.0.0";
  const TARGET_BACKUP_SCHEMA_VERSION = "comprehensive-fitness-backup/4.0.0";
  const COACH_STATE_CONTRACT_VERSION = "comprehensive-fitness-coach-state/1.0.0";
  const MIGRATION_ID = "strong-coach-m0/identity-stamp-and-coach-state/1";
  const IDENTITY_FIELDS = Object.freeze(["performanceExerciseId", "researchExerciseId", "identitySource", "identityVersion"]);
  const PRIMARY_KEY = "app-data";
  const SNAPSHOT_KEY = "app-data-pre-v4";
  // The app's own draft-restore id rule (app-foundation.js, draft restore).
  const VALID_IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function emptyCoachState() {
    return {
      contractVersion: COACH_STATE_CONTRACT_VERSION,
      lifts: {},
      experiments: [],
      contextAnswers: [],
      noticeLog: [],
      dismissed: [],
      reviewLastAt: null
    };
  }

  function hasIdentity(record) {
    return typeof record?.performanceExerciseId === "string" && record.performanceExerciseId.trim() !== "";
  }

  function stampRecord(record, resolveIdentity, path, audit) {
    audit.inspected += 1;
    if (hasIdentity(record)) {
      audit.retained += 1;
      return record;
    }
    let fields = null;
    try { fields = resolveIdentity(clone(record)); } catch (_error) { fields = null; }
    const id = typeof fields?.performanceExerciseId === "string" ? fields.performanceExerciseId.trim() : "";
    if (!id || !VALID_IDENTITY.test(id)) {
      audit.unresolved.push(path);
      return record;
    }
    const stamped = { ...record };
    IDENTITY_FIELDS.forEach((key) => {
      if (record[key] === undefined && fields[key] !== undefined) stamped[key] = fields[key];
    });
    stamped.performanceExerciseId = record.performanceExerciseId === undefined || record.performanceExerciseId === null
      || record.performanceExerciseId === "" ? id : record.performanceExerciseId;
    audit.stamped += 1;
    return stamped;
  }

  function isMigrated(model) {
    return Number(model?.appDataVersion) === TARGET_APP_DATA_VERSION
      && model.coachState && typeof model.coachState === "object"
      && Array.isArray(model.migrationAudit) && model.migrationAudit.some((entry) => entry?.version === MIGRATION_ID);
  }

  // Pure: returns { model, changed, audit }. Throws on a version it does not own.
  function migrateAppData(input, options) {
    if (typeof options?.resolveIdentity !== "function") throw new TypeError("An identity resolver is required.");
    if (typeof options.at !== "string" || !Number.isFinite(Date.parse(options.at))) throw new TypeError("A migration timestamp is required.");
    const version = Number(input?.appDataVersion);
    if (isMigrated(input)) return { model: clone(input), changed: false, audit: null };
    if (version > TARGET_APP_DATA_VERSION || (version === TARGET_APP_DATA_VERSION && !isMigrated(input))) {
      throw new Error("App data version " + input?.appDataVersion + " is not one this migration can read.");
    }
    if (version !== SOURCE_APP_DATA_VERSION) throw new Error("Only app data v3 is migrated; older data is upgraded by the app first.");
    const model = clone(input);
    const audit = { inspected: 0, stamped: 0, retained: 0, unresolved: [] };
    model.exercises = (model.exercises || []).map((exercise, index) =>
      stampRecord(exercise, options.resolveIdentity, "exercises[" + index + "]#" + exercise.id, audit));
    model.templates = (model.templates || []).map((template, templateIndex) => Array.isArray(template.exercises)
      ? { ...template, exercises: template.exercises.map((exercise, index) =>
        stampRecord(exercise, options.resolveIdentity, "templates[" + templateIndex + "].exercises[" + index + "]#" + exercise.id, audit)) }
      : template);
    if (model.activeWorkoutDraft && Array.isArray(model.activeWorkoutDraft.exercises)) {
      model.activeWorkoutDraft = { ...model.activeWorkoutDraft, exercises: model.activeWorkoutDraft.exercises.map((exercise, index) =>
        stampRecord(exercise, options.resolveIdentity, "activeWorkoutDraft.exercises[" + index + "]#" + exercise.id, audit)) };
    }
    if (!model.coachState) model.coachState = emptyCoachState();
    model.migrationAudit = [...(Array.isArray(model.migrationAudit) ? model.migrationAudit : []), {
      version: MIGRATION_ID, startedAt: options.at, completedAt: options.at,
      inspected: audit.inspected, changed: audit.stamped, explicitRetained: audit.retained,
      unresolved: audit.unresolved.length, changes: audit.unresolved.map((path) => ({ path, outcome: "identity_unresolved" }))
    }];
    model.appDataVersion = TARGET_APP_DATA_VERSION;
    if (model.backupSchemaVersion !== undefined) model.backupSchemaVersion = TARGET_BACKUP_SCHEMA_VERSION;
    return { model, changed: true, audit };
  }

  // Storage protocol. `storage` is { get(key), put(key, value) } where each
  // put is atomic (one IndexedDB put). Order: keep the untouched snapshot
  // first, then replace the primary record in one put. An interruption at any
  // point leaves either the old record or the new one, and a re-run finishes
  // from the snapshot, so the result does not depend on where it stopped.
  async function runStoredMigration(storage, options) {
    const current = await storage.get(PRIMARY_KEY);
    if (!current) return { status: "no_data" };
    if (isMigrated(current)) return { status: "already_migrated" };
    let snapshot = await storage.get(SNAPSHOT_KEY);
    if (!snapshot || JSON.stringify(snapshot) !== JSON.stringify(current)) {
      // No snapshot yet, or one left by an interrupted run while the primary
      // has since changed (still unmigrated): the primary is the truth, so the
      // snapshot is retaken from it. Never migrate from a stale snapshot.
      await storage.put(SNAPSHOT_KEY, clone(current));
      snapshot = await storage.get(SNAPSHOT_KEY);
      if (JSON.stringify(snapshot) !== JSON.stringify(current)) return { status: "snapshot_unverified" };
    }
    const result = migrateAppData(snapshot, options);
    await storage.put(PRIMARY_KEY, result.model);
    return { status: "migrated", audit: result.audit };
  }

  return Object.freeze({
    SOURCE_APP_DATA_VERSION,
    TARGET_APP_DATA_VERSION,
    SOURCE_BACKUP_SCHEMA_VERSION,
    TARGET_BACKUP_SCHEMA_VERSION,
    COACH_STATE_CONTRACT_VERSION,
    MIGRATION_ID,
    IDENTITY_FIELDS,
    PRIMARY_KEY,
    SNAPSHOT_KEY,
    emptyCoachState,
    isMigrated,
    migrateAppData,
    runStoredMigration
  });
});
