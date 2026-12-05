"use strict";

// Strong + Coach workout commands (app/lib/commands.js): start, set and exercise mutators, overrides, rest timer,
// finish, history edits and templates, plus the guard that keeps logging alive when the coach throws.
// Synthetic fixture only (tests/fixtures/app/core-state.json).

const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const lib = (f) => import(pathToFileURL(path.join(ROOT, "app", "lib", f)).href);
const FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "app", "core-state.json"), "utf8")).state;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const NOW = new Date(2026, 10, 20, 17, 0).getTime();
const fresh = () => JSON.parse(JSON.stringify(FIXTURE));
let M, C, H;

const work = (ex) => ex.rows.filter((r) => r.type === "N" || r.type === "F");
const byEx = (d, exerciseId) => d.exercises.find((e) => e.exerciseId === exerciseId);
const start = (st = fresh(), o = {}) => C.startWorkout(st, { templateId: "tpl_upper_a", now: NOW, ...o });

test("startWorkout: rows from last time, warm-ups, slots, rests per exercise and set, carried note, coach setting", () => {
  const st = fresh();
  const frozen = JSON.stringify(st);
  const d = start(st);
  assert.equal(JSON.stringify(st), frozen, "state not mutated");
  assert.equal(d.name, "Upper A");
  assert.equal(d.templateId, "tpl_upper_a");
  assert.equal(d.unit, "lb");
  assert.equal(d.coachOn, true);
  assert.equal(d.startedAt, new Date(NOW).toISOString());
  const bench = byEx(d, "ex_bench");
  assert.deepEqual(bench.rows.map((r) => r.type), ["W", "N", "N", "N"]);
  assert.deepEqual(bench.rows.map((r) => r.slot), [null, 0, 1, 2]);
  assert.deepEqual(bench.rows[0].prev, { load: 95, reps: 10 });
  assert.deepEqual(work(bench).map((r) => r.issued), [{ load: 185, reps: 9 }, { load: 185, reps: 7 }, { load: 185, reps: 6 }]);
  assert.deepEqual(bench.rows.map((r) => r.rest), [90, 180, 150, 150]);
  assert.equal(byEx(d, "ex_row").rows[0].rest, 120, "default rest");
  assert.equal(bench.note, "Feet back.");
  assert.equal(bench.noteCarried, true);
  assert.equal(C.startWorkout({ ...st, settings: { ...st.settings, coach: false } }, { templateId: "tpl_upper_a", now: NOW }).coachOn, false);
  const empty = C.startWorkout(st, { now: NOW });
  assert.equal(empty.name, "Workout");
  assert.equal(empty.exercises.length, 0);
});

test("patchSet sanitizes: whole reps 0-999, one decimal point in load, RPE 1-10 in halves, a minus sign clears", () => {
  assert.equal(C.sanitize("reps", "12a"), "12");
  assert.equal(C.sanitize("reps", "1234"), "123");
  assert.equal(C.sanitize("reps", "1.5"), "1");
  assert.equal(C.sanitize("reps", "12.5"), "12", "a pasted decimal never becomes 125 (Terra r1)");
  assert.equal(C.sanitize("reps", "-3"), "");
  assert.equal(C.sanitize("load", "1..2"), "1.2");
  assert.equal(C.sanitize("load", "18.5.5"), "18.55");
  assert.equal(C.sanitize("load", "abc"), "");
  assert.equal(C.sanitize("load", "-185"), "");
  assert.equal(C.sanitize("rpe", "11"), "10");
  assert.equal(C.sanitize("rpe", "8.3"), "8.5");
  assert.equal(C.sanitize("rpe", "9.8"), "10");
  assert.equal(C.sanitize("rpe", "8."), "8.");
  let d = start();
  const id = work(byEx(d, "ex_bench"))[0].id;
  d = C.patchSet(d, id, "load", "1..85");
  assert.equal(work(byEx(d, "ex_bench"))[0].load, "1.85");
  const same = C.patchSet(d, id, "load", "1.85");
  assert.equal(same, d, "no change returns the same draft");
});

