"use strict";

// Strong CSV parsing, reconciliation (plan §3) and template inference for the
// Strong + Coach app. Fixtures are synthetic (tests/fixtures/app/).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const FIXTURES = path.join(ROOT, "tests", "fixtures", "app");
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));
const AT = "2026-11-20T12:00:00.000Z";

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const START = {
  s5: "2026-09-06 06:47:10",   // missing from the re-export
  s10: "2026-09-19 06:22:15",  // corrected in the re-export
  s14: "2026-09-30 06:50:07",  // edited in the app, also changed in the file
  s18: "2026-10-17 17:18:59",  // renamed in the re-export
  s22: "2026-10-27 06:46:51"   // a light-week Upper B
};

function emptyState() {
  return {
    schema: "strong-coach-state", version: 1,
    settings: { units: "lb", defaultRest: 120, theme: "system", coach: false, plates: { lb: { bar: 45, have: {} }, kg: { bar: 20, have: {} } }, restAlerts: false, reminderDays: 0 },
    exercises: [], templates: [], workouts: [], rests: {},
    coach: { notices: [], deloadNext: {}, deloadWeekUntil: null },
    importAudit: []
  };
}

(async () => {
  const csv = await import(pathToFileURL(path.join(ROOT, "app", "lib", "strong-csv.js")).href);
  let validateState = null;
  try {
    const model = await import(pathToFileURL(path.join(ROOT, "app", "lib", "model.js")).href);
    if (typeof model.validateState === "function") validateState = model.validateState;
  } catch { /* Core's model.js is optional for this test */ }
  const validate = (state) => {
    if (!validateState) return;
    const verdict = validateState(state);
    assert.ok(verdict.ok, "Core validateState: " + (verdict.errors || []).slice(0, 5).join("; "));
  };
  const byStart = (state, start) => state.workouts.find((workout) => workout.externalId.startsWith(`strong:${start}|`));
  const imported = () => {
    const parsed = csv.parseStrongCsv(read("strong-synthetic.csv"), { unit: "lb" });
    const state = csv.applyImport(emptyState(), csv.planImport(emptyState(), parsed, { now: AT }), {}, { now: AT });
    return state;
  };

  test("parses 30 workouts in 4 rotating names, oldest first, in the spec shape", () => {
    const parsed = csv.parseStrongCsv(read("strong-synthetic.csv"), { unit: "lb" });
    assert.equal(parsed.unit, "lb");
    assert.equal(parsed.workouts.length, 30);
    assert.deepEqual([...new Set(parsed.workouts.map((w) => w.name))].sort(), ["Lower A", "Lower B", "Upper A", "Upper B"]);
    const dates = parsed.workouts.map((w) => w.date);
    assert.deepEqual(dates, [...dates].sort());
    assert.equal(dates[0], "2026-08-24");
    assert.equal(dates.at(-1), "2026-11-15");
    const first = parsed.workouts[0];
    assert.equal(first.externalId, "strong:2026-08-24 06:12:05|Upper A");
    assert.equal(first.source, "strong");
    assert.equal(first.unit, "lb");
    assert.equal(first.templateId, null);
    assert.equal(first.editedAt, null);
    assert.equal(first.deload, false);
    assert.equal(first.durationSec, 52 * 60);
    assert.equal(Date.parse(first.finishedAt) - Date.parse(first.startedAt), 52 * 60 * 1000);
    assert.equal(first.startedAt, new Date(2026, 7, 24, 6, 12, 5).toISOString(), "start is the written local wall time");
    assert.match(first.id, /^w_/);
    assert.equal(parsed.workouts[1].durationSec, 3780, "\"1h 3m\" is 3780 s");
    first.exercises.forEach((entry) => {
      assert.match(entry.id, /^we_/);
      assert.match(entry.exerciseId, /^ex_/);
      assert.deepEqual(Object.keys(entry).sort(), ["deload", "exerciseId", "id", "name", "note", "sets", "superset", "tag"]);
      entry.sets.forEach((set) => {
        assert.match(set.id, /^s_/);
        assert.deepEqual(Object.keys(set).sort(), ["id", "issued", "load", "provenance", "reps", "rpe", "slot", "type"]);
        assert.equal(set.provenance, "imported");
        assert.equal(set.slot, null);
        assert.equal(set.issued, null);
      });
    });
    const ids = parsed.workouts.flatMap((w) => [w.id, ...w.exercises.flatMap((e) => [e.id, ...e.sets.map((s) => s.id)])]);
    assert.equal(new Set(ids).size, ids.length, "ids are unique");
  });

  test("set order codes, RPE, a drop set, a failure set and warm-ups", () => {
    const parsed = csv.parseStrongCsv(read("strong-synthetic.csv"), { unit: "lb" });
    const first = parsed.workouts[0];
    const bench = first.exercises.find((e) => e.name === "Bench Press (Barbell)");
    assert.deepEqual(bench.sets.map((s) => [s.type, s.load, s.reps, s.rpe]), [["W", 45, 10, null], ["W", 135, 5, null], ["N", 185, 8, null], ["N", 185, 7, null], ["N", 185, 7, 8]]);
    const raise = first.exercises.find((e) => e.name === "Lateral Raise (Dumbbell)");
    assert.deepEqual(raise.sets.at(-1), { ...raise.sets.at(-1), type: "D", load: 10, reps: 12 });
    const lowerA = parsed.workouts[1];
    assert.equal(lowerA.exercises.find((e) => e.name === "Leg Extension (Machine)").sets.at(-1).type, "F");
    const ohp = parsed.workouts[0].exercises.find((e) => e.name === "Overhead Press (Barbell)");
    assert.equal(ohp.sets.at(-1).rpe, 8.5);
  });

  test("exercises: one per distinct Strong name, full name kept, equipment from the suffix", () => {
    const parsed = csv.parseStrongCsv(read("strong-synthetic.csv"), { unit: "lb" });
    assert.equal(parsed.exercises.length, 18, "Plank (time only) and Running (distance only) create no exercise");
    const equipment = Object.fromEntries(parsed.exercises.map((e) => [e.name, e.equipment]));
    assert.equal(equipment["Row, Chest Supported (Dumbbell)"], "dumbbell", "quoted name with a comma");
    assert.equal(equipment["Bench Press (Barbell)"], "barbell");
    assert.equal(equipment["Lat Pulldown (Cable)"], "cable");
    assert.equal(equipment["Leg Press (Machine)"], "machine");
    assert.equal(equipment["Chin Up"], "bodyweight", "a suffix-less bodyweight name is bodyweight");
    assert.equal(csv.equipmentFromName("Pull Up (Assisted)"), "assisted");
    assert.equal(csv.equipmentFromName("Push Up (Bodyweight)"), "bodyweight");
    assert.equal(csv.equipmentFromName("Chin Up (Weighted)"), "bodyweight");
    assert.equal(csv.equipmentFromName("Chin Up"), "bodyweight", "Strong's suffix-less bodyweight names");
    assert.equal(csv.equipmentFromName("Pull Up"), "bodyweight");
    assert.equal(csv.equipmentFromName("Dips"), "bodyweight");
    assert.equal(csv.equipmentFromName("Seated Row"), "other");
    assert.equal(csv.equipmentFromName("Swing (Kettlebell)"), "other");
    parsed.exercises.forEach((e) => {
      assert.deepEqual(Object.keys(e).sort(), ["archived", "band", "custom", "equipment", "id", "movement", "name", "source", "step"]);
      assert.equal(e.source, "strong");
      assert.equal(e.movement, null);
      assert.equal(e.archived, false);
    });
    const chin = parsed.workouts[2].exercises.find((e) => e.name === "Chin Up");
    assert.equal(chin.sets[0].load, 0, "bodyweight sets keep a load of 0");
  });

  test("distance or time-only sets are skipped with a counted warning; Rest Timer rows are ignored", () => {
    const parsed = csv.parseStrongCsv(read("strong-synthetic.csv"), { unit: "lb" });
    const warning = parsed.warnings.find((w) => w.code === "distance_or_time_only");
    assert.equal(warning.count, 9, "5 plank holds and 4 runs");
    assert.ok(!parsed.workouts.some((w) => w.exercises.some((e) => e.name === "Plank" || e.name === "Running")));
    const s5 = parsed.workouts.find((w) => w.externalId.includes(START.s5));
    const squat = s5.exercises.find((e) => e.name === "Squat (Barbell)");
    assert.equal(squat.sets.length, 6, "the Rest Timer row is not a set");
  });

  test("workout and exercise notes, including commas inside quotes", () => {
    const parsed = csv.parseStrongCsv(read("strong-synthetic.csv"), { unit: "lb" });
    assert.equal(parsed.workouts[9].note, "Slept badly, felt flat");
    assert.equal(parsed.workouts[12].exercises[0].note, "Paused first rep, belt on");
  });

  test("kg file: semicolons, BOM, decimal commas, header unit wins over the option", () => {
    const parsed = csv.parseStrongCsv(read("strong-synthetic-kg.csv"), { unit: "lb" });
    assert.equal(parsed.unit, "kg");
    assert.ok(parsed.warnings.some((w) => w.code === "unit_from_header"));
    assert.equal(parsed.workouts.length, 3);
    parsed.workouts.forEach((w) => assert.equal(w.unit, "kg"));
    const squat = parsed.workouts[0].exercises.find((e) => e.name === "Squat (Barbell)");
    assert.deepEqual(squat.sets.map((s) => [s.type, s.load, s.reps, s.rpe]), [["W", 20, 10, null], ["N", 102.5, 5, 8], ["N", 102.5, 5, 8.5]]);
    assert.equal(parsed.workouts[0].durationSec, 3720);
    assert.equal(parsed.workouts[0].note, "Hotel gym");
    assert.equal(parsed.workouts[2].name, "Arms; Extra");
    assert.equal(parsed.workouts[2].exercises[0].note, "Slow; controlled");
    assert.equal(parsed.exercises.find((e) => e.name === "Pull Up (Assisted)").equipment, "assisted");
    assert.equal(parsed.warnings.find((w) => w.code === "distance_or_time_only").count, 1);
    assert.equal(parsed.workouts[1].startedAt, new Date(2026, 8, 3, 18, 30, 0).toISOString());
  });

  test("no unit, garbage and empty files are refused with a readable reason", () => {
    assert.throws(() => csv.parseStrongCsv(read("strong-synthetic.csv"), {}), /lb or kg/);
    assert.throws(() => csv.parseStrongCsv("hello,world\n1,2\n", { unit: "lb" }), /Strong export/);
    assert.throws(() => csv.parseStrongCsv("", { unit: "lb" }), /no workout rows/);
    assert.throws(() => csv.parseStrongCsv("Date,Workout Name,Exercise Name,Set Order,Weight,Reps\n2026-01-01 07:00:00,X,Plank,1,0,0\n", { unit: "lb" }), /No load-and-reps/);
    assert.equal(csv.parseDuration("1h 5m"), 3900);
    assert.equal(csv.parseDuration("45m"), 2700);
    assert.equal(csv.parseDuration("1:02:03"), 3723);
    assert.equal(csv.parseDuration("3600"), 3600);
    assert.equal(csv.parseDuration(""), null);
    assert.deepEqual(csv.parseStrongStart("8/24/2026 6:12 PM"), { date: "2026-08-24", startedAt: new Date(2026, 7, 24, 18, 12).toISOString() });
    assert.equal(csv.parseStrongStart("2026-02-30 07:00:00"), null);
  });

  test("first import into an empty state adds everything atomically and records the audit", () => {
    const parsed = csv.parseStrongCsv(read("strong-synthetic.csv"), { unit: "lb" });
    const before = emptyState();
    const snapshot = JSON.stringify(before);
    const preview = csv.planImport(before, parsed, { now: AT });
    assert.deepEqual(preview.counts, { identical: 0, update: 0, skippedEdited: 0, ask: 0, add: 30, missingFromFile: 0, newExercises: 18 });
    const state = csv.applyImport(before, preview, {}, { now: AT });
    assert.equal(JSON.stringify(before), snapshot, "the input state is not mutated");
    assert.equal(state.workouts.length, 30);
    assert.equal(state.exercises.length, 18);
    assert.equal(state.importAudit.length, 1);
    assert.deepEqual(plain(state.importAudit[0]), { ...plain(state.importAudit[0]), at: AT, added: 30, updated: 0, skipped: 0, asked: 0, kept: 0, superseded: [] });
    const catalog = new Set(state.exercises.map((e) => e.id));
    assert.ok(state.workouts.every((w) => w.exercises.every((e) => catalog.has(e.exerciseId))));
    validate(state);
  });

  test("re-importing the same file changes nothing", () => {
    const state = imported();
    const again = csv.planImport(state, csv.parseStrongCsv(read("strong-synthetic.csv"), { unit: "lb" }), { now: AT });
    assert.deepEqual(again.counts, { identical: 30, update: 0, skippedEdited: 0, ask: 0, add: 0, missingFromFile: 0, newExercises: 0 });
    const next = csv.applyImport(state, again, {}, { now: AT });
    assert.deepEqual(next.workouts, state.workouts);
    assert.deepEqual(next.exercises, state.exercises);
    assert.equal(next.importAudit.at(-1).skipped, 30);
  });

  test("re-export matrix: corrected, edited here, renamed, missing and new", () => {
    const state = imported();
    const edited = byStart(state, START.s14);
    edited.editedAt = "2026-10-01T09:00:00.000Z";
    edited.exercises[3].sets[0].reps = 12;
    const preview = csv.planImport(state, csv.parseStrongCsv(read("strong-synthetic-reexport.csv"), { unit: "lb" }), { now: AT });
    assert.deepEqual(preview.counts, { identical: 26, update: 1, skippedEdited: 1, ask: 1, add: 2, missingFromFile: 1, newExercises: 0 });
    assert.deepEqual(preview.update.map((i) => i.start), [START.s10]);
    assert.deepEqual(preview.skippedEdited.map((i) => [i.start, i.reasons]), [[START.s14, ["edited_in_app"]]]);
    assert.deepEqual(preview.ask.map((i) => [i.start, i.reason, i.incomingName]), [[START.s18, "same_start_different_name", "Upper B - Pull"]]);
    assert.deepEqual(preview.missingFromFile.map((i) => i.start), [START.s5]);
    assert.deepEqual(preview.add.map((i) => i.date), ["2026-11-18", "2026-11-20"]);

    const corrected = byStart(state, START.s10);
    const next = csv.applyImport(state, preview, {}, { now: AT });
    assert.equal(next.workouts.length, 32, "two added; the missing and the renamed are kept, nothing deleted");
    const updated = byStart(next, START.s10);
    assert.equal(updated.id, corrected.id, "updated in place: workout id kept");
    const pulldown = updated.exercises.find((e) => e.name === "Lat Pulldown (Cable)");
    const oldPulldown = corrected.exercises.find((e) => e.name === "Lat Pulldown (Cable)");
    assert.deepEqual(pulldown.sets.map((s) => s.id), oldPulldown.sets.map((s) => s.id), "set ids kept");
    assert.deepEqual(pulldown.sets.map((s) => s.reps), [10, 9, 10]);
    assert.equal(pulldown.id, oldPulldown.id);
    assert.deepEqual(next.importAudit.at(-1).superseded, [corrected], "the superseded copy is kept whole");
    assert.equal(byStart(next, START.s14).exercises[3].sets[0].reps, 12, "the app's edit wins");
    assert.ok(byStart(next, START.s5), "missing from the file: kept");
    assert.equal(byStart(next, START.s18).name, "Upper B", "renamed: kept by default");
    assert.deepEqual(plain(next.importAudit.at(-1)), { ...plain(next.importAudit.at(-1)), added: 2, updated: 1, skipped: 27, asked: 1, kept: 1 });
    validate(next);

    const asNew = csv.applyImport(state, preview, { [START.s18]: "add_as_new" }, { now: AT });
    assert.equal(asNew.workouts.length, 33);
    assert.equal(asNew.workouts.filter((w) => w.externalId.startsWith(`strong:${START.s18}|`)).length, 2);
    assert.throws(() => csv.applyImport(state, preview, { [START.s18]: "replace" }), /Unknown decision/);
  });

  test("a preview made before the data changed is refused", () => {
    const state = imported();
    const preview = csv.planImport(state, csv.parseStrongCsv(read("strong-synthetic-reexport.csv"), { unit: "lb" }), { now: AT });
    const changed = plain(state);
    byStart(changed, START.s10).editedAt = "2026-11-19T10:00:00.000Z";
    assert.throws(() => csv.applyImport(changed, preview, {}, { now: AT }), /changed since this preview/);
  });

  test("a correction that drops a coach-referenced set is asked, never applied silently", () => {
    const state = imported();
    const target = byStart(state, START.s10).exercises.find((e) => e.name === "Lat Pulldown (Cable)");
    const lines = read("strong-synthetic.csv").split("\n");
    const dropped = lines.filter((line) => !(line.startsWith(START.s10) && line.includes("Lat Pulldown (Cable),3,")));
    assert.equal(dropped.length, lines.length - 1);
    const parsed = csv.parseStrongCsv(dropped.join("\n"), { unit: "lb" });
    const plainPlan = csv.planImport(state, parsed, { now: AT });
    assert.deepEqual(plainPlan.update.map((i) => [i.start, i.removedSetIds]), [[START.s10, [target.sets[2].id]]]);
    const referenced = plain(state);
    referenced.coach.notices.push({ id: "n1", kind: "stalled", key: `${target.exerciseId}:${target.sets[2].id}`, state: "open", createdAt: AT, decidedAt: null });
    const guarded = csv.planImport(referenced, parsed, { now: AT });
    assert.deepEqual(guarded.ask.map((i) => [i.start, i.reason]), [[START.s10, "correction_removes_a_coach_referenced_set"]]);
    const kept = csv.applyImport(referenced, guarded, {}, { now: AT });
    assert.equal(byStart(kept, START.s10).exercises.find((e) => e.name === "Lat Pulldown (Cable)").sets.length, 3);
  });

  test("a same-day workout logged in the app is asked about, not duplicated", () => {
    const state = imported();
    const exerciseId = state.exercises.find((e) => e.name === "Incline Bench Press (Dumbbell)").id;
    state.workouts.push({ id: "w_app1", name: "Upper B", templateId: null, date: "2026-11-18", startedAt: "2026-11-18T12:00:00.000Z", finishedAt: "2026-11-18T13:00:00.000Z",
      durationSec: 3600, unit: "lb", source: "app", externalId: null, editedAt: null, deload: false, note: "",
      exercises: [{ id: "we_app1", exerciseId, name: "Incline Bench Press (Dumbbell)", deload: false, note: "", superset: null, tag: "",
        sets: [{ id: "s_app1", type: "N", load: 75, reps: 9, rpe: null, slot: 0, issued: null, provenance: "typed" }] }] });
    const preview = csv.planImport(state, csv.parseStrongCsv(read("strong-synthetic-reexport.csv"), { unit: "lb" }), { now: AT });
    const sameDay = preview.ask.find((i) => i.reason === "same_day_workout_logged_in_app");
    assert.ok(sameDay);
    assert.deepEqual(sameDay.storedIds, ["w_app1"]);
    assert.equal(preview.counts.add, 1);
  });

  test("stored exercises are reused by name (any case); new names join the catalog", () => {
    const state = emptyState();
    state.exercises.push({ id: "ex_mine", name: "bench press (barbell)", equipment: "barbell", movement: "compound", step: 5, band: [6, 8], custom: true, source: "app", archived: false });
    const preview = csv.planImport(state, csv.parseStrongCsv(read("strong-synthetic.csv"), { unit: "lb" }), { now: AT });
    assert.equal(preview.counts.newExercises, 17);
    const next = csv.applyImport(state, preview, {}, { now: AT });
    assert.equal(next.exercises.length, 18);
    assert.deepEqual(next.exercises[0], state.exercises[0], "the stored exercise is untouched");
    assert.ok(next.workouts.filter((w) => w.name === "Upper A").every((w) => w.exercises[0].exerciseId === "ex_mine"));
  });

  test("inferTemplates: one per name from the newest workout in the window", () => {
    const state = imported();
    const templates = csv.inferTemplates(state, { days: 120, today: "2026-11-20", now: AT });
    assert.deepEqual(templates.map((t) => t.name), ["Lower A", "Upper A", "Lower B", "Upper B"]);
    const upperA = templates.find((t) => t.name === "Upper A");
    const name = (id) => state.exercises.find((e) => e.id === id).name;
    assert.deepEqual(upperA.exercises.map((x) => [name(x.exerciseId), x.warmups, x.sets]), [
      ["Bench Press (Barbell)", 2, 3], ["Row, Chest Supported (Dumbbell)", 0, 3], ["Overhead Press (Barbell)", 1, 3],
      ["Lateral Raise (Dumbbell)", 0, 3], ["Bicep Curl (Cable)", 0, 2]]);
    assert.deepEqual(Object.keys(upperA).sort(), ["createdAt", "exercises", "id", "name", "updatedAt"]);
    assert.deepEqual(Object.keys(upperA.exercises[0]).sort(), ["band", "exerciseId", "note", "sets", "step", "superset", "tag", "warmups"]);
    const lowerB = templates.find((t) => t.name === "Lower B");
    assert.equal(lowerB.exercises[0].sets, 2, "deadlift top set plus back-off");
    validate({ ...state, templates });

    state.templates.push({ ...upperA, id: "t_existing" });
    assert.ok(!csv.inferTemplates(state, { days: 120, today: "2026-11-20" }).some((t) => t.name === "Upper A"), "existing template names are skipped");
    assert.deepEqual(csv.inferTemplates(state, { days: 10, today: "2026-12-30" }), [], "nothing done in the window");
  });

  test("inferTemplates prefers the newest non-deload workout of a name", () => {
    const state = imported();
    const deload = byStart(state, START.s22);
    deload.deload = true;
    const templates = csv.inferTemplates(state, { days: 120, today: "2026-10-28" });
    const upperB = templates.find((t) => t.name === "Upper B");
    assert.equal(upperB.exercises[0].sets, 3, "the light week's 2 sets are not the template");
  });

  let passed = 0;
  for (const { name, fn } of tests) {
    try { await fn(); passed += 1; console.log(`ok - ${name}`); }
    catch (error) { console.error(`not ok - ${name}\n  ${error.stack || error.message}`); }
  }
  console.log(`\nStrong CSV: ${passed}/${tests.length} passed${validateState ? " (Core validateState applied)" : ""}`);
  if (passed !== tests.length) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
