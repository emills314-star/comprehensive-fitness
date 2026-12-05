"use strict";

// Strong + Coach coach preview (app/lib/coach.js): plan §2.1-2.5, handoff §3.1-3.3 worked examples in Core's
// scope (1, 2, 3, 4, 5, 5a, 5b, 6, 7, 8, 9, 9a, 10, 10a), D-033 deloads and suggestions, statuses, notices,
// the coach pick, and determinism. Synthetic data only.

const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const lib = (f) => import(pathToFileURL(path.join(ROOT, "app", "lib", f)).href);
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const TODAY = "2026-11-20"; // a Friday
const NOW = new Date(2026, 10, 20, 17, 0).getTime(); // local 17:00 on TODAY in any zone

let M, C, K, H;
let seq = 0;

function day(n) { return M.addDays(TODAY, -n); }
function E(exerciseId, sets, o = {}) {
  return { id: `e${++seq}`, exerciseId, name: "", deload: !!o.deload, note: o.note || "", superset: o.superset || null, tag: o.tag || "",
    sets: sets.map(([load, reps, rpe]) => ({ id: `s${++seq}`, type: "N", load, reps, rpe: rpe === undefined ? null : rpe, slot: null, issued: null, provenance: "imported" })),
    ...(o.coach ? { coach: o.coach } : {}) };
}
function W(date, entries, o = {}) {
  return { id: o.id || `w${++seq}`, name: o.name || "Session", templateId: o.templateId === undefined ? null : o.templateId, date, startedAt: `${date}T${o.time || "12:00"}:00.000Z`,
    finishedAt: `${date}T13:00:00.000Z`, durationSec: 3600, unit: o.unit || "lb", source: "strong", externalId: null, editedAt: null, deload: !!o.deload, note: "", exercises: entries };
}
const sets = (load, reps) => reps.map((r) => [load, r]);
const X = (id, name, equipment, extra = {}) => ({ id, name, equipment, movement: null, step: null, band: null, custom: false, source: "app", archived: false, ...extra });
function T(id, name, list) {
  return { id, name, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    exercises: list.map(([exerciseId, n, o = {}]) => ({ exerciseId, warmups: o.warmups || 0, sets: n, band: o.band || null, step: o.step === undefined ? null : o.step, tag: o.tag || "", superset: o.superset || null, note: "" })) };
}
function S({ exercises, workouts = [], templates = [], coach = true, units = "lb", coachState = null }) {
  const s = M.emptyState();
  return { ...s, settings: { ...s.settings, coach, units }, exercises, workouts: workouts.slice().sort(M.compareWorkouts), templates, coach: coachState || s.coach };
}
const entry = (v, label) => ({ value: v, n: 9, source: label || "test" });
/** carry table: {up: [b0, b1, b2], down: [...]} values, null -> Epley */
function CARRY(up = [null, null, null], down = [null, null, null]) {
  return { up: up.map((v) => (v === null ? { value: null, n: 0, source: "epley" } : entry(v))), down: down.map((v) => (v === null ? { value: null, n: 0, source: "epley" } : entry(v))) };
}
const ph = (view, i) => view.rows[i].placeholder;
const phs = (view) => view.rows.filter((r) => r.type !== "W").map((r) => `${r.placeholder.load}x${r.placeholder.reps}`);

// A bench lift on one template, 185 x 9/7/6 six days ago, with steady earlier sessions.
function benchState(extra = {}) {
  const ex = [X("bench", "Bench Press (Barbell)", "barbell")];
  const tpl = T("ua", "Upper A", [["bench", extra.sets || 3, { band: [6, 10], step: 5 }]]);
  const ws = [
    W(day(18), [E("bench", sets(185, [9, 7, 6]))], { templateId: "ua" }),
    W(day(12), [E("bench", sets(185, [8, 7, 6]))], { templateId: "ua" }),
    W(day(6), [E("bench", sets(185, [9, 7, 6]))], { templateId: "ua" })
  ];
  return S({ exercises: ex, workouts: ws, templates: [tpl], ...extra.state });
}
const benchParams = (up, down) => ({ bench: { carry: CARRY(up, down) } });

test("PARAMS is one frozen table and every entry is labelled A, P or ASSUMPTION", () => {
  assert.ok(Object.isFrozen(K.PARAMS));
  assert.ok(Object.isFrozen(K.PARAMS.defaultStep) && Object.isFrozen(K.PARAMS.defaultStep.lb));
  assert.throws(() => { "use strict"; K.PARAMS.statusStalledFrom = 9; });
  const src = fs.readFileSync(path.join(ROOT, "app", "lib", "coach.js"), "utf8");
  const block = src.slice(src.indexOf("export const PARAMS"), src.indexOf("});", src.indexOf("export const PARAMS")));
  const lines = block.split("\n").slice(1).filter((l) => /^\s{2}[a-zA-Z]+:/.test(l) && !/^\s{2}(version):/.test(l));
  assert.ok(lines.length >= 30, "PARAMS lines found");
  for (const l of lines) assert.match(l, /\/\/ (A|P|ASSUMPTION)\b/, `unlabelled: ${l.trim()}`);
  assert.equal(K.PARAMS.statusStalledFrom, 6);
  assert.equal(K.PARAMS.addWeightMaxStepPct, 0.10);
  assert.equal(K.PARAMS.lightWeekWeeks, 10);
});

test("movementOf: user setting wins, then the research database pattern, then the keyword heuristic", () => {
  assert.equal(K.movementOf({ name: "Bench Press (Barbell)", equipment: "barbell" }), "compound");
  assert.equal(K.movementOf({ name: "Triceps Pushdown (Cable - Straight Bar)", equipment: "cable" }), "isolation");
  assert.equal(K.movementOf({ name: "Lat Pulldown (Cable)", equipment: "cable" }), "compound");
  assert.equal(K.movementOf({ name: "Leg Extension (Machine)", equipment: "machine" }), "isolation");
  assert.equal(K.movementOf({ name: "Cable Fly", equipment: "cable" }), "isolation", "a fly is single-joint");
  assert.equal(K.movementOf({ name: "Romanian Deadlift", equipment: "barbell" }), "compound");
  assert.equal(K.movementOf({ name: "Zottman Curl", equipment: "dumbbell" }), "isolation", "heuristic");
  assert.equal(K.movementOf({ name: "Landmine Press", equipment: "barbell" }), "compound", "heuristic default");
  assert.equal(K.movementOf({ name: "Pull Up", equipment: "bodyweight" }), "bodyweight");
  assert.equal(K.movementOf({ name: "Assisted Dip", equipment: "assisted", movement: "isolation" }), "bodyweight", "bodyweight equipment decides the load rule");
  assert.equal(K.movementOf({ name: "Bench Press (Barbell)", equipment: "barbell", movement: "isolation" }), "isolation", "his setting wins");
  assert.equal(K.catalogPattern("Bench Press (Barbell)"), "horizontal_push");
});