test("completeSet: empty fields accept the placeholder (accepted), typed values are kept (typed), ordinals increase", () => {
  let d = start();
  const [a, b] = work(byEx(d, "ex_bench")).map((r) => r.id);
  d = C.completeSet(d, a, { now: NOW + 1000 });
  let r = work(byEx(d, "ex_bench"))[0];
  assert.equal(r.done, true);
  assert.equal(r.load, "185");
  assert.equal(r.reps, "9");
  assert.equal(r.provenance, "accepted");
  assert.equal(r.ordinal, 1);
  d = C.patchSet(d, b, "load", "185");
  d = C.patchSet(d, b, "reps", "6");
  d = C.completeSet(d, b, { now: NOW + 2000 });
  r = work(byEx(d, "ex_bench"))[1];
  assert.equal(r.provenance, "typed");
  assert.equal(r.ordinal, 2);
  const pull = work(byEx(d, "ex_pullup"))[0];
  d = C.patchSet(d, pull.id, "reps", "8");
  d = C.completeSet(d, pull.id, { now: NOW + 3000 });
  assert.equal(work(byEx(d, "ex_pullup"))[0].provenance, "typed", "bodyweight: reps typed is a typed set");
  assert.equal(work(byEx(d, "ex_pullup"))[0].load, "0");
});

test("completeSet refuses invalid input and leaves the draft unchanged", () => {
  let d = C.startWorkout(fresh(), { now: NOW });
  d = C.addExercise(fresh(), d, "ex_fly", { now: NOW }); // no history: baseline, no placeholder
  const id = d.exercises[0].rows[0].id;
  assert.equal(C.canComplete(d, id).error, "Enter weight and reps first");
  assert.equal(C.completeSet(d, id), d);
  let d2 = start();
  const r = work(byEx(d2, "ex_bench"))[0].id;
  d2 = C.patchSet(d2, r, "rpe", "0");
  assert.equal(C.canComplete(d2, r).error, "RPE runs from 1 to 10");
  assert.equal(C.completeSet(d2, r), d2);
});

test("rest timer: starts after a set, superset partner first, cleared by uncomplete and delete, -15/+15, +15 after the end", () => {
  let d = start();
  const b = work(byEx(d, "ex_bench"));
  d = C.completeSet(d, b[0].id, { now: NOW });
  assert.equal(d.rest.rowId, b[0].id);
  assert.equal(d.rest.endsAt, NOW + 180000);
  d = C.adjustRest(d, 15, { now: NOW + 1000 });
  assert.equal(d.rest.endsAt, NOW + 195000);
  d = C.adjustRest(d, -15, { now: NOW + 1000 });
  assert.equal(d.rest.endsAt, NOW + 180000);
  const ended = C.adjustRest(d, 15, { now: NOW + 200000 });
  assert.equal(ended.rest.endsAt, NOW + 215000, "+15 after the end starts a fresh 15 s");
  assert.equal(ended.rest.rowId, b[0].id, "tied to its set");
  assert.equal(C.uncompleteSet(d, b[0].id).rest, null);
  assert.equal(C.deleteSet(d, b[0].id).rest, null);
  assert.equal(C.clearRest(d).rest, null);
  // superset: no rest until the partner's set of the same round is done
  let s = start();
  s = C.setSuperset(s, byEx(s, "ex_pushdown").id, "A");
  s = C.setSuperset(s, byEx(s, "ex_pullup").id, "A");
  s = C.completeSet(s, work(byEx(s, "ex_pushdown"))[0].id, { now: NOW });
  assert.equal(s.rest, null);
  s = C.completeSet(s, work(byEx(s, "ex_pullup"))[0].id, { now: NOW + 1000 });
  assert.ok(s.rest);
});

test("setRowRest writes through to the exercise's rest store and recounts a running rest", () => {
  const st = fresh();
  let d = start(st);
  const b = work(byEx(d, "ex_bench"));
  d = C.completeSet(d, b[0].id, { now: NOW });
  const out = C.setRowRest(st, d, b[0].id, 120, "one", { now: NOW + 1000 });
  assert.deepEqual(out.state.rests.ex_bench, { warm: [90], work: [120, 150, 150] });
  assert.equal(out.draft.rest.endsAt, NOW + 120000, "counted from when it started");
  const all = C.setRowRest(st, d, b[1].id, 60, "kind", { now: NOW + 1000 });
  assert.deepEqual(all.state.rests.ex_bench.work, [60, 60, 60]);
  const next = C.startWorkout(out.state, { templateId: "tpl_upper_a", now: NOW + 864e5 });
  assert.deepEqual(byEx(next, "ex_bench").rows.map((r) => r.rest), [90, 120, 150, 150], "the next workout starts with the saved rests");
  assert.equal(C.setRowRest(st, d, b[0].id, 0, "one", { now: NOW + 1000 }).draft.rest, null, "Off stops the timer");
});

test("addSet, deleteSet and the last set", () => {
  let d = start();
  const ex = byEx(d, "ex_bench");
  d = C.addSet(fresh(), d, ex.id);
  const added = byEx(d, "ex_bench").rows[4];
  assert.equal(added.slot, null);
  assert.equal(added.added, true);
  assert.equal(added.issued.load, 185);
  assert.ok(added.issued.reps >= 1);
  assert.equal(added.rest, 150, "past the end of the list the last value repeats");
  d = C.deleteSet(d, added.id);
  assert.equal(byEx(d, "ex_bench").rows.length, 4);
});

