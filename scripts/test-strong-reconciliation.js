"use strict";

// Synthetic half of M0 step 5: Strong re-import as reconciliation. Both CSV
// files are invented; they are parsed by this build's own Strong parser. The
// same matrix must later pass on a copy of the owner's data.

const assert = require("node:assert/strict");
const path = require("node:path");
const reconciliation = require("../strong-reconciliation");
const { loadBuildRuntime } = require("./migration-rehearsal");

const root = path.resolve(__dirname, "..");
const app = loadBuildRuntime(root);
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const plain = (value) => JSON.parse(JSON.stringify(value));
const AT = "2026-11-21T12:00:00.000Z";

const HEADER = "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,RPE";
const row = (date, workout, exercise, order, weight, reps, rpe = "") => [date, workout, "40m", exercise, order, weight, reps, 0, 0, rpe].join(",");
const W = {
  identical: (reps = 9) => [row("2026-09-01 07:00:00", "Synthetic A", "Bench Press (Barbell)", "1", 185, reps), row("2026-09-01 07:00:00", "Synthetic A", "Bench Press (Barbell)", "2", 185, 7)],
  corrected: (reps) => [row("2026-09-03 07:00:00", "Synthetic B", "Squat (Barbell)", "1", 225, 8), row("2026-09-03 07:00:00", "Synthetic B", "Squat (Barbell)", "2", 225, reps)],
  editedHere: (reps) => [row("2026-09-05 07:00:00", "Synthetic C", "Deadlift (Barbell)", "1", 275, reps)],
  renamed: (name) => [row("2026-09-07 07:00:00", name, "Lat Pulldown (Cable)", "1", 140, 10)],
  missing: () => [row("2026-09-09 07:00:00", "Synthetic E", "Overhead Press (Barbell)", "1", 115, 8)],
  referenced: (sets) => [row("2026-09-11 07:00:00", "Synthetic F", "Barbell Row", "1", 155, 10), row("2026-09-11 07:00:00", "Synthetic F", "Barbell Row", "2", 155, 9)].slice(0, sets),
  added: () => [row("2026-09-13 07:00:00", "Synthetic G", "Bench Press (Barbell)", "1", 190, 8)],
  sameDayAsApp: () => [row("2026-09-15 18:00:00", "Synthetic H", "Leg Press", "1", 300, 12)]
};
const csv = (...groups) => [HEADER, ...groups.flat()].join("\n") + "\n";
const ORIGINAL = csv(W.identical(), W.corrected(7), W.editedHere(5), W.renamed("Synthetic D"), W.missing(), W.referenced(2));
const FRESH = csv(W.identical(), W.corrected(8), W.editedHere(6), W.renamed("Synthetic D renamed"), W.referenced(1), W.added(), W.sameDayAsApp());

function storedModel() {
  // A booted app: emptyData() through the load normaliser, as the phone holds it.
  app.run("data = normalizeLoadedData(emptyData()); pendingImport = null; importInProgress = false; appDataPersistenceConflict = null;");
  app.context.rehearsalCsv = ORIGINAL;
  app.run("importStrongCsv(rehearsalCsv, 'lb', { fileName: 'original.csv', render: false })");
  assert.equal(app.run("Boolean(pendingImport)"), true);
  return app.run("applyPendingImport()").then((applied) => {
    assert.equal(applied, true);
    const model = plain(app.run("normalizeLoadedData(data)"));
    const byStart = (start) => model.sessions.find((session) => session.externalId.startsWith("strong:" + start));
    // Edited in this app after import: one set retyped in History edit.
    const edited = byStart("2026-09-05 07:00:00");
    const editedExercise = model.exercises.find((exercise) => exercise.sessionId === edited.id);
    model.sets = model.sets.map((set) => set.exerciseId === editedExercise.id ? { ...set, reps: 4, edited: true } : set);
    // A coach record that references a Strong workout's second set.
    const referenced = byStart("2026-09-11 07:00:00");
    const rowExercise = model.exercises.find((exercise) => exercise.sessionId === referenced.id);
    const secondSet = model.sets.filter((set) => set.exerciseId === rowExercise.id).sort((a, b) => a.sequenceIndex - b.sequenceIndex)[1];
    model.coachState = { contractVersion: "comprehensive-fitness-coach-state/1.0.0", experiments: [{ id: "x1", startedAt: referenced.id + ":" + rowExercise.id, frozenReference: { setId: secondSet.id } }] };
    // A workout logged in this app on the day of an incoming Strong workout.
    model.sessions.push({ id: "app-session-1", date: "2026-09-15", title: "Logged here", submitted: true, workoutState: "completed",
      createdAt: "2026-09-15T23:00:00.000Z", submittedAt: "2026-09-16T00:00:00.000Z", completedAt: "2026-09-15", updatedAt: "2026-09-16T00:00:00.000Z" });
    model.exercises.push({ id: "app-exercise-1", sessionId: "app-session-1", name: "Leg Press", order: 0, resistanceType: "external" });
    model.sets.push({ id: "app-set-1", exerciseId: "app-exercise-1", setNumber: 1, sequenceIndex: 0, reps: 12, weight: 300, weightUnit: "lb", completed: true });
    return { model, byStart, secondSetId: secondSet.id, referencedExerciseId: rowExercise.id };
  });
}