test("reanchor: half the deviation, capped at 3, halves round up (example 2)", () => {
  assert.equal(K.reanchor(7, 7, 9), 6);
  assert.equal(K.reanchor(6, 6, 7), 6); // round(5.5)
  assert.equal(K.reanchor(7, 10, 9), 8); // round(7.5)
  assert.equal(K.reanchor(7, 30, 9), 10); // capped at +3
  assert.equal(K.reanchor(2, 0, 9), 1); // never below 1
});

test("carry: buckets, Epley fallback, > 20% is a new regime", () => {
  const p = { carry: CARRY([-1, -1, -3], [1, 2, 3]) };
  assert.deepEqual(K.carry(p, 185, 9, 195).expected, 8);
  assert.deepEqual(K.carry(p, 185, 9, 205).expected, 6);
  assert.equal(K.carry(p, 50, 10, 45).expected, 12);
  assert.equal(K.carry(p, 185, 9, 230), null);
  assert.equal(K.carry(p, 185, 9, 185).expected, 9);
  const e = K.carry({ carry: CARRY() }, 100, 10, 105);
  assert.equal(e.source, "epley");
  assert.ok(Math.abs(e.exact - (30 * ((100 * (1 + 10 / 30)) / 105 - 1))) < 1e-9);
  assert.equal(K.carryDelta(p, 185, 195), -1);
});

test("example 9a: carryDelta is the median of his own same-bucket changes (-1.5), shown 8, hold 7", () => {
  const loads = [100, 104, 108, 112, 116, 120, 124], reps = [12, 10, 8, 6, 5, 4, 3];
  const ws = loads.map((l, i) => W(day(40 - i * 5), [E("lift", [[l, reps[i]]])]));
  const st = S({ exercises: [X("lift", "Lift", "barbell")], workouts: ws });
  const p = K.personalParams(st, "lift");
  assert.deepEqual(p.carry.up[0], { value: -1.5, n: 6, source: "lift" });
  const c = K.carry(p, 185, 9, 190);
  assert.equal(c.exact, 7.5);
  assert.equal(c.expected, 8);
  assert.equal(Math.max(1, c.expected - 1), 7);
});

test("carry falls back to the pooled resistance type, then Epley", () => {
  const ws = [W(day(30), [E("a", [[100, 10]]), E("b", [[50, 10]])]), W(day(25), [E("a", [[104, 8]]), E("b", [[50, 10]])])];
  const st = S({ exercises: [X("a", "A Press", "barbell"), X("b", "B Press", "barbell"), X("c", "C Curl", "cable")], workouts: ws });
  assert.equal(K.personalParams(st, "b").carry.up[0].source, "pooled");
  assert.equal(K.personalParams(st, "b").carry.up[0].value, -2);
  assert.equal(K.personalParams(st, "c").carry.up[0].source, "epley");
});

test("example 9: progress events need a beat of the regime's best", () => {
  const p = { carry: CARRY([-1, -1, -3], [1, 2, 3]) };
  assert.equal(K.beats(100, 11, 100, 10, { params: p }), true);
  assert.equal(K.beats(105, 3, 100, 11, { params: p }), false);
  assert.equal(K.beats(105, 4, 100, 11, { params: p }), false);
  assert.equal(K.beats(105, 10, 100, 11, { params: p }), true);
  assert.equal(K.beats(100, 13, 105, 10, { params: p }), false);
  assert.equal(K.beats(95, 16, 105, 10, { params: p }), false);
  assert.equal(K.beats(105, 5, 100, 5, { params: { carry: CARRY([0, 0, 0]) }, bandLow: 6 }), false, "a heavier set below the band floor is not progress");
  const seqs = [[100, 10], [100, 11], [105, 3], [105, 4], [105, 10], [100, 13], [95, 16]];
  const st = S({ exercises: [X("lift", "Lift", "barbell")], workouts: seqs.map(([l, r], i) => W(day(40 - i * 4), [E("lift", [[l, r]])])) });
  const a = K._internal.analyzeLift(st, "lift", { ...K.personalParams(st, "lift"), carry: p.carry, band: null });
  assert.deepEqual(a.events.map((e) => `${e.load}x${e.reps}`), ["100x11", "105x10"]);
});

test("example 1: Beat last time, N = last total over slotted rows + 1, wording exact", () => {
  const st = benchState();
  const plan = K.planFor(st, "bench", { templateId: "ua", today: TODAY, position: 0, sets: 3, step: 5 });
  assert.equal(plan.comparable, true);
  assert.deepEqual(plan.placeholders.map((p) => `${p.load}x${p.reps}`), ["185x9", "185x7", "185x6"]);
  assert.equal(plan.goal.type, "beat");
  assert.equal(plan.goal.n, 23);
  assert.equal(plan.goal.text, "Beat last time: 23 total reps");
  const d = C.startWorkout(st, { templateId: "ua", now: NOW });
  const v = C.viewDraft(d).exercises[0];
  assert.equal(v.goal.text, "Beat last time: 23 total reps");
  assert.deepEqual(phs(v), ["185x9", "185x7", "185x6"]);
});

test("example 2: re-anchoring moves only the next untouched slotted row", () => {
  const st = benchState();
  let d = C.startWorkout(st, { templateId: "ua", now: NOW });
  const ids = d.exercises[0].rows.map((r) => r.id);
  d = C.patchSet(d, ids[0], "reps", "7");
  d = C.completeSet(d, ids[0], { now: NOW + 1000 });
  let v = C.viewDraft(d).exercises[0];
  assert.equal(ph(v, 1).reps, 6);
  assert.equal(v.rows[1].moved, true);
  assert.equal(ph(v, 2).reps, 6, "set 3 keeps its expected reps");
  d = C.completeSet(d, ids[1], { now: NOW + 2000 }); // accepts 6
  v = C.viewDraft(d).exercises[0];
  assert.equal(d.exercises[0].rows[1].reps, "6");
  assert.equal(d.exercises[0].rows[1].provenance, "accepted");
  assert.equal(ph(v, 2).reps, 6, "round(6 + (6 - 7) / 2) = round(5.5) = 6");
  let d2 = C.startWorkout(st, { templateId: "ua", now: NOW });
  const id2 = d2.exercises[0].rows.map((r) => r.id);
  d2 = C.patchSet(d2, id2[0], "reps", "10");
  d2 = C.completeSet(d2, id2[0], { now: NOW + 1000 });
  assert.equal(ph(C.viewDraft(d2).exercises[0], 1).reps, 8, "round(7 + 0.5) = 8");
});

