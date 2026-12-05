"use strict";

// Strong + Coach state model (app/lib/model.js): empty state, validation, ids, exercises, and local-date ordering
// (plan §4.5, handoff §3.1) tested with explicit offsets and in child processes east and west of UTC.

const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const MODEL_URL = pathToFileURL(path.join(ROOT, "app", "lib", "model.js")).href;
const FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "app", "core-state.json"), "utf8")).state;
const ZONES = ["Pacific/Auckland", "Asia/Tokyo", "UTC", "America/Chicago", "Pacific/Honolulu"];
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
let M;

test("emptyState matches spec §2 and validates", () => {
  const s = M.emptyState();
  assert.equal(s.schema, "strong-coach-state");
  assert.equal(s.version, 1);
  assert.equal(s.settings.coach, false, "coach preview is off by default");
  assert.equal(s.settings.units, "lb");
  assert.equal(s.settings.reminderDays, 0);
  assert.deepEqual(s.coach, { notices: [], deloadNext: {}, deloadWeekUntil: null });
  assert.deepEqual(M.validateState(s), { ok: true, errors: [] });
  assert.ok(M.validateState(FIXTURE).ok, "synthetic fixture is valid");
});

test("validateState names what is wrong", () => {
  const bad = JSON.parse(JSON.stringify(FIXTURE));
  bad.settings.units = "stone";
  bad.workouts[0].exercises[0].sets[1].reps = 1.5;
  bad.workouts[1].id = bad.workouts[0].id;
  bad.templates[0].exercises[0].band = [10, 6];
  bad.templates[0].exercises[1].sets = 0;
  bad.exercises[0].equipment = "kettlebell";
  bad.coach.deloadWeekUntil = "next week";
  const v = M.validateState(bad);
  assert.equal(v.ok, false);
  for (const p of ["settings.units", "sets[1].reps", "workouts[1].id", "exercises[0].band", "exercises[1].sets", "exercises[0].equipment", "coach.deloadWeekUntil"]) {
    assert.ok(v.errors.some((e) => e.includes(p)), `missing error for ${p}: ${v.errors.join("; ")}`);
  }
  assert.equal(M.validateState(null).ok, false);
  assert.equal(M.validateState({ ...M.emptyState(), schema: "other" }).ok, false);
});

test("newId is unique and prefixed", () => {
  const ids = new Set();
  for (let i = 0; i < 2000; i++) ids.add(M.newId("row"));
  assert.equal(ids.size, 2000);
  assert.match(M.newId("wk"), /^wk_[a-z0-9]+$/);
});

test("addExercise rejects an empty or duplicate name (case-insensitive) and never mutates its input", () => {
  const s = M.emptyState();
  const a = M.addExercise(s, { name: "  Bench   Press ", equipment: "barbell" });
  assert.equal(a.exercise.name, "Bench Press");
  assert.equal(a.exercise.custom, true);
  assert.equal(a.exercise.movement, null);
  assert.equal(s.exercises.length, 0);
  const dup = M.addExercise(a.state, { name: "bench press", equipment: "dumbbell" });
  assert.equal(dup.exercise, null);
  assert.equal(dup.state, a.state);
  assert.match(dup.error, /already exists/);
  assert.equal(M.addExercise(s, { name: "   " }).error, "Give the exercise a name");
  assert.equal(M.addExercise(s, { name: "X", equipment: "kettlebell" }).error, "Unknown equipment");
  assert.equal(M.exerciseById(a.state, a.exercise.id), a.exercise);
  assert.equal(M.exerciseById(a.state, "nope"), null);
  assert.ok(M.validateState(a.state).ok);
});