function incoming(text) {
  app.run("data = emptyData();");
  app.context.rehearsalCsv = text;
  const prepared = plain(app.run("prepareStrongCsvImport(rehearsalCsv, 'lb', 'fresh.csv')"));
  return { sessions: prepared.candidate.sessions, exercises: prepared.candidate.exercises, sets: prepared.candidate.sets };
}

const validate = (model) => app.validateBackup({ ...model, appDataVersion: 3, backupSchemaVersion: "comprehensive-fitness-backup/3.0.0" });
const startsOf = (items) => items.map((item) => item.start).sort();

test("the plan sorts every matrix case into its outcome", async () => {
  const { model } = await storedModel();
  const result = reconciliation.plan(model, incoming(FRESH));
  assert.deepEqual(startsOf(result.identical), ["2026-09-01 07:00:00"]);
  assert.deepEqual(startsOf(result.update), ["2026-09-03 07:00:00"], "A corrected, unedited workout is updated");
  assert.deepEqual(startsOf(result.skippedEdited), ["2026-09-05 07:00:00"], "A workout edited here keeps the app's version");
  assert.ok(result.skippedEdited[0].reasons.includes("set_edited"));
  assert.deepEqual(result.ask.map((item) => [item.start, item.reason]).sort(), [
    ["2026-09-07 07:00:00", "same_start_different_name"],
    ["2026-09-11 07:00:00", "correction_removes_a_coach_referenced_set"],
    ["2026-09-15 18:00:00", "same_day_workout_logged_in_app"]
  ]);
  assert.deepEqual(startsOf(result.missingFromFile), ["2026-09-09 07:00:00"]);
  assert.deepEqual(startsOf(result.add), ["2026-09-13 07:00:00"]);
});