test("example 3: an entry above the band asks 'Check this entry' and moves nothing until confirmed or corrected", () => {
  const st = benchState();
  let d = C.startWorkout(st, { templateId: "ua", now: NOW });
  const ids = d.exercises[0].rows.map((r) => r.id);
  d = C.patchSet(d, ids[0], "reps", "80");
  d = C.completeSet(d, ids[0], { now: NOW + 1000 });
  let v = C.viewDraft(d).exercises[0];
  assert.equal(v.rows[0].check, true);
  assert.equal(ph(v, 1).reps, 7);
  assert.equal(ph(v, 2).reps, 6);
  const confirmed = C.confirmEntry(d, ids[0]);
  v = C.viewDraft(confirmed).exercises[0];
  assert.equal(v.rows[0].check, false);
  assert.equal(ph(v, 1).reps, 10, "confirmed: 7 + capped 3");
  const corrected = C.patchSet(d, ids[0], "reps", "8");
  v = C.viewDraft(corrected).exercises[0];
  assert.equal(v.rows[0].check, false);
  assert.equal(ph(v, 1).reps, 7, "round(7 + (8 - 9) / 2) = round(6.5) = 7");
});

test("example 4: fewer sets planned than last time -> Match last time, rows hold slots 1-2", () => {
  const st = benchState({ sets: 2 });
  const d = C.startWorkout(st, { templateId: "ua", now: NOW });
  assert.deepEqual(d.exercises[0].rows.map((r) => r.slot), [0, 1]);
  const v = C.viewDraft(d).exercises[0];
  assert.equal(v.goal.type, "match");
  assert.equal(v.goal.text, "Match last time");
  assert.equal(v.goal.sub, "2 sets planned, 3 last time.");
});

test("example 5: an added set has no slot, takes relativeDrop, and stays outside the Beat goal", () => {
  const st = benchState({ sets: 4 });
  const d = C.startWorkout(st, { templateId: "ua", now: NOW, paramsOverride: { bench: { relDrop: { 3: 0.8 } } } });
  const rows = d.exercises[0].rows;
  assert.deepEqual(rows.map((r) => r.slot), [0, 1, 2, null]);
  const v = C.viewDraft(d).exercises[0];
  assert.equal(v.goal.text, "Beat last time: 23 total reps");
  assert.equal(ph(v, 3).reps, 5, "round(6 x 0.8)");
  assert.equal(v.rows[3].expected, null, "unscored");
});

test("example 5a: deleting an untouched row after completing another frees only that slot", () => {
  const st = benchState();
  let d = C.startWorkout(st, { templateId: "ua", now: NOW });
  const ids = d.exercises[0].rows.map((r) => r.id);
  d = C.patchSet(d, ids[1], "reps", "7");
  d = C.completeSet(d, ids[1], { now: NOW + 1000 });
  d = C.deleteSet(d, ids[0]);
  const rows = d.exercises[0].rows;
  assert.deepEqual(rows.map((r) => r.slot), [1, 2]);
  const v = C.viewDraft(d).exercises[0];
  assert.equal(v.rows[0].number, 1, "display renumbers");
  assert.equal(v.rows[0].expected, 7, "on target, not 2 below");
  assert.deepEqual(v.totals, { actual: 7, expected: 7 });
  assert.equal(v.goal.type, "match");
});

test("example 5b: a raise that lands on its expected reps is not 'down'", () => {
  const ex = [X("lift", "Machine Press", "machine")];
  const st = S({ exercises: ex, templates: [T("t", "T", [["lift", 2, { step: 5 }]])], workouts: [W(day(5), [E("lift", sets(100, [10, 8]))], { templateId: "t" })] });
  let d = C.startWorkout(st, { templateId: "t", now: NOW, paramsOverride: { lift: { carry: CARRY([-1, -1, -3]) } } });
  const ids = d.exercises[0].rows.map((r) => r.id);
  d = C.patchSet(d, ids[0], "load", "105");
  assert.equal(ph(C.viewDraft(d).exercises[0], 1).reps, 7);
  d = C.patchSet(d, ids[0], "reps", "9");
  d = C.completeSet(d, ids[0], { now: NOW + 1000 });
  d = C.completeSet(d, ids[1], { now: NOW + 2000 });
  const v = C.viewDraft(d).exercises[0];
  assert.equal(d.exercises[0].rows[1].load, "105");
  assert.deepEqual(v.totals, { actual: 16, expected: 16 });
});

test("example 6: add weight by R1; Apply gives carry placeholders and 'Hold the new weight'", () => {
  const ex = [X("row", "Bent Over Row (Barbell)", "barbell")];
  const ws = [W(day(12), [E("row", sets(175, [10, 8, 7]))], { templateId: "t" }), W(day(6), [E("row", sets(185, [9, 7, 6]))], { templateId: "t" })];
  const st = S({ exercises: ex, workouts: ws, templates: [T("t", "Upper A", [["row", 3, { band: [6, 10], step: 10 }]])] });
  let d = C.startWorkout(st, { templateId: "t", now: NOW, paramsOverride: { row: { carry: CARRY([-1, -1, -3]) } } });
  let v = C.viewDraft(d).exercises[0];
  assert.equal(v.addWeight.state, "offered");
  assert.equal(v.addWeight.text, "Add weight: 185 → 195, +5 a side");
  assert.equal(d.exercises[0].plan.addWeight.rule, "R1");
  d = C.applyAddWeight(d, d.exercises[0].id);
  const once = d;
  d = C.applyAddWeight(d, d.exercises[0].id);
  assert.equal(d, once, "applying twice is a no-op");
  v = C.viewDraft(d).exercises[0];
  assert.deepEqual(phs(v), ["195x8", "195x6", "195x5"]);
  assert.equal(v.goal.text, "Hold the new weight: 7 reps on set 1");
  assert.equal(v.addWeight.state, "applied");
  // Undo restores rows still untouched; a completed row keeps its issued target
  d = C.completeSet(d, d.exercises[0].rows[0].id, { now: NOW + 1000 });
  d = C.undoOverride(d, d.exercises[0].id, v.addWeight.overrideId);
  const rows = d.exercises[0].rows;
  assert.deepEqual(rows[0].issued, { load: 195, reps: 8 });
  assert.equal(rows[0].load, "195");
  assert.deepEqual(rows[1].issued, { load: 185, reps: 7 });
  assert.equal(C.viewDraft(d).exercises[0].addWeight.state, "offered");
});