test("localDate with explicit offsets: the calendar date where he is, never UTC midnight", () => {
  const late = "2026-11-20T23:30:00.000Z";
  assert.equal(M.localDate(late, 13 * 60), "2026-11-21"); // Auckland, east
  assert.equal(M.localDate(late, 9 * 60), "2026-11-21"); // Tokyo
  assert.equal(M.localDate(late, 0), "2026-11-20");
  assert.equal(M.localDate(late, -6 * 60), "2026-11-20"); // Chicago, west
  const early = "2026-11-21T03:00:00.000Z";
  assert.equal(M.localDate(early, -6 * 60), "2026-11-20", "9 pm in Chicago is still the 20th");
  assert.equal(M.localDate(early, -10 * 60), "2026-11-20"); // Honolulu
  assert.equal(M.localDate(early, 9 * 60), "2026-11-21");
  assert.equal(M.localDate("2026-11-20"), "2026-11-20", "a date-only value is a local date, not an instant");
  assert.equal(M.localDate("garbage"), null);
});

test("calendar arithmetic is zone-free", () => {
  assert.equal(M.daysBetween("2026-11-14", "2026-11-20"), 6);
  assert.equal(M.addDays("2026-02-27", 2), "2026-03-01");
  assert.equal(M.weekday("2026-11-20"), 4, "Friday");
  assert.equal(M.weekStart("2026-11-22"), "2026-11-16", "Sunday belongs to the week starting Monday 16th");
  assert.equal(M.weekStart("2026-11-16"), "2026-11-16");
});

test("compareWorkouts: local date, then start instant, then id", () => {
  const w = (id, date, startedAt) => ({ id, date, startedAt });
  const list = [
    w("b", "2026-11-20", "2026-11-20T18:00:00.000Z"),
    w("a", "2026-11-20", "2026-11-20T18:00:00.000Z"),
    w("c", "2026-11-20", "2026-11-20T07:00:00.000Z"),
    w("z", "2026-11-19", "2026-11-20T09:00:00.000Z"), // written date wins over a later instant
    w("d", "2026-11-20", null)
  ];
  assert.deepEqual(M.sortWorkouts(list).map((x) => x.id), ["z", "d", "c", "a", "b"]);
  assert.deepEqual(list.map((x) => x.id), ["b", "a", "c", "z", "d"], "input not reordered");
});

function childScript() {
  return `
    const M = await import(${JSON.stringify(MODEL_URL)});
    const out = {};
    const local = (mo, d, h, mi = 0) => new Date(2026, mo - 1, d, h, mi).toISOString();
    out.zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    out.lateEvening = M.localDate(local(11, 20, 23, 30));
    out.earlyMorning = M.localDate(local(11, 21, 0, 15));
    out.morning = M.localDate(local(11, 20, 7));
    out.order = M.sortWorkouts([
      { id: "b", date: M.localDate(local(11, 20, 18)), startedAt: local(11, 20, 18) },
      { id: "late", date: M.localDate(local(11, 20, 23, 30)), startedAt: local(11, 20, 23, 30) },
      { id: "a", date: M.localDate(local(11, 20, 7)), startedAt: local(11, 20, 7) },
      { id: "next", date: M.localDate(local(11, 21, 0, 15)), startedAt: local(11, 21, 0, 15) }
    ]).map((w) => w.id);
    console.log(JSON.stringify(out));
  `;
}

test("east and west of UTC: an instant maps to the local date of the process zone, same-day ties by start time", () => {
  for (const zone of ZONES) {
    const r = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", childScript()], { env: { ...process.env, TZ: zone }, encoding: "utf8" });
    assert.equal(r.status, 0, `${zone}: ${r.stderr}`);
    const out = JSON.parse(r.stdout.trim().split("\n").pop());
    assert.equal(out.zone, zone);
    assert.equal(out.lateEvening, "2026-11-20", `${zone}: 23:30 local is the 20th`);
    assert.equal(out.earlyMorning, "2026-11-21", `${zone}: 00:15 local is the 21st`);
    assert.equal(out.morning, "2026-11-20");
    assert.deepEqual(out.order, ["a", "b", "late", "next"], zone);
  }
});

(async () => {
  M = await import(MODEL_URL);
  let passed = 0;
  const failed = [];
  for (const [name, fn] of tests) {
    try { await fn(); passed++; } catch (error) { failed.push(name); console.error(`FAIL ${name}\n${error && error.stack || error}`); }
  }
  console.log(`app model: ${passed}/${tests.length} passed`);
  if (failed.length) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