test("apply updates in place with stored ids, keeps the superseded version, never deletes, and keeps coach ids resolving", async () => {
  const { model, byStart, secondSetId } = await storedModel();
  const fresh = incoming(FRESH);
  const untouched = JSON.stringify(model);
  const result = reconciliation.plan(model, fresh);
  const { model: after, audit } = reconciliation.apply(model, fresh, result, { at: AT, validate,
    rawImport: { id: "strong-reconcile-synthetic", originalText: FRESH, weightUnit: "lb", importVersion: "synthetic" } });
  // Corrected: same session, exercise and set ids; the second set now reads 8.
  const corrected = byStart("2026-09-03 07:00:00");
  const correctedAfter = after.sessions.find((session) => session.id === corrected.id);
  assert.ok(correctedAfter, "The corrected workout keeps its id");
  const exercise = after.exercises.find((item) => item.sessionId === corrected.id);
  const setsAfter = after.sets.filter((set) => set.exerciseId === exercise.id).sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const setsBefore = model.sets.filter((set) => set.exerciseId === exercise.id).sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  assert.deepEqual(setsAfter.map((set) => set.id), setsBefore.map((set) => set.id));
  assert.deepEqual(setsAfter.map((set) => set.reps), [8, 8]);
  const superseded = audit.updated.find((item) => item.storedId === corrected.id).superseded;
  assert.deepEqual(superseded.workout[0].sets.map((set) => set.reps), [8, 7], "The superseded version is kept in the audit");
  assert.ok(after.rawImports.at(-1).reconciliation.updated.length === 1);
  // Edited here: untouched.
  const edited = byStart("2026-09-05 07:00:00");
  const editedExercise = model.exercises.find((item) => item.sessionId === edited.id);
  assert.deepEqual(after.sets.filter((set) => set.exerciseId === editedExercise.id).map((set) => set.reps), [4]);
  // Missing from the file: still there. Renamed: not duplicated.
  assert.ok(after.sessions.some((session) => session.id === byStart("2026-09-09 07:00:00").id));
  assert.equal(after.sessions.filter((session) => session.externalId?.startsWith("strong:2026-09-07 07:00:00")).length, 1);
  // Every stored workout survives; new ones are added; the asked same-day one is not.
  model.sessions.forEach((session) => assert.ok(after.sessions.some((item) => item.id === session.id), session.id));
  assert.ok(after.sessions.some((session) => session.externalId?.startsWith("strong:2026-09-13 07:00:00")));
  assert.ok(!after.sessions.some((session) => session.externalId?.startsWith("strong:2026-09-15 18:00:00")));
  // The coach-referenced set survives.
  assert.ok(after.sets.some((set) => set.id === secondSetId));
  const referencedBefore = reconciliation.coachReferencedIds(model);
  const known = new Set([...after.sessions, ...after.exercises, ...after.sets].map((item) => item.id));
  assert.ok([...referencedBefore].every((id) => known.has(id)), "Every id a coach record references still resolves");
  assert.equal(JSON.stringify(model), untouched, "The input model is not mutated");
});

test("reconciling the same file again changes nothing further", async () => {
  const { model } = await storedModel();
  const fresh = incoming(FRESH);
  const rawImport = { id: "strong-reconcile-synthetic", originalText: FRESH, weightUnit: "lb", importVersion: "synthetic" };
  const first = reconciliation.apply(model, fresh, reconciliation.plan(model, fresh), { at: AT, validate, rawImport });
  const again = reconciliation.plan(first.model, incoming(FRESH));
  assert.deepEqual(again.counts, { identical: 3, update: 0, skippedEdited: 1, ask: 3, add: 0, missingFromFile: 1 });
});

test("a workout corrected twice in Strong is updated both times, not mistaken for an app edit", async () => {
  const { model, byStart } = await storedModel();
  const rawImport = { id: "strong-reconcile-synthetic", originalText: FRESH, weightUnit: "lb", importVersion: "synthetic" };
  const fresh = incoming(FRESH);
  const first = reconciliation.apply(model, fresh, reconciliation.plan(model, fresh), { at: AT, validate, rawImport });
  const third = csv(W.identical(), W.corrected(9), W.editedHere(6), W.renamed("Synthetic D renamed"), W.referenced(1), W.added(), W.sameDayAsApp());
  const next = incoming(third);
  const result = reconciliation.plan(first.model, next);
  assert.deepEqual(result.update.map((item) => item.storedId), [byStart("2026-09-03 07:00:00").id]);
  const second = reconciliation.apply(first.model, next, result, { at: "2026-11-22T12:00:00.000Z", validate, rawImport: { ...rawImport, id: "strong-reconcile-synthetic-2", originalText: third } });
  const exercise = second.model.exercises.find((item) => item.sessionId === byStart("2026-09-03 07:00:00").id);
  assert.deepEqual(second.model.sets.filter((set) => set.exerciseId === exercise.id).sort((a, b) => a.sequenceIndex - b.sequenceIndex).map((set) => set.reps), [8, 9]);
});

test("an asked item is kept by default and added only on an explicit decision", async () => {
  const { model } = await storedModel();
  const fresh = incoming(FRESH);
  const result = reconciliation.plan(model, fresh);
  const rawImport = { id: "strong-reconcile-synthetic", originalText: FRESH, weightUnit: "lb", importVersion: "synthetic" };
  const added = reconciliation.apply(model, fresh, result, { at: AT, validate, rawImport, decisions: { "2026-09-15 18:00:00": "add_as_new" } });
  assert.ok(added.model.sessions.some((session) => session.externalId?.startsWith("strong:2026-09-15 18:00:00")));
  assert.throws(() => reconciliation.apply(model, fresh, result, { at: AT, rawImport, decisions: { "2026-09-07 07:00:00": "overwrite" } }), /Unknown decision/);
});