test("add weight: once per load run, never after RPE 10, never on a coarse step", () => {
  const ex = [X("row", "Bent Over Row (Barbell)", "barbell")];
  const tpl = [T("t", "Upper A", [["row", 3, { band: [6, 10], step: 10 }]])];
  const base = [W(day(18), [E("row", sets(175, [10, 8, 7]))], { templateId: "t" })];
  const offered = { kase: "beat", goal: { type: "beat", n: 23 }, lastWorkoutId: null, addWeight: { from: 185, to: 195, rule: "R1", state: "offered" }, overrides: [] };
  const shownBefore = S({ exercises: ex, templates: tpl, workouts: base.concat([W(day(12), [E("row", sets(185, [9, 7, 6]))], { templateId: "t" }), W(day(6), [E("row", sets(185, [10, 7, 6]), { coach: offered })], { templateId: "t" })]) });
  assert.equal(K.planFor(shownBefore, "row", { templateId: "t", today: TODAY, position: 0, sets: 3, step: 10 }).addWeight, null, "already shown in this run at 185");
  const rpe10 = S({ exercises: ex, templates: tpl, workouts: base.concat([W(day(6), [E("row", [[185, 9, 10], [185, 7], [185, 6]])], { templateId: "t" })]) });
  assert.equal(K.planFor(rpe10, "row", { templateId: "t", today: TODAY, position: 0, sets: 3, step: 10 }).addWeight, null, "set-1 RPE 10 blocks");
  const ok = S({ exercises: ex, templates: tpl, workouts: base.concat([W(day(6), [E("row", sets(185, [9, 7, 6]))], { templateId: "t" })]) });
  assert.ok(K.planFor(ok, "row", { templateId: "t", today: TODAY, position: 0, sets: 3, step: 10 }).addWeight);
  assert.equal(K.planFor(ok, "row", { templateId: "t", today: TODAY, position: 0, sets: 3, step: 20 }).addWeight, null, "20 lb is over 10% of 185");
});

test("example 7: coarse step -> no line, and the rep count that makes the jump survivable", () => {
  const ex = [X("fly", "Cable Crossover", "cable")];
  const ws = [W(day(12), [E("fly", sets(40, [12, 11]))], { templateId: "t" }), W(day(6), [E("fly", sets(50, [12, 11]))], { templateId: "t" })];
  const st = S({ exercises: ex, workouts: ws, templates: [T("t", "T", [["fly", 2, { band: [8, 12], step: 10 }]])] });
  const plan = K.planFor(st, "fly", { templateId: "t", today: TODAY, position: 0, sets: 2, step: 10, params: { carry: CARRY([-1, -1, -3]), band: [8, 12] } });
  assert.equal(plan.addWeight, null);
  assert.equal(plan.coarse.to, 60);
  assert.equal(plan.coarse.reps, 11);
  assert.equal(plan.coarse.text, "Jump to 60 when set 1 reaches 11");
});

test("example 8: his own load in set 1 before any set is done; untouched rows follow; one Undo", () => {
  const st = benchState();
  let d = C.startWorkout(st, { templateId: "ua", now: NOW, paramsOverride: benchParams([-1, -1, -3]) });
  const exId = d.exercises[0].id, ids = d.exercises[0].rows.map((r) => r.id);
  d = C.patchSet(d, ids[0], "load", "205");
  let v = C.viewDraft(d).exercises[0];
  assert.deepEqual(phs(v), ["205x6", "205x4", "205x3"]);
  assert.equal(v.goal.text, "At 205: about 6 reps on set 1");
  assert.equal(d.exercises[0].overrides.length, 1);
  d = C.patchSet(d, ids[0], "load", "2055".slice(0, 3)); // retyping keeps a single override
  assert.equal(d.exercises[0].overrides.length, 1);
  d = C.undoOverride(d, exId, v.goal.undo);
  v = C.viewDraft(d).exercises[0];
  assert.deepEqual(phs(v), ["185x9", "185x7", "185x6"]);
  assert.equal(d.exercises[0].rows[0].load, "");
  assert.equal(v.goal.text, "Beat last time: 23 total reps");
  // typed later, or in another row: that row only
  let d2 = C.startWorkout(st, { templateId: "ua", now: NOW, paramsOverride: benchParams([-1, -1, -3]) });
  const i2 = d2.exercises[0].rows.map((r) => r.id);
  d2 = C.patchSet(d2, i2[1], "load", "205");
  v = C.viewDraft(d2).exercises[0];
  assert.deepEqual(phs(v), ["185x9", "205x4", "185x6"]);
  assert.equal(v.goal.text, "Beat last time: 23 total reps");
  assert.equal(d2.exercises[0].overrides.length, 0);
  let d3 = C.startWorkout(st, { templateId: "ua", now: NOW, paramsOverride: benchParams([-1, -1, -3]) });
  const i3 = d3.exercises[0].rows.map((r) => r.id);
  d3 = C.completeSet(d3, i3[1], { now: NOW + 1000 });
  d3 = C.patchSet(d3, i3[0], "load", "205");
  assert.equal(d3.exercises[0].overrides.length, 0, "after a set is done, set 1's load is that row only");
  // over 20%: a new range
  let d4 = C.startWorkout(st, { templateId: "ua", now: NOW, paramsOverride: benchParams([-1, -1, -3]) });
  d4 = C.patchSet(d4, d4.exercises[0].rows[0].id, "load", "235");
  assert.equal(C.viewDraft(d4).exercises[0].goal.text, "New range: logging a baseline");
});

test("example 10: a return after a 9-day gap -> Match, no line, not counted toward status", () => {
  const ex = [X("row", "Bent Over Row (Barbell)", "barbell")];
  const tpl = [T("t", "Upper A", [["row", 3, { band: [6, 10], step: 10 }]])];
  const ws = [W(day(12), [E("row", sets(175, [10, 8, 7]))], { templateId: "t" }), W(day(6), [E("row", sets(185, [9, 7, 6]))], { templateId: "t" })];
  const st = S({ exercises: ex, templates: tpl, workouts: ws });
  assert.equal(K.isReturnToday(st, "row", TODAY), false);
  const later = "2026-11-23"; // 9 days after the last workout
  const plan = K.planFor(st, "row", { templateId: "t", today: later, position: 0, sets: 3, step: 10, params: { carry: CARRY([-1, -1, -3]) } });
  assert.equal(K.isReturnToday(st, "row", later), true);
  assert.equal(plan.goal.type, "match");
  assert.match(plan.reasons[0], /break/);
  assert.equal(plan.addWeight, null);
  // the return exposure, once logged, does not count toward status and is not a decline reference
  const withReturn = S({ exercises: ex, templates: tpl, workouts: ws.concat([W(later, [E("row", sets(185, [5, 5, 5]))], { templateId: "t" })]) });
  const st0 = K.liftStatus(st, "row"), st1 = K.liftStatus(withReturn, "row");
  assert.equal(st1.since, st0.since);
  assert.equal(st1.lastTwoBelow, false);
});

