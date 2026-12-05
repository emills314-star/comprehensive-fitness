"use strict";

// Real-data half of M0 step 5: reconcile a fresh Strong export against a copy
// of a backup, through a chosen build's own parser and validator. Nothing is
// written back to the backup. Output is import mechanics only (counts, reason
// histograms, ids, digests): handoff rule 5a forbids performance statistics on
// workouts after 2026-07-07, so no loads, reps or names are reported.
//
//   node scripts/strong-reconciliation-rehearsal.js --backup <file> --csv <file> --build <dir> [--unit lb|kg] [--out <report.json>]
//   node scripts/strong-reconciliation-rehearsal.js --seed-csv <older export> --csv <file> [--build <dir>]
//
// --seed-csv stands in for a phone backup: the older export is imported into
// a clean copy of the build and that build's own backup export is reconciled.
// It proves the mechanics on real files; it is not the phone's data.

const fs = require("node:fs");
const path = require("node:path");
const reconciliation = require("../strong-reconciliation");
const { loadBuildRuntime, digest } = require("./migration-rehearsal");

async function rehearseReconciliation({ backupText, csvText, runtime, unit = "lb", at = "2026-11-20T12:00:00.000Z" }) {
  const checks = [];
  const check = (name, pass, detail = {}) => checks.push({ name, pass: Boolean(pass), ...detail });
  const restored = await runtime.restore(backupText);
  if (!restored.ok) return { checks: [{ name: "restore the backup copy", pass: false, stage: restored.stage, message: restored.message }], pass: false };
  const stored = restored.restored;
  runtime.run("data = emptyData();");
  runtime.context.rehearsalCsv = csvText;
  runtime.context.rehearsalUnit = unit;
  const prepared = JSON.parse(JSON.stringify(runtime.run("prepareStrongCsvImport(rehearsalCsv, rehearsalUnit, 'fresh.csv')")));
  const incoming = { sessions: prepared.candidate.sessions, exercises: prepared.candidate.exercises, sets: prepared.candidate.sets };
  const result = reconciliation.plan(stored, incoming);
  const reasons = (items, key) => items.reduce((output, item) => {
    (Array.isArray(item[key]) ? item[key] : [item[key]]).forEach((reason) => { output[reason] = (output[reason] || 0) + 1; });
    return output;
  }, {});
  const validate = (model) => runtime.validateBackup({ ...model, backupSchemaVersion: "comprehensive-fitness-backup/3.0.0" });
  let applied = null; let applyError = "";
  try {
    applied = reconciliation.apply(stored, incoming, result, { at, validate,
      rawImport: { id: "strong-reconcile-rehearsal", originalText: csvText, weightUnit: unit, importVersion: reconciliation.RECONCILIATION_VERSION } });
  } catch (error) { applyError = String(error.message).slice(0, 200); }
  check("apply succeeds atomically on the copy", applied !== null, applied ? {} : { message: applyError });
  if (applied) {
    const after = applied.model;
    const afterIds = new Set(after.sessions.map((session) => session.id));
    check("no stored workout is deleted", stored.sessions.every((session) => afterIds.has(session.id)));
    const known = new Set([...after.sessions, ...after.exercises, ...after.sets].map((item) => item.id));
    const referenced = [...reconciliation.coachReferencedIds(stored)];
    check("every id a stored coach record references still resolves", referenced.every((id) => known.has(id)), { referencedIds: referenced.length });
    const untouched = stored.sessions.filter((session) => !result.update.some((item) => item.storedId === session.id));
    const beforeById = new Map(stored.sessions.map((session) => [session.id, session]));
    check("workouts not updated are byte-identical", untouched.every((session) => digest(session) === digest(after.sessions.find((item) => item.id === session.id))));
    check("updated workouts keep their stored ids", result.update.every(({ storedId }) => afterIds.has(storedId) && beforeById.has(storedId)));
    const again = reconciliation.plan(after, incoming);
    check("a second reconciliation of the same file updates and adds nothing", again.update.length === 0 && again.add.length === 0, { counts: again.counts });
  }
  return {
    pass: checks.every((item) => item.pass), checks,
    incoming: { sessions: incoming.sessions.length, exercises: incoming.exercises.length, sets: incoming.sets.length },
    stored: { sessions: stored.sessions.length, strongSessions: stored.sessions.filter((session) => reconciliation.strongKey(session)).length },
    plan: result.counts,
    askReasons: reasons(result.ask, "reason"),
    skippedEditedReasons: reasons(result.skippedEdited, "reasons"),
    ids: { update: result.update.map((item) => item.storedId), skippedEdited: result.skippedEdited.map((item) => item.storedId),
      ask: result.ask.map((item) => ({ reason: item.reason, storedIds: item.storedIds })), missingFromFile: result.missingFromFile.map((item) => item.storedId) }
  };
}

// Backup text produced by the build itself after importing a Strong export.
async function seedBackupFromCsv(buildRoot, csvText, unit = "lb") {
  const seeder = loadBuildRuntime(buildRoot);
  seeder.context.rehearsalSeedCsv = csvText;
  seeder.run("data = emptyData(); pendingImport = null; importInProgress = false; appDataPersistenceConflict = null;");
  seeder.run("importStrongCsv(rehearsalSeedCsv, " + JSON.stringify(unit) + ", { render: false, fileName: 'seed.csv' })");
  if (!(await seeder.run("applyPendingImport()"))) throw new Error("The seed export did not import: " + JSON.stringify(seeder.run("importStatus")));
  return JSON.stringify(seeder.run("window.FitnessBackupContract.createBackupExport(data, { activeWorkoutDraft: null })"));
}

async function main(argv) {
  const value = (flag) => { const index = argv.indexOf(flag); return index >= 0 ? argv[index + 1] : undefined; };
  if ((!value("--backup") && !value("--seed-csv")) || !value("--csv")) throw new Error("--csv <file> and one of --backup <file> or --seed-csv <file> are required.");
  const buildRoot = path.resolve(value("--build") || path.join(__dirname, ".."));
  const runtime = loadBuildRuntime(buildRoot);
  const unit = value("--unit") || "lb";
  const backupText = value("--backup") ? fs.readFileSync(value("--backup"), "utf8")
    : await seedBackupFromCsv(buildRoot, fs.readFileSync(value("--seed-csv"), "utf8"), unit);
  const report = await rehearseReconciliation({ backupText, csvText: fs.readFileSync(value("--csv"), "utf8"), runtime, unit, at: new Date().toISOString() });
  if (value("--out")) fs.writeFileSync(value("--out"), JSON.stringify({ generatedAt: new Date().toISOString(), ...report }, null, 2) + "\n");
  report.checks.forEach((item) => console.log((item.pass ? "PASS " : "FAIL ") + item.name));
  console.log("plan " + JSON.stringify(report.plan));
  if (!report.pass) process.exitCode = 1;
}

if (require.main === module) main(process.argv.slice(2)).catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { rehearseReconciliation, seedBackupFromCsv };