test("addExercise: history -> Match last time; none -> baseline; a session deload covers it", () => {
  let d = start();
  d = C.addExercise(fresh(), d, "ex_squat", { now: NOW });
  const sq = d.exercises[d.exercises.length - 1];
  assert.equal(sq.added, true);
  const v = C.viewExercise(d, sq);
  assert.equal(v.goal.text, "Match last time");
  assert.equal(v.goal.sub, "Added today, so no new target.");
  d = C.addExercise(fresh(), d, "ex_fly", { now: NOW });
  assert.equal(C.viewExercise(d, d.exercises[d.exercises.length - 1]).goal.text, "Baseline: no earlier sessions to compare");
  let s = C.setSessionDeload(start(), true);
  s = C.addExercise(fresh(), s, "ex_squat", { now: NOW });
  assert.equal(s.exercises[s.exercises.length - 1].deload, true);
  assert.equal(C.removeExercise(s, s.exercises[0].id).exercises.length, s.exercises.length - 1);
});

test("substituteExercise: done sets stay under the original; only sets not done move; nothing done -> in place", () => {
  let d = start();
  const bench = byEx(d, "ex_bench");
  d = C.completeSet(d, work(bench)[0].id, { now: NOW });
  d = C.substituteExercise(fresh(), d, bench.id, "ex_squat", { now: NOW });
  const i = d.exercises.findIndex((e) => e.id === bench.id);
  assert.equal(d.exercises[i].swappedTo, "Squat (Barbell)");
  assert.equal(d.exercises[i].rows.length, 1);
  assert.equal(d.exercises[i].rows[0].done, true);
  const nx = d.exercises[i + 1];
  assert.equal(nx.exerciseId, "ex_squat");
  assert.equal(work(nx).length, 2, "the two sets not done move");
  assert.equal(nx.swappedFrom, "Bench Press (Barbell)");
  assert.equal(C.viewExercise(d, nx).goal.text, "Match last time");
  let e = start();
  const row = byEx(e, "ex_row");
  e = C.setSuperset(e, row.id, "B");
  e = C.substituteExercise(fresh(), e, row.id, "ex_fly", { now: NOW });
  assert.equal(e.exercises[1].exerciseId, "ex_fly");
  assert.equal(e.exercises[1].superset, "B");
  assert.equal(C.viewExercise(e, e.exercises[1]).goal.text, "Baseline: no earlier sessions to compare");
  const again = C.substituteExercise(fresh(), e, e.exercises[1].id, "ex_curl", { now: NOW });
  assert.equal(again.exercises[1].swappedFrom, "Bent Over Row (Barbell)", "swapping a swap names the original lift");
});

test("substituteExercise: swapping back to the original rejoins its entry (Terra r5)", () => {
  let d = start();
  const bench = byEx(d, "ex_bench");
  const before = d.exercises.length;
  d = C.completeSet(d, work(bench)[0].id, { now: NOW });
  d = C.substituteExercise(fresh(), d, bench.id, "ex_squat", { now: NOW });
  const sq = byEx(d, "ex_squat");
  d = C.substituteExercise(fresh(), d, sq.id, "ex_bench", { now: NOW });
  assert.equal(d.exercises.filter((e) => e.exerciseId === "ex_bench").length, 1, "one bench entry");
  assert.equal(d.exercises.some((e) => e.exerciseId === "ex_squat"), false);
  assert.equal(d.exercises.length, before);
  const b = byEx(d, "ex_bench");
  assert.equal(b.swappedTo, null);
  assert.equal(work(b).length, 3, "the done set plus the two that moved away and back");
  assert.equal(work(b)[0].done, true);
  assert.equal(new Set(b.rows.map((r) => r.id)).size, b.rows.length, "row ids stay unique");
  d = C.completeSet(d, work(b)[1].id, { now: NOW + 1000 });
  const st = fresh();
  const out = C.finishWorkout(st, d, NOW + 3600000);
  const w = out.state.workouts[out.state.workouts.length - 1];
  const wb = w.exercises.filter((e) => e.exerciseId === "ex_bench");
  assert.equal(wb.length, 1);
  assert.equal(wb[0].sets.length, 2, "both bench sets saved under one entry");
});