test("example 10a: a return blocks add weight; the line can come back at the next comparable exposure", () => {
  const ex = [X("row", "Bent Over Row (Barbell)", "barbell")];
  const tpl = [T("t", "Upper A", [["row", 3, { band: [6, 10], step: 10 }]])];
  const ws = [W("2026-10-30", [E("row", sets(175, [10, 8, 7]))], { templateId: "t" }), W("2026-11-05", [E("row", sets(185, [9, 7, 6]))], { templateId: "t" })];
  const p = { carry: CARRY([-1, -1, -3]) };
  const st = S({ exercises: ex, templates: tpl, workouts: ws });
  const back = K.planFor(st, "row", { templateId: "t", today: "2026-11-14", position: 0, sets: 3, step: 10, params: p });
  assert.equal(back.goal.type, "match");
  assert.equal(back.addWeight, null);
  const st2 = S({ exercises: ex, templates: tpl, workouts: ws.concat([W("2026-11-14", [E("row", sets(185, [10, 8, 7]))], { templateId: "t" })]) });
  const next = K.planFor(st2, "row", { templateId: "t", today: "2026-11-20", position: 0, sets: 3, step: 10, params: p });
  assert.equal(next.comparable, true);
  assert.ok(next.addWeight, "set 1 reached the top of the band (10) at 185 for the first time");
  assert.equal(next.addWeight.rule, "R2");
});

test("comparability: stale, equipment tag, order and superset", () => {
  const st = benchState();
  const stale = K.planFor(st, "bench", { templateId: "ua", today: M.addDays(TODAY, 10), position: 0, sets: 3 });
  assert.equal(stale.goal.type, "match");
  const tag = K.planFor(st, "bench", { templateId: "ua", today: TODAY, position: 0, sets: 3, tag: "Rack 2" });
  assert.equal(tag.goal.text, "Match last time");
  assert.match(tag.reasons[0], /Rack 2/);
  const late = K.planFor(st, "bench", { templateId: "ua", today: TODAY, position: 2, sets: 3 });
  assert.equal(late.comparable, false);
  assert.match(late.reasons[0], /2 places later/);
  const oneLater = K.planFor(st, "bench", { templateId: "ua", today: TODAY, position: 1, sets: 3 });
  assert.equal(oneLater.comparable, true, "one place later is tolerated");
  const ss = K.planFor(st, "bench", { templateId: "ua", today: TODAY, position: 0, sets: 3, superset: true });
  assert.equal(ss.comparable, false);
});

test("example 11a (order, in the workout): moved 2 places later with nothing done -> Match; once a set is done the goal type is fixed", () => {
  const ex = [X("a", "A Press", "barbell"), X("b", "B Row", "barbell"), X("c", "C Squat", "barbell")];
  const tpl = T("t", "T", [["a", 2], ["b", 2], ["c", 2]]);
  const ws = [W(day(6), [E("a", sets(100, [8, 8])), E("b", sets(100, [8, 8])), E("c", sets(100, [8, 8]))], { templateId: "t" })];
  const st = S({ exercises: ex, templates: [tpl], workouts: ws });
  let d = C.startWorkout(st, { templateId: "t", now: NOW });
  const aId = d.exercises[0].id;
  const moved = C.moveExercise(d, aId, 2);
  const va = C.viewDraft(moved).exercises.find((e) => e.id === aId);
  assert.equal(va.goal.text, "Match last time");
  assert.match(va.goal.sub, /2 places later/);
  d = C.completeSet(d, d.exercises[0].rows[0].id, { now: NOW + 1000 });
  const movedAfter = C.moveExercise(d, aId, 2);
  assert.equal(C.viewDraft(movedAfter).exercises.find((e) => e.id === aId).goal.type, "beat");
});

test("statuses: Progressing < 3, Holding 3-5, Stalled >= 6, New with only a baseline", () => {
  const ex = [X("l", "Lift", "barbell")];
  const mk = (reps) => S({ exercises: ex, workouts: reps.map((r, i) => W(day(60 - i * 4), [E("l", [[100, r]])])) });
  assert.equal(K.liftStatus(mk([]), "l").status, "new");
  assert.equal(K.liftStatus(mk([8]), "l").status, "new");
  assert.equal(K.liftStatus(mk([8, 9]), "l").status, "progressing");
  assert.equal(K.liftStatus(mk([8, 9, 8, 8]), "l").status, "progressing");
  assert.equal(K.liftStatus(mk([8, 9, 8, 8, 8]), "l").status, "holding");
  assert.equal(K.liftStatus(mk([8, 9, 8, 8, 8, 8, 8]), "l").observation, "Holding — no new best in 5 sessions");
  const stalled = K.liftStatus(mk([8, 9, 8, 8, 8, 8, 8, 8]), "l");
  assert.equal(stalled.status, "stalled");
  assert.equal(stalled.observation, "No new best in 6 sessions");
  assert.equal(stalled.best.reps, 9);
});

test("D-033: deload prescriptions by type, half the sets kept, rounded to the load step", () => {
  assert.deepEqual(K.deloadPlanFor({ name: "Bench Press (Barbell)", equipment: "barbell" }, 3).keep, 2);
  assert.equal(K.deloadPlanFor({ name: "Bench Press (Barbell)", equipment: "barbell" }, 4).keep, 2);
  assert.equal(K.deloadPlanFor({ name: "Bench Press (Barbell)", equipment: "barbell" }, 1).keep, 1);
  const comp = K.deloadPlanFor({ name: "Bench Press (Barbell)", equipment: "barbell" }, 3);
  assert.equal(comp.type, "compound");
  assert.deepEqual(K.deloadTarget(comp, { load: 185, reps: 7 }, { load: 185, reps: 9 }, { step: 5 }), { load: 185, reps: 6 }, "every kept set aims at set 1's reps minus 3");
  const iso = K.deloadPlanFor({ name: "Triceps Pushdown (Cable - Straight Bar)", equipment: "cable" }, 3);
  assert.equal(iso.type, "isolation");
  const p = { carry: CARRY([-1, -1, -3], [1, 2, 3]) };
  assert.deepEqual(K.deloadTarget(iso, { load: 50, reps: 12 }, { load: 50, reps: 12 }, { step: 5, params: p }), { load: 45, reps: 12 });
  assert.deepEqual(K.deloadTarget(iso, { load: 50, reps: 12 }, { load: 50, reps: 12 }, { step: 4, params: p }), { load: 44, reps: 13 }, "rounded down to the step (44 is 12% lighter: carry +3, then 2 short)");
  assert.deepEqual(K.deloadTarget(iso, { load: 47.5, reps: 12 }, { load: 47.5, reps: 12 }, { step: 5, params: p }), { load: 40, reps: 13 }, "floor(42.75 / 5) x 5 = 40, a 10-20% drop carries +3");
  assert.deepEqual(K.deloadTarget(iso, { load: 5, reps: 12 }, { load: 5, reps: 12 }, { step: 5, params: p }), { load: 5, reps: 10 }, "no lighter step available: keep the load");
  const bw = K.deloadPlanFor({ name: "Pull Up", equipment: "bodyweight" }, 3);
  assert.equal(bw.type, "bodyweight");
  assert.deepEqual(K.deloadTarget(bw, { load: 0, reps: 8 }, { load: 0, reps: 8 }, { step: 0 }), { load: 0, reps: 5 });
});

