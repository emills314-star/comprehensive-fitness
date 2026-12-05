"use strict";

// Synthetic half of M0 steps 2-3. The fixture is made by the app's own Strong
// CSV import from invented rows, so its shapes are the real ones; no personal
// data is read. The real-data half runs scripts/migration-rehearsal.js on the
// owner's export and is not replaceable by this test.

const assert = require("node:assert/strict");
const path = require("node:path");
const migration = require("../data-migration");
const { loadBuildRuntime, rehearse, stableStringify } = require("./migration-rehearsal");

const root = path.resolve(__dirname, "..");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const SYNTHETIC_ROWS = [
  // date, workout, exercise, set order, weight, reps, rpe
  ["2026-09-01 07:30:00", "Synthetic Push", "Bench Press (Barbell)", "W", 95, 8, ""],
  ["2026-09-01 07:30:00", "Synthetic Push", "Bench Press (Barbell)", "1", 185, 9, "8"],
  ["2026-09-01 07:30:00", "Synthetic Push", "Bench Press (Barbell)", "2", 185, 7, "8.5"],
  ["2026-09-01 07:30:00", "Synthetic Push", "Bench Press (Dumbbell)", "1", 70, 10, ""],
  ["2026-09-01 07:30:00", "Synthetic Push", "Synthetic Cable Fly Machine A", "1", 50, 12, ""],
  ["2026-09-01 18:00:00", "Synthetic Pull", "Lat Pulldown (Cable)", "1", 140, 10, ""],
  ["2026-09-01 18:00:00", "Synthetic Pull", "Pull Up", "1", 0, 8, ""],
  ["2026-09-04 07:30:00", "Synthetic Push", "Bench Press (Barbell)", "1", 190, 8, "9"],
  ["2026-09-04 07:30:00", "Synthetic Push", "Bench Press (Barbell)", "D", 135, 12, ""],
  ["2026-09-04 07:30:00", "Synthetic Push", "Incline Bench Press (Barbell)", "1", 135, 10, ""],
  ["2026-09-04 07:30:00", "Synthetic Push", "Synthetic Cable Fly Machine B", "1", 40, 12, ""]
];

function syntheticCsv() {
  const header = "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,RPE";
  return [header, ...SYNTHETIC_ROWS.map(([date, workout, exercise, order, weight, reps, rpe]) =>
    [date, workout, "45m", exercise, order, weight, reps, 0, 0, rpe].join(","))].join("\n") + "\n";
}

let cachedRuntime = null;
function runtime() {
  if (!cachedRuntime) cachedRuntime = loadBuildRuntime(root);
  return cachedRuntime;
}

async function syntheticBackupText({ withTemplate = true } = {}) {
  const app = runtime();
  // A booted app: emptyData() through the load normaliser, as the phone holds it.
  app.run("data = normalizeLoadedData(emptyData()); pendingImport = null; importInProgress = false; appDataPersistenceConflict = null;");
  app.context.rehearsalCsv = syntheticCsv();
  app.run("importStrongCsv(rehearsalCsv, 'lb', { fileName: 'synthetic.csv', render: false })");
  assert.ok(app.run("Boolean(pendingImport)"), "The synthetic CSV previews");
  assert.equal(await app.run("applyPendingImport()"), true, "The synthetic CSV applies");
  if (withTemplate) {
    app.run(`data = { ...data, templates: [{ id: "synthetic-template", name: "Synthetic Push", exercises: [
      { id: "synthetic-template-bench", name: "Bench Press (Barbell)", sets: 3, reps: 8, repMin: 6, repMax: 10, restSeconds: 150, resistanceType: "external", warmups: [],
        setTypes: [{ id: "synthetic-role", type: "straight", setCount: 3, repMin: 6, repMax: 10, rpeMin: 7, rpeMax: 9, restSeconds: 150, increment: 5, incrementUnit: "lb", defaultLoad: null, defaultReps: null }] },
      { id: "synthetic-template-custom", name: "Synthetic Declared Custom", performanceExerciseId: "custom:declared", identitySource: "user_declared_custom", identityVersion: "exercise-identity/2.1.0",
        sets: 2, reps: 12, repMin: 10, repMax: 15, restSeconds: 90, resistanceType: "external", warmups: [],
        setTypes: [{ id: "synthetic-role-2", type: "straight", setCount: 2, repMin: 10, repMax: 15, rpeMin: 7, rpeMax: 9, restSeconds: 90, increment: 5, incrementUnit: "lb", defaultLoad: null, defaultReps: null }] }
    ] }] };`);
  }
  // Pre-migration exports carry no stored identity on imported exercises
  // whenever an older build imported them; strip them to rehearse that case.
  app.run("data = { ...data, exercises: data.exercises.map(({ performanceExerciseId, researchExerciseId, identitySource, identityVersion, ...rest }) => rest) };");
  // The phone stores data that has been through the app's load normaliser.
  app.run("data = normalizeLoadedData(data)");
  return JSON.stringify(app.run("window.FitnessBackupContract.createBackupExport(data)"), null, 2);
}