test("substituteExercise: a paired lift swapped away and back rejoins its superset (Terra r6)", () => {
  let d = start();
  const bench = byEx(d, "ex_bench");
  const i = d.exercises.indexOf(bench), partner = d.exercises[i + 1];
  d = C.setSuperset(d, bench.id, "A");
  d = C.setSuperset(d, partner.id, "A");
  assert.equal(d.exercises[i].superset, d.exercises[i + 1].superset, "paired");
  const letter = d.exercises[i].superset;
  d = C.completeSet(d, work(byEx(d, "ex_bench"))[0].id, { now: NOW });
  d = C.substituteExercise(fresh(), d, bench.id, "ex_squat", { now: NOW });
  d = C.substituteExercise(fresh(), d, byEx(d, "ex_squat").id, "ex_bench", { now: NOW });
  const b = byEx(d, "ex_bench"), j = d.exercises.indexOf(b);
  assert.equal(b.superset, letter, "bench is paired again");
  assert.equal(d.exercises[j + 1].id, partner.id);
  assert.equal(d.exercises[j + 1].superset, letter);
  assert.equal("supersetWas" in b, false);
  assert.equal(C.blocksOf(d.exercises).some((blk) => blk.length === 2 && blk[0].id === b.id), true);
});

test("substituteExercise: swapping back with nothing done restores the original entry (Terra r8)", () => {
  let d = start();
  const bench = byEx(d, "ex_bench");
  const orig = JSON.parse(JSON.stringify(bench));
  d = C.substituteExercise(fresh(), d, bench.id, "ex_squat", { now: NOW });
  assert.equal(byEx(d, "ex_bench"), undefined);
  d = C.substituteExercise(fresh(), d, byEx(d, "ex_squat").id, "ex_bench", { now: NOW });
  const b = byEx(d, "ex_bench");
  assert.equal(b.id, orig.id, "the original entry is back");
  assert.equal(b.swappedFrom, null);
  assert.equal(b.added, orig.added);
  assert.deepEqual(b.rows.map((r) => r.type), orig.rows.map((r) => r.type), "warm-ups and working sets as before");
  assert.equal("restore" in b, false);
  assert.equal(d.exercises.some((e) => e.exerciseId === "ex_squat"), false);
});

test("moveExercise keeps a superset pair together", () => {
  let d = start();
  d = C.setSuperset(d, byEx(d, "ex_pushdown").id, "A");
  d = C.setSuperset(d, byEx(d, "ex_pullup").id, "A");
  assert.equal(C.blocksOf(d.exercises).length, 3);
  d = C.moveExercise(d, byEx(d, "ex_pullup").id, 0);
  assert.deepEqual(d.exercises.map((e) => e.exerciseId), ["ex_pushdown", "ex_pullup", "ex_bench", "ex_row"]);
});

test("notes, exercise deload and session deload", () => {
  let d = start();
  d = C.setNote(d, byEx(d, "ex_bench").id, "Pause reps");
  assert.equal(byEx(d, "ex_bench").note, "Pause reps");
  assert.equal(byEx(d, "ex_bench").noteCarried, false);
  d = C.setSessionDeload(d, true);
  assert.ok(d.deload && d.exercises.every((e) => e.deload));
  d = C.setExerciseDeload(d, byEx(d, "ex_row").id, false);
  assert.equal(d.deload, false, "turning one off ends the session deload");
  assert.equal(byEx(d, "ex_bench").deload, true);
});

test("finishWorkout: atomic, incomplete rows dropped, skipped lifts 'Not done', rests saved, sorted, validated", () => {
  const st = fresh();
  let d = start(st);
  const bench = byEx(d, "ex_bench");
  for (const r of bench.rows.slice(0, 3)) d = C.completeSet(d, r.id, { now: NOW + 1000 });
  d = C.setRowRest(st, d, work(bench)[2].id, 200).draft;
  const before = JSON.stringify(st);
  const out = C.finishWorkout(st, d, NOW + 3600000);
  assert.equal(JSON.stringify(st), before, "input state untouched");
  assert.ok(out.workout);
  assert.equal(out.workout.date, "2026-11-20");
  assert.equal(out.workout.durationSec, 3600);
  assert.equal(out.workout.source, "app");
  assert.equal(out.workout.exercises.length, 1);
  assert.deepEqual(out.workout.exercises[0].sets.map((s) => `${s.type}:${s.load}x${s.reps}:${s.slot}:${s.provenance}`), ["W:95x10:null:accepted", "N:185x9:0:accepted", "N:185x7:1:accepted"]);
  assert.equal(out.state.workouts[out.state.workouts.length - 1].id, out.workout.id);
  assert.ok(M.validateState(out.state).ok);
  assert.deepEqual(out.state.rests.ex_bench.work, [180, 150, 200]);
  assert.deepEqual(out.summary.exercises.filter((e) => e.cmp.k === "skip").map((e) => e.name), ["Bent Over Row (Barbell)", "Triceps Pushdown (Cable - Straight Bar)", "Pull Up"]);
  assert.ok(!/every lift/.test(out.summary.headline));
  assert.equal(out.workout.exercises[0].coach.goal.type, "beat");
  const none = C.finishWorkout(st, start(st), NOW + 1000);
  assert.equal(none.workout, null);
  assert.equal(none.error, "No sets done");
  assert.equal(none.state, st);
});