test("apply is all-or-nothing: a validator failure returns nothing and the input is unchanged", async () => {
  const { model } = await storedModel();
  const snapshot = JSON.stringify(model);
  const fresh = incoming(FRESH);
  const result = reconciliation.plan(model, fresh);
  assert.throws(() => reconciliation.apply(model, fresh, result, { at: AT, rawImport: { id: "r" }, validate: () => { throw new Error("rejected"); } }), /rejected/);
  assert.equal(JSON.stringify(model), snapshot);
});

test("a workout whose import time cannot be found is treated as edited", async () => {
  const { model, byStart } = await storedModel();
  const stripped = { ...model, rawImports: model.rawImports.map((item) => ({ ...item, importedAt: undefined })) };
  const result = reconciliation.plan(stripped, incoming(FRESH));
  const corrected = result.skippedEdited.find((item) => item.storedId === byStart("2026-09-03 07:00:00").id);
  assert.ok(corrected && corrected.reasons.includes("import_time_unknown"));
  assert.equal(result.update.length, 0);
});

test("the real-data rehearsal runner passes on a synthetic backup and export and reports counts only", async () => {
  const { rehearseReconciliation } = require("./strong-reconciliation-rehearsal");
  const { model } = await storedModel();
  delete model.coachState;
  app.context.rehearsalSerialized = JSON.stringify(model);
  const backupText = JSON.stringify(app.run("window.FitnessBackupContract.createBackupExport(JSON.parse(rehearsalSerialized))"));
  const report = await rehearseReconciliation({ backupText, csvText: FRESH, runtime: app });
  assert.deepEqual(report.checks.filter((item) => !item.pass), []);
  assert.deepEqual(report.plan, { identical: 1, update: 2, skippedEdited: 1, ask: 2, add: 1, missingFromFile: 1 },
    "Without the coach record, the trimmed workout is an ordinary correction");
  const text = JSON.stringify(report);
  assert.ok(!/Bench Press|Squat|Deadlift|Synthetic [A-H]/.test(text), "No exercise or workout names in the report");
});

// Characterization of a defect found in M0 (NEEDS REVIEW, not fixed here):
// domain migration v4 reseeds Strong-made templates with three fields that
// the backup importer's template allow-list rejects, so data that went
// through that reseed exports a backup this build refuses to restore. When
// this is fixed, this test fails and must be replaced by a passing round trip.
test("characterization: a template reseeded by domain migration v4 does not restore in this build", async () => {
  app.run("data = emptyData(); pendingImport = null; importInProgress = false; appDataPersistenceConflict = null;");
  app.context.rehearsalCsv = ORIGINAL;
  app.run("importStrongCsv(rehearsalCsv, 'lb', { fileName: 'original.csv', render: false })");
  assert.equal(await app.run("applyPendingImport()"), true);
  const reseeded = plain(app.run("normalizeLoadedData({ ...data, domainMigrationVersion: 3 })"));
  assert.ok(reseeded.templates.some((template) => template.sourceSessionId && template.historySeedStatus), "The reseed wrote the fields");
  app.context.rehearsalSerialized = JSON.stringify(reseeded);
  const text = JSON.stringify(app.run("window.FitnessBackupContract.createBackupExport(JSON.parse(rehearsalSerialized))"));
  const restored = await app.restore(text);
  assert.equal(restored.ok, false);
  assert.match(restored.message, /unknown field: (sourceSessionId|historySeedStatus|historySeededAt)/);
});

test("the reconciliation module is not loaded by the page or cached by the service worker", () => {
  const fs = require("node:fs");
  assert.ok(!fs.readFileSync(path.join(root, "index.html"), "utf8").includes("strong-reconciliation.js"));
  assert.ok(!fs.readFileSync(path.join(root, "sw.js"), "utf8").includes("strong-reconciliation.js"));
});

(async () => {
  let failures = 0;
  for (const { name, fn } of tests) {
    try { await fn(); console.log("PASS " + name); }
    catch (error) { failures += 1; console.error("FAIL " + name); console.error(error.stack); }
  }
  console.log(`strong-reconciliation: ${tests.length - failures}/${tests.length} passed`);
  if (failures) process.exitCode = 1;
})();