test("the synthetic export passes the full restore, migration, interruption and rollback matrix", async () => {
  const text = await syntheticBackupText();
  const report = await rehearse(text, { runtime: runtime() });
  const failed = report.checks.filter((item) => !item.pass);
  assert.deepEqual(failed, [], "Every check passes on synthetic data");
  assert.ok(report.checks.length >= 20, "The matrix ran in full");
  assert.ok(report.counts.sessions >= 3 && report.counts.templateExercises === 2);
});

test("stamping fills only missing identities and keeps a declared custom identity", async () => {
  const document = JSON.parse(await syntheticBackupText());
  const model = { ...document, appDataVersion: 3 };
  const { model: after, audit } = migration.migrateAppData(model, { resolveIdentity: runtime().resolveIdentity, at: "2026-11-20T12:00:00.000Z" });
  assert.ok(audit.stamped > 0 && audit.retained > 0, "Some records were stamped and some already had identities");
  const custom = after.templates[0].exercises.find((exercise) => exercise.id === "synthetic-template-custom");
  assert.equal(custom.performanceExerciseId, "custom:declared");
  const barbell = after.exercises.find((exercise) => exercise.name === "Bench Press (Barbell)");
  const dumbbell = after.exercises.find((exercise) => exercise.name === "Bench Press (Dumbbell)");
  assert.notEqual(barbell.performanceExerciseId, dumbbell.performanceExerciseId, "Named variants stay separate");
  const machineA = after.exercises.find((exercise) => exercise.name.endsWith("Machine A"));
  const machineB = after.exercises.find((exercise) => exercise.name.endsWith("Machine B"));
  assert.notEqual(machineA.performanceExerciseId, machineB.performanceExerciseId, "Unknown custom names stay separate");
  assert.equal(after.dataRevision, model.dataRevision);
  assert.deepEqual(after.coachState, migration.emptyCoachState());
  assert.equal(after.migrationAudit.at(-1).version, migration.MIGRATION_ID);
});

test("a resolver that merges two variants fails the named-variants check", async () => {
  const text = await syntheticBackupText();
  const base = runtime();
  const merging = { ...base, resolveIdentity: (record) => /Bench Press/.test(record.name || "")
    ? { performanceExerciseId: "merged_bench", researchExerciseId: "", identitySource: "rehearsal_fault", identityVersion: "x" } : base.resolveIdentity(record) };
  const report = await rehearse(text, { runtime: merging });
  const variants = report.checks.find((item) => item.name.startsWith("migration: named variants"));
  assert.equal(variants.pass, false);
  assert.ok(variants.changedPairs > 0);
  assert.equal(report.pass, false);
});