test("finishWorkout refuses a checked set whose reps were erased afterwards, and names the row (Astra)", () => {
  const st = fresh();
  let d = start(st);
  const row = work(byEx(d, "ex_bench"))[0];
  d = C.completeSet(d, row.id, { now: NOW });
  for (const bad of ["", "0"]) {
    const e = C.patchSet(d, row.id, "reps", bad);
    const out = C.finishWorkout(st, e, NOW + 60000);
    assert.equal(out.workout, null, JSON.stringify(bad));
    assert.equal(out.rowId, row.id);
    assert.match(out.error, /set 1 needs reps/);
  }
  assert.ok(C.finishWorkout(st, d, NOW + 60000).workout, "an untouched checked set still finishes");
});

test("finish with an exercise that has only warm-ups leaves it out of the saved workout", () => {
  const st = fresh();
  let d = start(st);
  d = C.completeSet(d, byEx(d, "ex_bench").rows[0].id, { now: NOW });
  d = C.completeSet(d, work(byEx(d, "ex_row"))[0].id, { now: NOW });
  const out = C.finishWorkout(st, d, NOW + 600000);
  assert.deepEqual(out.workout.exercises.map((e) => e.exerciseId), ["ex_row"]);
});

test("workoutToTemplate: a lift with every working set deleted leaves the template, never a silent 1 set (Terra r9)", () => {
  const st = fresh();
  let d = start(st);
  const row = byEx(d, "ex_row");
  for (const r of work(row)) d = C.deleteSet(d, r.id);
  assert.equal(work(byEx(d, "ex_row")).length, 0);
  const { template } = C.workoutToTemplate(st, d, { now: NOW });
  assert.equal(template.exercises.some((x) => x.exerciseId === "ex_row"), false);
});

test("templateUpdatePlan: a swap of the first of two duplicate lifts keeps each slot's identity (Terra r12)", () => {
  const st = fresh();
  const t = st.templates.find((x) => x.id === "tpl_upper_a");
  t.exercises = [{ ...t.exercises[0], warmups: 1, sets: 2 }, { ...t.exercises[0], warmups: 0, sets: 3 }, t.exercises[1]];
  let d = start(st);
  assert.deepEqual(d.exercises.map((e) => e.tplSlot), [0, 1, 2]);
  const first = d.exercises[0];
  d = C.substituteExercise(st, d, first.id, "ex_squat", { now: NOW });
  const sq = byEx(d, "ex_squat");
  d = C.completeSet(d, work(sq)[0].id, { now: NOW });
  const plan = C.templateUpdatePlan(st, d);
  assert.deepEqual(plan.entries.map((x) => [x.ex.exerciseId, x.prevIndex, x.swapSlot]), [["ex_squat", null, 0], ["ex_bench", 1, null], [t.exercises[2].exerciseId, 2, null]]);
  const { template } = C.workoutToTemplate(st, d, { now: NOW });
  assert.deepEqual(template.exercises.map((x) => [x.exerciseId, x.sets, x.warmups]).slice(0, 2), [["ex_squat", 2, 0], ["ex_bench", 3, 0]]);
  // done sets on the first Bench, then swapped: the substitute still takes slot 0, the second Bench keeps slot 1
  let e = start(st);
  e = C.completeSet(e, work(e.exercises[0])[0].id, { now: NOW });
  e = C.substituteExercise(st, e, e.exercises[0].id, "ex_squat", { now: NOW });
  assert.deepEqual(C.templateUpdatePlan(st, e).entries.map((x) => [x.ex.exerciseId, x.prevIndex, x.swapSlot]).slice(0, 2), [["ex_squat", null, 0], ["ex_bench", 1, null]]);
});