test("D-033 in the workout: deload targets, optional sets, no goal or line, works with the coach off", () => {
  const st = benchState();
  for (const coachOn of [true, false]) {
    let d = C.startWorkout(st, { templateId: "ua", now: NOW });
    d = C.setCoach(d, coachOn);
    d = C.setExerciseDeload(d, d.exercises[0].id, true);
    const v = C.viewDraft(d).exercises[0];
    assert.deepEqual(phs(v), ["185x6", "185x6", "185x6"]);
    assert.deepEqual(v.rows.map((r) => r.optional), [false, false, true]);
    assert.equal(v.goal.text, "Deload · compound: 2 of 3 sets");
    assert.equal(v.addWeight, null);
  }
});

test("deload exposures leave every comparison, record and trend", () => {
  const st = benchState();
  let d = C.startWorkout(st, { templateId: "ua", now: NOW });
  d = C.setSessionDeload(d, true);
  for (const r of d.exercises[0].rows) d = C.completeSet(d, r.id, { now: NOW + 1000 });
  const fin = C.finishWorkout(st, d, NOW + 3600000);
  assert.equal(fin.workout.deload, true);
  assert.equal(fin.workout.exercises[0].deload, true);
  assert.equal(H.exposures(fin.state, "bench").length, 3);
  assert.equal(H.lastTime(fin.state, "bench", { templateId: "ua", today: M.addDays(TODAY, 2) }).workoutId, st.workouts[2].id);
  assert.deepEqual(K.liftStatus(fin.state, "bench").since, K.liftStatus(st, "bench").since);
  assert.equal(fin.summary.headline, "Deload session logged");
  assert.equal(H.prs(fin.state, fin.workout).length, 0);
});

function stalledSlipping(extra = {}) {
  // squat: best 225 x 9 early, then 6 sessions without a new best, last 2 below it
  const reps = [8, 9, 8, 9, 8, 9, 8, 7, 7];
  const ws = reps.map((r, i) => W(day(45 - i * 5), [E("sq", sets(225, [r, r - 1]))], { templateId: "la" }));
  return S({ exercises: [X("sq", "Squat (Barbell)", "barbell")], templates: [T("la", "Lower A", [["sq", 3, { band: [6, 10], step: 10 }]])], workouts: ws.concat(extra.more || []), coach: extra.coach !== false, coachState: extra.coachState });
}

test("D-033 reactive suggestion: Stalled and the last 2 below the best -> 'consider a deload'; Apply plans it; Finish consumes it", () => {
  const st = stalledSlipping();
  const status = K.liftStatus(st, "sq");
  assert.equal(status.status, "stalled");
  assert.equal(status.lastTwoBelow, true);
  const list = K.notices(st, TODAY);
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, "deloadLift");
  assert.equal(list[0].title, "Squat (Barbell): consider a deload");
  let s2 = C.applyNotice(st, list[0], { now: NOW });
  assert.equal(s2.coach.deloadNext.sq, true);
  assert.equal(K.notices(s2, TODAY)[0].state, "applied");
  assert.equal(C.undoNotice(s2, list[0], { now: NOW }).coach.deloadNext.sq, undefined);
  let d = C.startWorkout(s2, { templateId: "la", now: NOW });
  assert.equal(d.exercises[0].deload, true);
  assert.equal(d.exercises[0].deloadPlanned, true);
  for (const r of d.exercises[0].rows) d = C.completeSet(d, r.id, { now: NOW + 1000 });
  const fin = C.finishWorkout(s2, d, NOW + 3600000);
  assert.equal(fin.state.coach.deloadNext.sq, undefined);
  assert.equal(K.notices(fin.state, M.addDays(TODAY, 1)).length, 0, "used up, and never right after a deload");
});

test("D-033: no suggestion on a return, a layoff, a deload exposure, or with the coach off", () => {
  assert.equal(K.notices(stalledSlipping({ coach: false }), TODAY).length, 0);
  assert.equal(K.notices(stalledSlipping(), M.addDays(TODAY, 9)).length, 0, "a layoff in progress");
  const ret = (() => {
    const reps = [8, 9, 8, 9, 8, 9, 8, 8, 7, 7];
    const dates = [80, 75, 70, 65, 60, 55, 50, 45, 30, 25].map(day); // 15-day gap before the last two
    return S({ exercises: [X("sq", "Squat (Barbell)", "barbell")], templates: [T("la", "Lower A", [["sq", 3, { step: 10 }]])], workouts: reps.map((r, i) => W(dates[i], [E("sq", sets(225, [r]))], { templateId: "la" })) });
  })();
  assert.equal(K.liftStatus(ret, "sq").lastTwoBelow, false, "a return exposure is not a decline reference");
  assert.ok(!K.notices(ret, M.addDays(day(25), 2)).some((n) => n.kind === "deloadLift"));
  const afterDeload = stalledSlipping({ more: [W(day(2), [E("sq", sets(225, [5, 5]), { deload: true })], { templateId: "la" })] });
  assert.equal(K.notices(afterDeload, TODAY).length, 0, "right after a deload of the lift");
});

test("Stalled: push the load -> Apply plans the next step at the next start, and Finish consumes it", () => {
  // stalled but not slipping (last two not both below the best)
  const reps = [8, 9, 8, 9, 8, 9, 8, 9];
  const ws = reps.map((r, i) => W(day(44 - i * 6), [E("b", sets(185, [r, r - 2]))], { templateId: "t" }));
  const st = S({ exercises: [X("b", "Bench Press (Barbell)", "barbell")], templates: [T("t", "Upper A", [["b", 2, { band: [6, 10], step: 5 }]])], workouts: ws });
  const n = K.notices(st, TODAY);
  assert.equal(n.length, 1);
  assert.equal(n[0].kind, "pushLoad");
  assert.equal(n[0].title, "Bench Press (Barbell): no new best in 6 sessions");
  const s2 = C.applyNotice(st, n[0], { now: NOW });
  let d = C.startWorkout(s2, { templateId: "t", now: NOW, paramsOverride: { b: { carry: CARRY([-1, -1, -3]) } } });
  const v = C.viewDraft(d).exercises[0];
  assert.equal(v.addWeight.state, "applied");
  assert.equal(ph(v, 0).load, 190);
  assert.equal(v.goal.type, "hold");
  for (const r of d.exercises[0].rows) d = C.completeSet(d, r.id, { now: NOW + 1000 });
  const fin = C.finishWorkout(s2, d, NOW + 3600000);
  assert.ok(fin.state.coach.notices.find((x) => x.key === n[0].key).consumedAt);
  const dismissed = C.dismissNotice(st, n[0], { now: NOW });
  assert.equal(K.notices(dismissed, TODAY)[0].state, "dismissed");
  assert.equal(K.notices(dismissed, M.addDays(TODAY, 1)).length, 0, "a dismissal stays out of the list after its day");
});