test("an unresolvable identity fails the stored-identity check and is listed by id only", async () => {
  const text = await syntheticBackupText();
  const base = runtime();
  const failing = { ...base, resolveIdentity: (record) => /Lat Pulldown/.test(record.name || "") ? {} : base.resolveIdentity(record) };
  const report = await rehearse(text, { runtime: failing });
  const stored = report.checks.find((item) => item.name.startsWith("migration: every exercise"));
  assert.equal(stored.pass, false);
  assert.ok(stored.unresolvedIds.length > 0 && stored.unresolvedIds.every((id) => typeof id === "string" && !/Pulldown/.test(id)));
});

test("a file the build cannot import stops at restore with its reason", async () => {
  const document = JSON.parse(await syntheticBackupText());
  document.sets[0].exerciseId = "missing-exercise";
  const report = await rehearse(JSON.stringify(document), { runtime: runtime() }).catch((error) => ({ thrown: error }));
  // The contract rejects it either at validation (thrown) or at the app's import (reported).
  if (report.thrown) assert.match(String(report.thrown.message), /Backup validation failed|unknown/i);
  else assert.equal(report.pass, false);
});

test("the migration refuses data it does not own and is a no-op on its own output", () => {
  const resolveIdentity = () => ({ performanceExerciseId: "x" });
  const at = "2026-11-20T12:00:00.000Z";
  assert.throws(() => migration.migrateAppData({ appDataVersion: 5 }, { resolveIdentity, at }), /not one this migration can read/);
  assert.throws(() => migration.migrateAppData({ appDataVersion: 4 }, { resolveIdentity, at }), /not one this migration can read/);
  assert.throws(() => migration.migrateAppData({ appDataVersion: 2 }, { resolveIdentity, at }), /Only app data v3/);
  assert.throws(() => migration.migrateAppData({ appDataVersion: 3 }, { at }), /resolver/);
  const once = migration.migrateAppData({ appDataVersion: 3, dataRevision: 7, sessions: [], exercises: [{ id: "e1", name: "Synthetic" }], sets: [], templates: [] }, { resolveIdentity, at });
  const twice = migration.migrateAppData(once.model, { resolveIdentity: () => { throw new Error("must not be called"); }, at });
  assert.equal(twice.changed, false);
  assert.equal(stableStringify(twice.model), stableStringify(once.model));
  assert.equal(once.model.dataRevision, 7);
});

test("a stale snapshot from an interrupted run is retaken from the current record", async () => {
  const resolveIdentity = (record) => ({ performanceExerciseId: "id_" + record.id });
  const at = "2026-11-20T12:00:00.000Z";
  const old = { appDataVersion: 3, dataRevision: 1, sessions: [], exercises: [{ id: "e1", name: "A" }], sets: [], templates: [] };
  const current = { ...old, dataRevision: 2, exercises: [...old.exercises, { id: "e2", name: "B" }] };
  const values = new Map([[migration.SNAPSHOT_KEY, old], [migration.PRIMARY_KEY, current]]);
  const storage = { get: async (key) => values.has(key) ? JSON.parse(JSON.stringify(values.get(key))) : null, put: async (key, value) => values.set(key, JSON.parse(JSON.stringify(value))) };
  const result = await migration.runStoredMigration(storage, { resolveIdentity, at });
  assert.equal(result.status, "migrated");
  assert.deepEqual(values.get(migration.SNAPSHOT_KEY), current);
  assert.deepEqual(values.get(migration.PRIMARY_KEY).exercises.map((exercise) => exercise.performanceExerciseId), ["id_e1", "id_e2"]);
});

test("the migration module is not loaded by the page or cached by the service worker", () => {
  const fs = require("node:fs");
  assert.ok(!fs.readFileSync(path.join(root, "index.html"), "utf8").includes("data-migration.js"));
  assert.ok(!fs.readFileSync(path.join(root, "sw.js"), "utf8").includes("data-migration.js"));
});

(async () => {
  let failures = 0;
  for (const { name, fn } of tests) {
    try { await fn(); console.log("PASS " + name); }
    catch (error) { failures += 1; console.error("FAIL " + name); console.error(error.stack); }
  }
  console.log(`migration-rehearsal: ${tests.length - failures}/${tests.length} passed`);
  if (failures) process.exitCode = 1;
})();