test("substituteExercise: with the same lift twice, swapping back rejoins only the entry it came from (Astra)", () => {
  const st = fresh();
  const t = st.templates.find((x) => x.id === "tpl_upper_a");
  t.exercises = [{ ...t.exercises[0], tag: "flat" }, { ...t.exercises[0], tag: "paused" }, t.exercises[1]];
  let d = start(st);
  const [b0, b1] = d.exercises;
  d = C.completeSet(d, work(b0)[0].id, { now: NOW });
  d = C.completeSet(d, work(d.exercises.find((e) => e.id === b1.id))[0].id, { now: NOW });
  d = C.substituteExercise(st, d, b0.id, "ex_squat", { now: NOW });
  d = C.substituteExercise(st, d, b1.id, "ex_squat", { now: NOW });
  const rows = d.exercises.filter((e) => e.exerciseId === "ex_squat" && !e.swappedTo);
  assert.equal(rows.length, 2);
  const second = rows.find((e) => e.swappedFromId === b1.id);
  d = C.substituteExercise(st, d, second.id, "ex_bench", { now: NOW });
  const benches = d.exercises.filter((e) => e.exerciseId === "ex_bench");
  assert.equal(benches.find((e) => e.id === b0.id).swappedTo, "Squat (Barbell)", "the first Bench stays swapped away");
  assert.equal(benches.find((e) => e.id === b1.id).swappedTo, null, "the second Bench rejoined");
  const plan = C.templateUpdatePlan(st, d);
  assert.deepEqual(plan.entries.map((x) => [x.ex.exerciseId, x.prevIndex, x.swapSlot, x.out.tag]).slice(0, 2), [["ex_squat", null, 0, ""], ["ex_bench", 1, null, "paused"]]);
});

test("substituteExercise: an untouched entry swapped to a lift kept elsewhere never claims that entry (Astra re-review)", () => {
  const st = fresh();
  const t = st.templates.find((x) => x.id === "tpl_upper_a");
  const squat = { ...t.exercises[0], exerciseId: "ex_squat" };
  t.exercises = [t.exercises[0], squat, t.exercises[1]];
  let d = start(st);
  const [b0, s1] = d.exercises;
  d = C.completeSet(d, work(b0)[0].id, { now: NOW });
  d = C.substituteExercise(st, d, b0.id, "ex_squat", { now: NOW });
  d = C.substituteExercise(st, d, s1.id, "ex_bench", { now: NOW });
  const kept = d.exercises.find((e) => e.id === b0.id);
  assert.equal(kept.swappedTo, "Squat (Barbell)", "the kept Bench sets stay where they were");
  assert.equal(work(kept).length, 1);
  const live = d.exercises.filter((e) => !e.swappedTo);
  assert.deepEqual(live.slice(0, 2).map((e) => [e.exerciseId, e.tplSlot]), [["ex_squat", 0], ["ex_bench", 1]]);
  for (const e of live.slice(0, 2)) d = C.completeSet(d, work(d.exercises.find((x) => x.id === e.id))[0].id, { now: NOW });
  const plan = C.templateUpdatePlan(st, d);
  assert.deepEqual(plan.entries.map((x) => [x.ex.exerciseId, x.prevIndex, x.swapSlot]).slice(0, 2), [["ex_squat", null, 0], ["ex_bench", null, 1]], "each substitute takes the slot it replaced");
});

test("substituteExercise: a legacy draft (no ancestry ids) swaps back to the entry of its own template slot (Astra final check)", () => {
  const st = fresh();
  const t = st.templates.find((x) => x.id === "tpl_upper_a");
  t.exercises = [{ ...t.exercises[0], tag: "flat" }, { ...t.exercises[0], tag: "paused" }, t.exercises[1]];
  let d = start(st);
  const [b0, b1] = d.exercises;
  d = C.completeSet(d, work(b0)[0].id, { now: NOW });
  d = C.completeSet(d, work(d.exercises.find((e) => e.id === b1.id))[0].id, { now: NOW });
  d = C.substituteExercise(st, d, b0.id, "ex_squat", { now: NOW });
  d = C.substituteExercise(st, d, b1.id, "ex_squat", { now: NOW });
  // Make it legacy-shaped: no swappedFromId anywhere.
  d = { ...d, exercises: d.exercises.map((e) => { const { swappedFromId: _x, ...rest } = e; return rest; }) };
  const second = d.exercises.find((e) => e.exerciseId === "ex_squat" && !e.swappedTo && e.tplSlot === 1);
  d = C.substituteExercise(st, d, second.id, "ex_bench", { now: NOW });
  assert.equal(d.exercises.find((e) => e.id === b1.id).swappedTo, null, "the second Bench (slot 1) rejoined");
  assert.equal(d.exercises.find((e) => e.id === b0.id).swappedTo, "Squat (Barbell)", "the first stays swapped away");
});