test("light-week reminder (planned deload): 10 weeks since a break, never within 21 days of one; Apply makes a 7-day deload week", () => {
  const ex = [X("a", "A Press", "barbell")];
  const tpl = [T("t", "T", [["a", 2]])];
  const mk = (weeks) => { const ws = []; for (let i = weeks * 7; i >= 1; i -= 3) ws.push(W(day(i), [E("a", sets(100, [8 + (i % 2), 8]))], { templateId: "t" })); return S({ exercises: ex, templates: tpl, workouts: ws }); };
  assert.equal(K.notices(mk(9), TODAY).filter((n) => n.kind === "lightWeek").length, 0);
  const st = mk(11);
  const lw = K.notices(st, TODAY).find((n) => n.kind === "lightWeek");
  assert.ok(lw);
  assert.match(lw.title, /weeks since a lighter week/);
  const s2 = C.applyNotice(st, lw, { now: NOW });
  assert.equal(s2.coach.deloadWeekUntil, M.addDays(TODAY, 6));
  const d = C.startWorkout(s2, { templateId: "t", now: NOW + 2 * 864e5 });
  assert.equal(d.deload, true);
  assert.ok(d.exercises.every((e) => e.deload));
  assert.equal(C.startWorkout(s2, { templateId: "t", now: NOW + 7 * 864e5 }).deload, false, "the week ends");
  assert.equal(C.undoNotice(s2, lw, { now: NOW }).coach.deloadWeekUntil, null);
  // a deload-marked session 2 weeks ago is a break: quiet
  const recent = S({ exercises: ex, templates: tpl, workouts: st.workouts.concat([W(day(14), [E("a", sets(100, [5]))], { templateId: "t", deload: true })]) });
  assert.equal(K.notices(recent, TODAY).filter((n) => n.kind === "lightWeek").length, 0);
});

test("notices: at most 3, most severe and longest stall first, and none while the coach is off", () => {
  const exs = [], ws = [], tex = [];
  ["a", "b", "c", "d"].forEach((id, k) => { exs.push(X(id, `Lift ${id}`, "barbell")); tex.push([id, 2, { step: 5 }]); });
  const reps = [8, 9, 8, 9, 8, 9, 8, 9, 8, 9];
  reps.forEach((r, i) => ws.push(W(day(50 - i * 5), ["a", "b", "c", "d"].slice(0, 2 + (i >= 2 ? 2 : 0)).map((id) => E(id, sets(185, [r, 7]))), { templateId: "t" })));
  const st = S({ exercises: exs, templates: [T("t", "T", tex)], workouts: ws });
  const list = K.notices(st, TODAY);
  assert.equal(list.length, 3);
  assert.ok(list[0].since >= list[2].since);
  assert.equal(K.notices({ ...st, settings: { ...st.settings, coach: false } }, TODAY).length, 0);
});

test("coach pick: templates never done come first, then the least recently done; weekday only adds to the reason", () => {
  const ex = [X("a", "A", "barbell")];
  const tpls = [T("ua", "Upper A", [["a", 1]]), T("la", "Lower A", [["a", 1]]), T("ub", "Upper B", [["a", 1]])];
  const ws = [W(day(14), [E("a", [[1, 1]])], { templateId: "la" }), W(day(7), [E("a", [[1, 1]])], { templateId: "la" }), W(day(3), [E("a", [[1, 1]])], { templateId: "ua" }), W(day(2), [E("a", [[1, 1]])], { templateId: "ub" })];
  const st = S({ exercises: ex, templates: tpls, workouts: ws });
  const pick = K.recommendTemplate(st, TODAY);
  assert.equal(pick.templateId, "la");
  assert.deepEqual(pick.cycle, ["la", "ua", "ub"]);
  assert.equal(pick.weekdayTemplateId, "la");
  assert.equal(pick.why, "Coach pick: next in your cycle (Lower A → Upper A → Upper B), and your usual Friday.");
  const withNew = { ...st, templates: st.templates.concat([T("arms", "Arms", [["a", 1]])]) };
  const p2 = K.recommendTemplate(withNew, TODAY);
  assert.equal(p2.templateId, "arms");
  assert.equal(p2.never, true);
  // a Strong import with no templateId matches its template by name
  const byName = { ...st, workouts: st.workouts.concat([W(day(1), [E("a", [[1, 1]])], { name: "lower a", templateId: null })]).sort(M.compareWorkouts) };
  assert.equal(K.recommendTemplate(byName, TODAY).templateId, "ua");
});

test("routine-day rule: on more than one routine day, last time is today's routine day if at most 21 days old", () => {
  const ex = [X("a", "A", "barbell")];
  const tpls = [T("ua", "Upper A", [["a", 1]]), T("ub", "Upper B", [["a", 1]])];
  const ws = [W(day(10), [E("a", [[100, 8]])], { templateId: "ua" }), W(day(3), [E("a", [[90, 12]])], { templateId: "ub" })];
  const st = S({ exercises: ex, templates: tpls, workouts: ws });
  assert.equal(K.planFor(st, "a", { templateId: "ua", today: TODAY, position: 0, sets: 1 }).last.sets[0].load, 100);
  assert.equal(K.planFor(st, "a", { templateId: "ub", today: TODAY, position: 0, sets: 1 }).last.sets[0].load, 90);
  const old = S({ exercises: ex, templates: tpls, workouts: [W(day(25), [E("a", [[100, 8]])], { templateId: "ua" }), W(day(3), [E("a", [[90, 12]])], { templateId: "ub" })] });
  assert.equal(K.planFor(old, "a", { templateId: "ua", today: TODAY, position: 0, sets: 1 }).last.sets[0].load, 90);
});

