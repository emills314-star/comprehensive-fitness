"use strict";

// M0 restore proof and migration rehearsal (plan §4.2-4.3, handoff M0 steps
// 2-3). Runs a backup file through a chosen build's own code in a sandbox:
// that build's backup import (restore), its identity resolver (stamping), and
// its import again on the pre-migration snapshot (rollback).
//
// Output is aggregate only: counts, digests, pass/fail and record ids that
// failed. It never prints names, notes, loads or reps, so a report from the
// owner's real export may be read without exposing his records. Reports from
// real data belong under personal_fitness_data/reports/ and nowhere else.
//
// CLI:
//   node scripts/migration-rehearsal.js --backup <file> --build <dir> [--out <report.json>]
// <dir> is a directory holding the build to rehearse against (for the phone's
// build: `git archive <rev> | tar -x -C <dir>`). Defaults to this checkout.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const migration = require("../data-migration");

const RUNTIME_FILES = ["prescription-engine.js", "exception-resolver.js", "coach-engine.js", "loaded-bar.js", "backup-contract.js",
  "app-foundation.js", "app-coach.js", "app-views.js", "app-analysis.js", "app-workout.js", "app-sync.js", "app-history.js", "app-import.js", "app.js"];
const HISTORY_COLLECTIONS = ["sessions", "exercises", "sets", "templates", "skippedSessions", "rawImports"];

function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map((item) => item === undefined ? "null" : stableStringify(item)).join(",") + "]";
  return "{" + Object.keys(value).filter((key) => value[key] !== undefined).sort()
    .map((key) => JSON.stringify(key) + ":" + stableStringify(value[key])).join(",") + "}";
}

function digest(value) {
  return "sha256:" + crypto.createHash("sha256").update(stableStringify(value)).digest("hex");
}

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

// Which fields differ between two versions of a collection, by field name and
// count only (no values), so a report can localise a difference privately.
function fieldDifferences(beforeItems, afterItems) {
  const byId = (items) => new Map((items || []).map((item, index) => [item?.id ?? "#" + index, item]));
  const before = byId(beforeItems);
  const after = byId(afterItems);
  const fields = {};
  const bump = (key) => { fields[key] = (fields[key] || 0) + 1; };
  let missing = 0; let added = 0;
  before.forEach((item, id) => {
    if (!after.has(id)) { missing += 1; return; }
    const other = after.get(id);
    new Set([...Object.keys(item || {}), ...Object.keys(other || {})]).forEach((key) => {
      if (stableStringify(item?.[key]) !== stableStringify(other?.[key])) bump(key in (item || {}) ? (key in (other || {}) ? "changed:" + key : "removed:" + key) : "added:" + key);
    });
  });
  after.forEach((_item, id) => { if (!before.has(id)) added += 1; });
  return { missing, added, fields };
}

function collectionDigests(model) {
  return Object.fromEntries(HISTORY_COLLECTIONS.map((key) => [key, digest(model[key] || [])]));
}

function counts(model) {
  const templateExercises = (model.templates || []).reduce((sum, template) => sum + (template.exercises || []).length, 0);
  return {
    sessions: (model.sessions || []).length,
    submittedSessions: (model.sessions || []).filter((session) => session.submitted === true || session.workoutState === "completed").length,
    exercises: (model.exercises || []).length,
    sets: (model.sets || []).length,
    templates: (model.templates || []).length,
    templateExercises,
    coachPrescriptions: (model.sessions || []).filter((session) => session.coachingPrescription).length,
    activeDraft: model.activeWorkoutDraft ? 1 : 0
  };
}

function histogram(items, key) {
  const output = {};
  items.forEach((item) => { const value = String(item?.[key] ?? "(none)"); output[value] = (output[value] || 0) + 1; });
  return output;
}