test("finish validates every saved row: sets kept before a swap, and a checked set with its weight erased (Astra re-review)", () => {
  const st = fresh();
  let d = start(st);
  const bench = byEx(d, "ex_bench");
  d = C.completeSet(d, work(bench)[0].id, { now: NOW });
  d = C.patchSet(d, work(bench)[0].id, "load", "");
  let out = C.finishWorkout(st, d, NOW + 60000);
  assert.equal(out.workout, null);
  assert.equal(out.field, "load");
  assert.match(out.error, /needs a weight/);
  assert.ok(C.badCheckedRow(d, bench.id), "the swap is refused until it is fixed");
  d = C.patchSet(d, work(bench)[0].id, "load", "185");
  d = C.patchSet(d, work(bench)[0].id, "reps", "");
  // A retired entry is still validated if one is ever saved with a bad row (older drafts).
  const forced = { ...d, exercises: d.exercises.map((e) => (e.id === bench.id ? { ...e, swappedTo: "Squat (Barbell)", rows: e.rows.filter((r) => r.done) } : e)) };
  out = C.finishWorkout(st, forced, NOW + 60000);
  assert.equal(out.workout, null);
  assert.match(out.error, /needs reps/);
  // Bodyweight lifts need no weight.
  const pull = byEx(d, "ex_pullup");
  if (pull && (pull.equipment === "bodyweight" || pull.equipment === "assisted")) {
    let p = C.completeSet(start(st), work(pull)[0].id, { now: NOW });
    p = C.patchSet(p, work(pull)[0].id, "load", "");
    assert.equal(C.badCheckedRow(p), null);
  }
});

test("workoutToTemplate: order, set counts and supersets; band and step carry over; deloaded lifts keep their counts", () => {
  const st = fresh();
  let d = start(st);
  d = C.addSet(st, d, byEx(d, "ex_bench").id);
  d = C.moveExercise(d, byEx(d, "ex_pullup").id, 0);
  d = C.setExerciseDeload(d, byEx(d, "ex_row").id, true);
  d = C.deleteSet(d, work(byEx(d, "ex_row"))[0].id);
  const { state, template } = C.workoutToTemplate(st, d, { now: NOW });
  assert.deepEqual(template.exercises.map((x) => x.exerciseId), ["ex_pullup", "ex_bench", "ex_row", "ex_pushdown"]);
  assert.equal(template.exercises[1].sets, 4);
  assert.deepEqual(template.exercises[1].band, [6, 10]);
  assert.equal(template.exercises[2].sets, 3, "deloaded exercise keeps its set count");
  assert.equal(state.templates.find((t) => t.id === "tpl_upper_a").exercises[0].exerciseId, "ex_pullup");
  let e = C.startWorkout(st, { now: NOW });
  e = C.addExercise(st, e, "ex_curl", { now: NOW });
  const created = C.workoutToTemplate(st, e, { now: NOW });
  assert.equal(created.template.name, "Workout 2026-11-20");
  assert.equal(created.state.templates.length, st.templates.length + 1);
});

test("editWorkout, deleteWorkout and restoreWorkout; records follow", () => {
  const st = fresh();
  const last = st.workouts[st.workouts.length - 2]; // Upper A, 2026-11-14
  const edited = JSON.parse(JSON.stringify(last));
  edited.exercises[0].sets[1].reps = 12;
  const e = C.editWorkout(st, last.id, edited, { now: NOW });
  assert.ok(e.workout.editedAt);
  assert.equal(H.lastTime(e.state, "ex_bench", { today: "2026-11-20" }).sets[0].reps, 12);
  const bad = JSON.parse(JSON.stringify(last));
  bad.exercises[0].sets[1].reps = 1.5;
  assert.ok(C.editWorkout(st, last.id, bad, { now: NOW }).error);
  const before = H.liftRecords(e.state, "ex_bench");
  assert.equal(before.bestE1rm.reps, 12);
  const del = C.deleteWorkout(e.state, last.id);
  assert.equal(del.state.workouts.length, st.workouts.length - 1);
  assert.notEqual(H.liftRecords(del.state, "ex_bench").bestE1rm.reps, 12, "deleting removes it from the lift's records");
  assert.ok(!H.historyCards(del.state).some((c) => c.id === last.id));
  const back = C.restoreWorkout(del.state, del.undo);
  assert.deepEqual(H.liftRecords(back, "ex_bench"), before, "Undo restores both");
  assert.equal(C.restoreWorkout(back, del.undo), back, "restoring twice is a no-op");
});