test("coach Off: untouched rows return to last time's numbers except rows under a tapped Apply; goals hide", () => {
  const ex = [X("row", "Bent Over Row (Barbell)", "barbell"), X("bench", "Bench Press (Barbell)", "barbell")];
  const ws = [W(day(12), [E("row", sets(175, [10, 8, 7])), E("bench", sets(185, [9, 7, 6]))], { templateId: "t" }), W(day(6), [E("row", sets(185, [9, 7, 6])), E("bench", sets(185, [9, 7, 6]))], { templateId: "t" })];
  const st = S({ exercises: ex, workouts: ws, templates: [T("t", "Upper A", [["row", 3, { band: [6, 10], step: 10 }], ["bench", 3, { band: [6, 10], step: 5 }]])] });
  let d = C.startWorkout(st, { templateId: "t", now: NOW, paramsOverride: { row: { carry: CARRY([-1, -1, -3]) } } });
  d = C.applyAddWeight(d, d.exercises[0].id);
  const b = d.exercises[1].rows.map((r) => r.id);
  d = C.patchSet(d, b[0], "reps", "7");
  d = C.completeSet(d, b[0], { now: NOW + 1000 });
  assert.equal(ph(C.viewDraft(d).exercises[1], 1).reps, 6, "re-anchored while on");
  const off = C.setCoach(d, false);
  const v = C.viewDraft(off);
  assert.deepEqual(phs(v.exercises[0]), ["195x8", "195x6", "195x5"], "Apply stays");
  assert.deepEqual(phs(v.exercises[1]).slice(1), ["185x7", "185x6"], "re-anchoring undone");
  assert.equal(off.exercises[1].rows[0].reps, "7", "completed rows untouched");
  assert.equal(v.exercises[0].goal, null);
  assert.equal(v.exercises[0].addWeight, null);
  assert.deepEqual(phs(C.viewDraft(C.setCoach(off, true)).exercises[1]).slice(1), ["185x6", "185x6"], "on again: re-derived");
});

test("warm-up/drop -> working takes the lowest free slot only if every row above is untouched", () => {
  const st = benchState();
  let d = C.startWorkout(st, { templateId: "ua", now: NOW });
  const ids = d.exercises[0].rows.map((r) => r.id);
  d = C.setType(d, ids[0], "W");
  assert.equal(d.exercises[0].rows[0].slot, null, "slot 0 freed");
  assert.equal(C.viewDraft(d).exercises[0].goal.type, "match", "fewer slots held than last time");
  d = C.setType(d, ids[0], "N");
  assert.equal(d.exercises[0].rows[0].slot, 0, "takes the lowest free slot back");
  assert.equal(C.viewDraft(d).exercises[0].goal.type, "beat");
  let d2 = C.startWorkout(st, { templateId: "ua", now: NOW });
  const i2 = d2.exercises[0].rows.map((r) => r.id);
  d2 = C.setType(d2, i2[2], "D");
  d2 = C.completeSet(d2, i2[0], { now: NOW + 1000 });
  d2 = C.setType(d2, i2[2], "N");
  const row = d2.exercises[0].rows[2];
  assert.equal(row.slot, null);
  assert.equal(row.unscored, true);
  assert.equal(C.viewDraft(d2).exercises[0].rows[2].note, "not compared: added after you started");
});

test("reload: the derived draft equals the pre-reload one byte for byte", () => {
  const st = benchState();
  let d = C.startWorkout(st, { templateId: "ua", now: NOW, paramsOverride: benchParams([-1, -1, -3]) });
  const ids = d.exercises[0].rows.map((r) => r.id);
  d = C.patchSet(d, ids[0], "load", "205");
  d = C.patchSet(d, ids[0], "reps", "7");
  d = C.completeSet(d, ids[0], { now: NOW + 1000 });
  const reloaded = JSON.parse(JSON.stringify(d));
  assert.equal(JSON.stringify(C.viewDraft(reloaded)), JSON.stringify(C.viewDraft(d)));
});

test("determinism: shuffling the arrival order of the same completed facts gives an identical derived draft", () => {
  const ex = [X("a", "A Press", "barbell"), X("b", "B Row", "barbell")];
  const ws = [W(day(6), [E("a", sets(100, [10, 8, 7])), E("b", sets(150, [9, 8, 8]))], { templateId: "t" })];
  const st = S({ exercises: ex, workouts: ws, templates: [T("t", "T", [["a", 3, { step: 5 }], ["b", 3, { step: 5 }]])] });
  const params = { a: { carry: CARRY([-1, -1, -3]) }, b: { carry: CARRY([-1, -1, -3]) } };
  const base = C.startWorkout(st, { templateId: "t", now: NOW, paramsOverride: params });
  const A = base.exercises[0].rows.map((r) => r.id), B = base.exercises[1].rows.map((r) => r.id);
  // per-exercise streams (order within an exercise is the fact); their interleaving and field order are arrival noise
  const streamA = [[(d) => C.patchSet(d, A[0], "reps", "8")], [(d) => C.completeSet(d, A[0], { now: NOW + 1 })], [(d) => C.patchSet(d, A[2], "rpe", "8")], [(d) => C.completeSet(d, A[1], { now: NOW + 2 })]];
  const streamB = [[(d) => C.patchSet(d, B[0], "load", "155")], [(d) => C.patchSet(d, B[0], "reps", "9")], [(d) => C.completeSet(d, B[0], { now: NOW + 3 })], [(d) => C.patchSet(d, B[2], "reps", "7")]];
  let rnd = 7;
  const random = () => { rnd = (rnd * 1103515245 + 12345) % 2147483648; return rnd / 2147483648; };
  const strip = (d) => JSON.stringify({ view: C.viewDraft(d), facts: d.exercises.map((e) => e.rows.map((r) => ({ load: r.load, reps: r.reps, rpe: r.rpe, done: r.done, slot: r.slot, issued: r.issued, provenance: r.provenance }))) });
  let reference = null;
  for (let trial = 0; trial < 25; trial++) {
    const a = streamA.slice(), b = streamB.slice();
    let d = base;
    while (a.length || b.length) {
      const pickA = b.length === 0 || (a.length && random() < 0.5);
      d = (pickA ? a.shift() : b.shift())[0](d);
    }
    const s = strip(d);
    if (reference === null) reference = s; else assert.equal(s, reference, `trial ${trial}`);
  }
  // and typed fields arriving in either order on one row give the same fact
  const x1 = C.patchSet(C.patchSet(base, B[1], "reps", "8"), B[1], "load", "150");
  const x2 = C.patchSet(C.patchSet(base, B[1], "load", "150"), B[1], "reps", "8");
  assert.equal(strip(x1), strip(x2));
});

(async () => {
  [M, C, K, H] = await Promise.all([lib("model.js"), lib("commands.js"), lib("coach.js"), lib("history.js")]);
  let passed = 0;
  const failed = [];
  for (const [name, fn] of tests) {
    try { await fn(); passed++; } catch (error) { failed.push(name); console.error(`FAIL ${name}\n${error && error.stack || error}`); }
  }
  console.log(`app coach: ${passed}/${tests.length} passed`);
  if (failed.length) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