// A sandboxed instance of one build. Browser effects are stubbed; the build's
// own scripts run in their real order, with app.js boot suppressed.
function loadBuildRuntime(buildRoot) {
  const storage = new Map();
  const indexed = new Map();
  let serial = 0;
  const element = { addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, set innerHTML(_value) {}, get innerHTML() { return ""; } };
  const resource = (url) => {
    const relative = String(url).replace(/^\.\//, "").replace(/^\//, "");
    const file = path.join(buildRoot, relative);
    if (!relative.startsWith("resources/") || !fs.existsSync(file)) return { ok: false, status: 404, json: async () => null };
    const text = fs.readFileSync(file, "utf8");
    return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
  };
  const context = {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    URL, URLSearchParams, TextEncoder, TextDecoder, structuredClone, Blob: typeof Blob === "undefined" ? function Blob() {} : Blob,
    navigator: { onLine: false, serviceWorker: undefined },
    document: { getElementById: (key) => key === "root" ? element : null, addEventListener() {}, createElement: () => ({ ...element, click() {}, style: {} }),
      querySelector: () => null, querySelectorAll: () => [], documentElement: { removeAttribute() {}, setAttribute() {}, dataset: {} }, body: element, visibilityState: "visible" },
    location: { hostname: "rehearsal.invalid", hash: "#today", search: "", href: "https://rehearsal.invalid/#today", origin: "https://rehearsal.invalid" },
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: (key) => storage.delete(key) },
    setTimeout: () => ++serial, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, addEventListener() {}, removeEventListener() {},
    requestAnimationFrame: () => 0, history: { state: null, replaceState() {}, pushState() {} },
    crypto: { randomUUID: () => "rehearsal-id-" + (++serial), getRandomValues: (array) => crypto.getRandomValues(array) },
    performance: { now: () => 0 }, fetch: async (url) => resource(url)
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  for (const file of RUNTIME_FILES) {
    let source = fs.readFileSync(path.join(buildRoot, file), "utf8");
    if (file === "app.js") source = source.replace(/\n\s+boot\(\);/, "\n// Rehearsal owns startup.");
    vm.runInContext(source, context, { filename: path.join(buildRoot, file) });
  }
  context.rehearsalIndexed = indexed;
  const run = (source) => vm.runInContext(source, context);
  run(`
    render = () => {};
    showAppToast = () => {};
    scheduleSave = () => {};
    saveData = () => {};
    readIndexedValue = async (key) => rehearsalIndexed.has(key) ? structuredClone(rehearsalIndexed.get(key)) : null;
    readIndexedRecord = async (key) => rehearsalIndexed.has(key) ? { value: structuredClone(rehearsalIndexed.get(key)), updatedAt: new Date(0).toISOString() } : null;
    writeIndexedValue = async (key, value) => { rehearsalIndexed.set(key, structuredClone(value)); return true; };
    writeIndexedValuesAtomically = async (writes) => { for (const write of writes) rehearsalIndexed.set(write.key, structuredClone(write.value)); return true; };
    cancelRestPush = async () => true;
  `);
  const exerciseDatabase = JSON.parse(fs.readFileSync(path.join(buildRoot, "resources", "exercise_database.json"), "utf8"));
  context.rehearsalExerciseDatabase = exerciseDatabase;
  // The phone's boot path: the public catalog only, no personal evidence.
  if (!run("installExerciseIdentityCompatibility(rehearsalExerciseDatabase)")) throw new Error("The build's identity catalog could not be installed.");
  // Values cross into the sandbox as JSON text so they are the build's own
  // realm's plain objects (its contract checks the prototype).
  const enter = (name, value) => { context.rehearsalSerialized = JSON.stringify(value === undefined ? null : value); run("this." + name + " = JSON.parse(rehearsalSerialized)"); };
  const call = (expression, value) => { enter("rehearsalInput", value); return plain(run(expression)); };
  return {
    buildRoot,
    run,
    context,
    resolveIdentity: (record) => call("exerciseIdentityFields(rehearsalInput)", record),
    sameIdentity: (left, right) => { enter("rehearsalLeft", left); enter("rehearsalRight", right); return run("samePerformanceExercise(rehearsalLeft, rehearsalRight)") === true; },
    validateBackup: (document) => call("window.FitnessBackupContract.validateAndSanitizeBackup(rehearsalInput)", document),
    // Restore through the build's own Settings import path, then export.
    async restore(text, fileName = "backup.json") {
      context.rehearsalFile = { name: fileName, size: Buffer.byteLength(text), text: async () => text };
      run("data = emptyData(); pendingImport = null; importInProgress = false; appDataPersistenceConflict = null; activeWorkoutId = ''; activeSessionId = '';");
      await run("importDataFile(rehearsalFile)");
      const status = plain(run("importStatus"));
      if (!run("Boolean(pendingImport)")) return { ok: false, stage: "preview", message: status?.message || "no preview" };
      const applied = await run("applyPendingImport()");
      if (!applied) return { ok: false, stage: "apply", message: plain(run("importStatus"))?.message || "not applied" };
      const restored = plain(run("data"));
      const draft = plain(run("rehearsalIndexed.get('active-workout-draft') ?? null"));
      const exported = call("window.FitnessBackupContract.createBackupExport(data, { activeWorkoutDraft: rehearsalInput })", draft);
      return { ok: true, restored, exported };
    }
  };
}

// Identity equivalence over distinct exercise signatures: the pairs the
// build's comparator calls "same exercise" must be the same before and after.
function equivalenceChanges(beforeRecords, afterRecords, sameIdentity) {
  const signature = (record) => stableStringify({ name: record.name, exerciseName: record.exerciseName,
    performanceExerciseId: record.performanceExerciseId, researchExerciseId: record.researchExerciseId });
  const representatives = new Map();
  beforeRecords.forEach((before, index) => {
    const key = signature(before) + "|" + signature(afterRecords[index]);
    if (!representatives.has(key)) representatives.set(key, { before, after: afterRecords[index], ids: [] });
    representatives.get(key).ids.push(before.id);
  });
  const groups = [...representatives.values()];
  const changes = [];
  for (let left = 0; left < groups.length; left += 1) {
    for (let right = left + 1; right < groups.length; right += 1) {
      const was = sameIdentity(groups[left].before, groups[right].before);
      const now = sameIdentity(groups[left].after, groups[right].after);
      if (was !== now) changes.push({ ids: [groups[left].ids[0], groups[right].ids[0]], before: was, after: now });
    }
  }
  return { distinctSignatures: groups.length, changes };
}

function addedOnlyIdentity(before, after) {
  const problems = [];
  Object.keys(before).forEach((key) => {
    if (stableStringify(before[key]) !== stableStringify(after[key])) problems.push("changed:" + key);
  });
  Object.keys(after).forEach((key) => {
    if (!(key in before) && !migration.IDENTITY_FIELDS.includes(key)) problems.push("added:" + key);
  });
  return problems;
}

function memoryStorage(initial, failOnPut = null) {
  const values = new Map(Object.entries(plain(initial)));
  let puts = 0;
  return {
    values,
    async get(key) { return values.has(key) ? plain(values.get(key)) : null; },
    async put(key, value) {
      puts += 1;
      if (failOnPut === puts) throw new Error("Injected interruption at write " + puts);
      values.set(key, plain(value));
    }
  };
}

async function rehearse(text, options) {
  const runtime = options.runtime;
  const at = options.at || "2026-11-20T12:00:00.000Z";
  const checks = [];
  const check = (name, pass, detail = {}) => checks.push({ name, pass: Boolean(pass), ...detail });
  const document = JSON.parse(text);

  // Restore proof (M0 step 2): the file restores in this build and its export
  // carries the same history.
  const fileModel = runtime.validateBackup(document);
  const restore = await runtime.restore(text);
  check("restore: the build's own import accepts and applies the file", restore.ok, restore.ok ? {} : { stage: restore.stage, message: restore.message });
  if (!restore.ok) return { checks, pass: false };
  const fileDigests = collectionDigests(fileModel);
  const restoredDigests = collectionDigests(restore.exported);
  check("restore: counts after restore equal the file", stableStringify(counts(restore.exported)) === stableStringify(counts(fileModel)),
    { file: counts(fileModel), restored: counts(restore.exported) });
  HISTORY_COLLECTIONS.forEach((key) => check("restore: " + key + " digest round-trips", fileDigests[key] === restoredDigests[key],
    fileDigests[key] === restoredDigests[key] ? {} : { differences: fieldDifferences(fileModel[key], restore.exported[key]) }));

  // Migration rehearsal (M0 step 3) on the restored data, as the phone holds it.
  const before = plain(restore.restored);
  if (restore.exported.activeWorkoutDraft) before.activeWorkoutDraft = plain(restore.exported.activeWorkoutDraft);
  const { model: after, audit } = migration.migrateAppData(before, { resolveIdentity: runtime.resolveIdentity, at });
  const untouched = Object.keys(before).filter((key) => !["exercises", "templates", "activeWorkoutDraft", "coachState", "migrationAudit", "appDataVersion", "backupSchemaVersion"].includes(key));
  const changedTopLevel = untouched.filter((key) => stableStringify(before[key]) !== stableStringify(after[key]));
  check("migration: sessions, sets, settings and every other collection are byte-identical", changedTopLevel.length === 0, { changed: changedTopLevel });
  check("migration: dataRevision unchanged (an older revision would discard an active draft)", before.dataRevision === after.dataRevision);
  const exerciseProblems = before.exercises.flatMap((exercise, index) => addedOnlyIdentity(exercise, after.exercises[index]).map((problem) => exercise.id + ":" + problem));
  check("migration: session exercises gain only identity fields", exerciseProblems.length === 0 && before.exercises.length === after.exercises.length, { problems: exerciseProblems.slice(0, 50) });
  const beforeTemplateExercises = before.templates.flatMap((template) => template.exercises || []);
  const afterTemplateExercises = after.templates.flatMap((template) => template.exercises || []);
  const templateProblems = before.templates.flatMap((template, index) => addedOnlyIdentity({ ...template, exercises: null }, { ...after.templates[index], exercises: null }).map((problem) => template.id + ":" + problem))
    .concat(beforeTemplateExercises.flatMap((exercise, index) => addedOnlyIdentity(exercise, afterTemplateExercises[index]).map((problem) => exercise.id + ":" + problem)));
  check("migration: templates and template exercises gain only identity fields", templateProblems.length === 0, { problems: templateProblems.slice(0, 50) });
  if (before.activeWorkoutDraft) {
    const draftProblems = addedOnlyIdentity({ ...before.activeWorkoutDraft, exercises: null }, { ...after.activeWorkoutDraft, exercises: null })
      .concat(before.activeWorkoutDraft.exercises.flatMap((exercise, index) => addedOnlyIdentity(exercise, after.activeWorkoutDraft.exercises[index])));
    check("migration: the active draft gains only identity fields", draftProblems.length === 0, { problems: draftProblems });
  }
  const unstamped = after.exercises.concat(afterTemplateExercises).filter((exercise) => !exercise.performanceExerciseId);
  check("migration: every exercise and template exercise has a stored identity", unstamped.length === 0,
    { stamped: audit.stamped, retained: audit.retained, unresolved: audit.unresolved.length, unresolvedIds: unstamped.slice(0, 50).map((exercise) => exercise.id) });
  const equivalence = equivalenceChanges(before.exercises.concat(beforeTemplateExercises), after.exercises.concat(afterTemplateExercises), runtime.sameIdentity);
  check("migration: named variants stay separate (same-exercise pairs unchanged)", equivalence.changes.length === 0,
    { distinctSignatures: equivalence.distinctSignatures, changedPairs: equivalence.changes.length, examples: equivalence.changes.slice(0, 20) });
  check("migration: units unchanged", stableStringify(histogram(before.sets, "weightUnit")) === stableStringify(histogram(after.sets, "weightUnit")), { units: histogram(after.sets, "weightUnit") });
  check("migration: set roles unchanged", stableStringify(histogram(before.sets, "setType")) === stableStringify(histogram(after.sets, "setType")));
  check("migration: empty coachState and app data v4", stableStringify(after.coachState) === stableStringify(migration.emptyCoachState()) && after.appDataVersion === 4);
  const asV3 = { ...plain(after), appDataVersion: 3, backupSchemaVersion: migration.SOURCE_BACKUP_SCHEMA_VERSION };
  delete asV3.coachState;
  let v3Valid = true; let v3Message = "";
  try { runtime.validateBackup(asV3); } catch (error) { v3Valid = false; v3Message = String(error.message).slice(0, 200); }
  check("migration: stamped records still pass the build's v3 contract, including coach-prescription ownership", v3Valid, v3Valid ? {} : { message: v3Message });

  // Idempotence, interruption and rollback.
  const second = migration.migrateAppData(after, { resolveIdentity: runtime.resolveIdentity, at: "2026-11-21T12:00:00.000Z" });
  check("idempotence: a second run changes nothing", second.changed === false && stableStringify(second.model) === stableStringify(after));
  const clean = memoryStorage({ [migration.PRIMARY_KEY]: before });
  await migration.runStoredMigration(clean, { resolveIdentity: runtime.resolveIdentity, at });
  const expected = stableStringify(clean.values.get(migration.PRIMARY_KEY));
  check("storage: an uninterrupted run equals the pure migration", expected === stableStringify(after));
  for (const failOnPut of [1, 2]) {
    const storage = memoryStorage({ [migration.PRIMARY_KEY]: before }, failOnPut);
    let interrupted = false;
    try { await migration.runStoredMigration(storage, { resolveIdentity: runtime.resolveIdentity, at }); } catch (_error) { interrupted = true; }
    const midway = storage.values.get(migration.PRIMARY_KEY);
    const midwayIntact = stableStringify(midway) === stableStringify(before);
    const retry = memoryStorage(Object.fromEntries(storage.values));
    const first = await migration.runStoredMigration(retry, { resolveIdentity: runtime.resolveIdentity, at });
    const rerun = await migration.runStoredMigration(retry, { resolveIdentity: runtime.resolveIdentity, at });
    check("interruption at write " + failOnPut + ": the old record survives, a re-run completes identically, a third run is a no-op",
      interrupted && midwayIntact && first.status === "migrated" && rerun.status === "already_migrated"
        && stableStringify(retry.values.get(migration.PRIMARY_KEY)) === expected
        && stableStringify(retry.values.get(migration.SNAPSHOT_KEY)) === stableStringify(before));
  }
  const snapshot = clean.values.get(migration.SNAPSHOT_KEY);
  check("rollback: the kept snapshot equals the pre-migration record", stableStringify(snapshot) === stableStringify(before));
  const rollbackDocument = { ...plain(snapshot), backupSchemaVersion: migration.SOURCE_BACKUP_SCHEMA_VERSION };
  const rollbackRuntime = options.previousRuntime || runtime;
  const rolledBack = await rollbackRuntime.restore(JSON.stringify(rollbackDocument), "rollback.json");
  check("rollback: the previous build restores the snapshot", rolledBack.ok, rolledBack.ok ? {} : { stage: rolledBack.stage, message: rolledBack.message });
  if (rolledBack.ok) {
    check("rollback: counts equal the file", stableStringify(counts(rolledBack.exported)) === stableStringify(counts(fileModel)));
    const rolledDigests = collectionDigests(rolledBack.exported);
    HISTORY_COLLECTIONS.forEach((key) => check("rollback: " + key + " digest equals the file", rolledDigests[key] === fileDigests[key]));
  }
  return { checks, pass: checks.every((item) => item.pass), counts: counts(fileModel), digests: fileDigests };
}

async function main(argv) {
  const value = (flag) => { const index = argv.indexOf(flag); return index >= 0 ? argv[index + 1] : undefined; };
  const backupPath = value("--backup");
  if (!backupPath) throw new Error("--backup <file> is required.");
  const buildRoot = path.resolve(value("--build") || path.join(__dirname, ".."));
  const previousRoot = value("--previous-build") ? path.resolve(value("--previous-build")) : buildRoot;
  const runtime = loadBuildRuntime(buildRoot);
  const previousRuntime = previousRoot === buildRoot ? runtime : loadBuildRuntime(previousRoot);
  const report = await rehearse(fs.readFileSync(backupPath, "utf8"), { runtime, previousRuntime });
  const output = { generatedAt: new Date().toISOString(), build: buildRoot, previousBuild: previousRoot, migration: migration.MIGRATION_ID, ...report };
  const out = value("--out");
  if (out) fs.writeFileSync(out, JSON.stringify(output, null, 2) + "\n");
  report.checks.forEach((item) => console.log((item.pass ? "PASS " : "FAIL ") + item.name));
  console.log(report.pass ? "Rehearsal passed." : "Rehearsal FAILED.");
  if (!report.pass) process.exitCode = 1;
}

if (require.main === module) main(process.argv.slice(2)).catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { fieldDifferences, loadBuildRuntime, rehearse, digest, stableStringify, counts, collectionDigests, equivalenceChanges, memoryStorage };