test("templates: a name is required, bands are whole numbers lo <= hi, step > 0, at least one working set", () => {
  const st = fresh();
  const ok = { name: " Push ", exercises: [{ exerciseId: "ex_bench", warmups: 1, sets: 3, band: [6, 10], step: 5 }] };
  const c = C.createTemplate(st, ok, { now: NOW });
  assert.equal(c.template.name, "Push");
  assert.equal(c.state.templates.length, st.templates.length + 1);
  assert.equal(C.createTemplate(st, { ...ok, name: "  " }).errors.name, "Give the template a name");
  const badBand = C.createTemplate(st, { name: "X", exercises: [{ ...ok.exercises[0], band: [10, 6] }] });
  assert.match(badBand.errors.exercises[0], /Rep band/);
  assert.match(C.validateTemplate(st, { name: "X", exercises: [{ ...ok.exercises[0], band: [6.5, 8] }] }).errors.exercises[0], /whole numbers/);
  assert.match(C.validateTemplate(st, { name: "X", exercises: [{ ...ok.exercises[0], step: 0 }] }).errors.exercises[0], /above 0/);
  assert.match(C.validateTemplate(st, { name: "X", exercises: [{ ...ok.exercises[0], sets: 0 }] }).errors.exercises[0], /one working set/);
  const one = { ...ok, exercises: [{ ...ok.exercises[0], sets: 1 }] };
  const rm = C.templateRemoveSet(one, 0, "N");
  assert.equal(rm.error, "Keep at least one working set");
  assert.equal(rm.template, one);
  assert.equal(C.templateToggleSetType(one, 0, "N").error, "Keep at least one working set");
  assert.equal(C.templateRemoveSet(ok, 0, "N").template.exercises[0].sets, 2);
  assert.equal(C.templateAddSet(ok, 0, "W").template.exercises[0].warmups, 2);
  const u = C.updateTemplate(c.state, { ...c.template, name: "Push day" }, { now: NOW });
  assert.equal(u.template.name, "Push day");
  const del = C.deleteTemplate(u.state, c.template.id);
  assert.equal(del.state.templates.length, st.templates.length);
  assert.equal(C.restoreTemplate(del.state, del.undo).templates.length, st.templates.length + 1);
});

test("the coach never breaks logging: a throwing coach still starts, completes and finishes with last time's numbers", () => {
  const boom = () => { throw new Error("coach exploded"); };
  C.__setCoachForTests({ planFor: boom, deriveExercise: boom, liveContext: boom, loadOverride: boom, addWeightIssued: boom, pendingPushes: boom, notices: boom, recommendTemplate: boom, applyNotice: boom });
  try {
    const st = fresh();
    let d = start(st);
    assert.match(C.coachError().message, /coach exploded/);
    const bench = byEx(d, "ex_bench");
    assert.deepEqual(work(bench).map((r) => r.prev), [{ load: 185, reps: 9 }, { load: 185, reps: 7 }, { load: 185, reps: 6 }]);
    const v = C.viewDraft(d);
    assert.equal(v.exercises[0].fallback, true);
    assert.deepEqual(v.exercises[0].rows.slice(1).map((r) => `${r.placeholder.load}x${r.placeholder.reps}`), ["185x9", "185x7", "185x6"]);
    d = C.patchSet(d, work(bench)[0].id, "load", "205"); // load-change path throws inside
    assert.equal(work(byEx(d, "ex_bench"))[0].load, "205");
    for (const r of byEx(d, "ex_bench").rows) d = C.completeSet(d, r.id, { now: NOW + 1000 });
    assert.ok(byEx(d, "ex_bench").rows.every((r) => r.done));
    assert.equal(work(byEx(d, "ex_bench"))[1].reps, "7");
    d = C.applyAddWeight(d, byEx(d, "ex_row").id);
    d = C.addSet(st, d, byEx(d, "ex_row").id);
    const out = C.finishWorkout(st, d, NOW + 3600000);
    assert.ok(out.workout, out.error);
    assert.equal(out.workout.exercises[0].sets.length, 4);
    assert.deepEqual(C.homeNotices(st, "2026-11-20"), []);
    assert.equal(C.coachPick(st, "2026-11-20").templateId, null);
    assert.equal(C.applyNotice(st, { key: "x", kind: "lightWeek" }, { now: NOW }), st);
  } finally {
    C.__setCoachForTests(null);
  }
  assert.equal(byEx(start(), "ex_bench").plan.fallback, undefined, "the real coach is restored");
});

(async () => {
  [M, C, H] = await Promise.all([lib("model.js"), lib("commands.js"), lib("history.js")]);
  let passed = 0;
  const failed = [];
  for (const [name, fn] of tests) {
    try { await fn(); passed++; } catch (error) { failed.push(name); console.error(`FAIL ${name}\n${error && error.stack || error}`); }
  }
  console.log(`app commands: ${passed}/${tests.length} passed`);
  if (failed.length) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
