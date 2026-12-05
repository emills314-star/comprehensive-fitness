"use strict";

// Strong + Coach history (app/lib/history.js): exposures, last time with the routine-day rule, PRs, records,
// the Finish summary (comparison, next-time wording, headline), History cards, volume and best set.
// Deload exposures never enter a comparison, record or trend. Synthetic data only.

const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const lib = (f) => import(pathToFileURL(path.join(ROOT, "app", "lib", f)).href);
const FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "app", "core-state.json"), "utf8")).state;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const fresh = () => JSON.parse(JSON.stringify(FIXTURE));
let M, H, C;
let seq = 0;

const S = (type, load, reps, rpe = null) => ({ id: `s${++seq}`, type, load, reps, rpe, slot: null, issued: null, provenance: "imported" });
const E = (exerciseId, sets, o = {}) => ({ id: `e${++seq}`, exerciseId, name: "", deload: !!o.deload, note: "", superset: null, tag: "", sets });
const W = (date, exercises, o = {}) => ({ id: o.id || `w${++seq}`, name: o.name || "W", templateId: o.templateId ?? null, date, startedAt: `${date}T${o.time || "12:00"}:00.000Z`, finishedAt: null,
  durationSec: 3000, unit: o.unit || "lb", source: "app", externalId: null, editedAt: null, deload: !!o.deload, note: "", exercises });
const N = (load, reps) => reps.map((r) => S("N", load, r));
function state(workouts, extra = {}) {
  const s = M.emptyState();
  return { ...s, exercises: [{ id: "a", name: "Bench Press (Barbell)", equipment: "barbell", movement: null, step: null, band: null, custom: false, source: "app", archived: false },
    { id: "b", name: "Pull Up", equipment: "bodyweight", movement: null, step: null, band: null, custom: false, source: "app", archived: false },
    { id: "c", name: "Leg Press", equipment: "machine", movement: null, step: null, band: null, custom: false, source: "app", archived: false }],
  workouts: workouts.slice().sort(M.compareWorkouts), ...extra };
}

test("a lift in two entries of one workout (swapped away and back) is one exposure with both entries' sets (Terra r9)", () => {
  const st = state([W("2026-11-10", [E("a", N(195, [8])), E("c", N(80, [10])), E("a", N(205, [6]))])]);
  const ex = H.exposures(st, "a");
  assert.equal(ex.length, 1);
  assert.deepEqual(ex[0].sets.map((x) => [x.load, x.reps]), [[195, 8], [205, 6]]);
});

test("a deload entry and a normal entry of one lift in one workout: the exposure has the normal sets only, either order (Astra)", () => {
  for (const order of ["normal-first", "deload-first"]) {
    const normal = E("a", N(195, [8, 8])), light = E("a", N(135, [8]), { deload: true });
    const st = state([W("2026-11-10", order === "normal-first" ? [normal, light] : [light, normal])]);
    const ex = H.exposures(st, "a");
    assert.equal(ex.length, 1, order);
    assert.deepEqual(ex[0].sets.map((x) => x.load), [195, 195], order + ": the deload load stays out");
    assert.equal(ex[0].deload, false, order);
  }
  // With the deload first, the exposure is the normal entry whole: its id, position and note (Astra re-review).
  const lightFirst = E("a", N(135, [8]), { deload: true }); lightFirst.note = "light day";
  const real = E("a", N(195, [8, 8]));
  const st2 = state([W("2026-11-10", [E("b", N(100, [8])), lightFirst, real])]);
  const x = H.exposures(st2, "a")[0];
  assert.equal(x.entryId, real.id);
  assert.equal(x.position, 2);
  assert.equal(x.note, "");
  const both = state([W("2026-11-10", [E("a", N(135, [8]), { deload: true }), E("a", N(135, [8]), { deload: true })])]);
  assert.equal(H.exposures(both, "a").length, 0, "two deload entries stay a deload");
});

test("exposures: working sets only, newest first, deload sessions and deload exercises excluded, Strong imports included", () => {
  const ws = [
    W("2026-11-01", [E("a", [S("W", 95, 10), ...N(185, [8, 7])])]),
    W("2026-11-05", [E("a", N(185, [9, 7]))], { deload: true }),
    W("2026-11-08", [E("a", N(185, [5, 5]), { deload: true })]),
    W("2026-11-10", [E("a", [S("N", 185, 9), S("D", 135, 12), S("F", 185, 6)])])
  ];
  const ex = H.exposures(state(ws), "a");
  assert.deepEqual(ex.map((e) => e.date), ["2026-11-10", "2026-11-01"]);
  assert.deepEqual(ex[0].sets.map((s) => `${s.type}${s.load}x${s.reps}`), ["N185x9", "F185x6"], "drop sets are not working sets");
  assert.deepEqual(ex[1].warm, [{ load: 95, reps: 10, rpe: null, type: "W" }]);
  assert.equal(H.exposures(fresh(), "ex_bench").length, 8, "Strong-imported workouts count");
});

test("same-day workouts order by start time, then id", () => {
  const ws = [W("2026-11-10", [E("a", N(100, [5]))], { id: "z", time: "07:00" }), W("2026-11-10", [E("a", N(110, [5]))], { id: "y", time: "18:00" }), W("2026-11-10", [E("a", N(120, [5]))], { id: "x", time: "18:00" })];
  assert.deepEqual(H.sortedWorkouts(state(ws)).map((w) => w.id), ["z", "x", "y"]);
  assert.equal(H.lastTime(state(ws), "a", { today: "2026-11-11" }).sets[0].load, 110);
});

test("lastTime: most recent; the routine-day rule within 21 days; never a future workout", () => {
  const ws = [W("2026-11-05", [E("a", N(100, [8]))], { templateId: "ua" }), W("2026-11-12", [E("a", N(90, [12]))], { templateId: "ub" })];
  const s = state(ws);
  assert.equal(H.lastTime(s, "a", { today: "2026-11-14" }).sets[0].load, 90);
  assert.equal(H.lastTime(s, "a", { templateId: "ua", today: "2026-11-14" }).sets[0].load, 100);
  assert.equal(H.lastTime(s, "a", { templateId: "ua", today: "2026-11-14" }).ageDays, 9);
  assert.equal(H.lastTime(s, "a", { templateId: "ua", today: "2026-11-30" }).sets[0].load, 90, "25 days old: fall back to the most recent");
  assert.equal(H.lastTime(s, "a", { templateId: "ub", today: "2026-11-10" }).sets[0].load, 100, "a later workout is not last time");
  assert.equal(H.lastTime(s, "c", { today: "2026-11-14" }), null);
});

test("PRs: e1RM, heaviest, most reps at a load, best volume; none on a first session, a deload, or across units", () => {
  const base = [W("2026-11-01", [E("a", N(185, [8, 7])), E("b", N(0, [8, 7]))])];
  const today = W("2026-11-08", [E("a", N(190, [8, 8])), E("b", N(0, [10, 7]))], { id: "today" });
  const s = state(base.concat([today]));
  const p = H.prs(s, today);
  assert.deepEqual(p.filter((x) => x.exerciseId === "a").map((x) => x.kind).sort(), ["e1rm", "heaviest", "volume"]);
  assert.deepEqual(p.filter((x) => x.exerciseId === "b").map((x) => `${x.kind}:${x.value}`), ["reps:10"]);
  assert.equal(H.prs(state([today]), today).length, 0, "the first session is a baseline");
  const dl = W("2026-11-08", [E("a", N(300, [10]))], { deload: true, id: "dl" });
  assert.equal(H.prs(state(base.concat([dl])), dl).length, 0);
  const kg = W("2026-11-08", [E("a", N(100, [10]))], { unit: "kg", id: "kg" });
  assert.equal(H.prs(state(base.concat([kg])), kg).length, 0);
  const later = W("2026-11-15", [E("a", N(185, [8]))]);
  assert.equal(H.prs(state(base.concat([today, later])), today).filter((x) => x.exerciseId === "a").length, 3, "judged against what came before only");
});

test("liftRecords exclude deload exposures", () => {
  const ws = [W("2026-11-01", [E("a", N(185, [8]))]), W("2026-11-03", [E("a", N(225, [10]))], { deload: true })];
  const r = H.liftRecords(state(ws), "a");
  assert.equal(r.sessions, 1);
  assert.equal(r.heaviest.load, 185);
  assert.equal(r.history.length, 1);
  assert.equal(H.liftRecords(state([]), "a").sessions, 0);
});

test("volume, bestSet", () => {
  const w = W("2026-11-01", [E("a", [S("W", 95, 10), S("N", 185, 8), S("D", 135, 10)])]);
  assert.equal(H.volume(w), 185 * 8 + 135 * 10, "warm-ups are not volume");
  assert.deepEqual([H.bestSet(w.exercises[0].sets).load, H.bestSet(w.exercises[0].sets).reps], [185, 8]);
  assert.equal(H.bestSet([S("N", 0, 8), S("N", 0, 11)]).reps, 11, "bodyweight: most reps");
  assert.equal(H.bestSet([S("W", 95, 10)]), null);
});

test("Finish summary: comparison with last time, next-time line = today's total + 1", () => {
  const prev = W("2026-11-01", [E("a", N(185, [9, 7, 6])), E("c", N(270, [12, 11]))]);
  const today = W("2026-11-08", [E("a", N(185, [9, 8, 6])), E("c", N(290, [10, 9]))], { id: "t" });
  const sm = H.summary(state([prev, today]), today);
  const a = sm.exercises.find((e) => e.exerciseId === "a"), c = sm.exercises.find((e) => e.exerciseId === "c");
  assert.deepEqual(a.cmp, { k: "up", t: "+1 rep" });
  assert.equal(a.next, "Next time: 24 total reps beats today.");
  assert.equal(a.line, "185 × 9/8/6");
  assert.equal(a.last, "185 × 9/7/6");
  assert.deepEqual(c.cmp, { k: "up", t: "+20 lb" });
  assert.equal(sm.headline, "2 new records · beat last time on 2 of 2 lifts");
  assert.equal(sm.prCount, 2);
  assert.equal(sm.sets, 5);
  const base = H.summary(state([today]), today);
  assert.equal(base.exercises[0].cmp.t, "Baseline");
  assert.equal(base.exercises[0].next, "Baseline logged. Next time: 24 total reps beats it.");
  assert.equal(H.nextTimeText({ total: 22, kase: "beat" }), "Next time: 23 total reps beats today.");
  assert.equal(H.nextTimeText({ total: 22, kase: "beat", addWeight: { state: "applied", to: 195, R: 7 }, set1Reps: 8 }), "Held 195. Next time: 23 total reps at 195 beats today.");
  assert.equal(H.nextTimeText({ total: 22, kase: "beat", addWeight: { state: "applied", to: 195, R: 7 }, set1Reps: 6 }), "Stay at 195: aim for 7 on set 1 again.");
});

test("a volume PR split over two entries of one lift is found, as the records count it (Astra)", () => {
  const prev = W("2026-11-01", [E("a", N(185, [8]))]);
  const today = W("2026-11-08", [E("a", N(185, [8])), E("c", N(270, [10])), E("a", N(185, [8]))], { id: "t" });
  const st = state([prev, today]);
  const vol = H.prs(st, today).filter((p) => p.kind === "volume");
  assert.equal(vol.length, 1);
  assert.equal(vol[0].value, 185 * 16);
  assert.equal(H.liftRecords(st, "a").bestVolume.value, 185 * 16, "records and PRs agree");
});

test("one lighter lift never reads 'Matched last time on every lift' (Astra)", () => {
  const prev = W("2026-11-01", [E("a", N(185, [8, 8]))]);
  const today = W("2026-11-08", [E("a", N(175, [8, 8]))], { id: "t" });
  const sm = H.summary(state([prev, today]), today);
  assert.equal(sm.exercises[0].cmp.t, "Lighter today");
  assert.doesNotMatch(sm.headline, /Matched/);
  assert.equal(sm.headline, "Logged and saved");
});

test("Finish headline never claims 'every lift' when lifts were skipped", () => {
  const prev = W("2026-11-01", [E("a", N(185, [9, 7])), E("c", N(270, [12, 11]))]);
  const today = W("2026-11-08", [E("a", N(185, [9, 7])), E("c", N(270, [12, 11]))], { id: "t" });
  const s = state([prev, today]);
  assert.equal(H.summary(s, today).headline, "Matched last time on every lift");
  const skipped = H.summary(s, today, { skipped: [{ exerciseId: "b", name: "Pull Up" }] });
  assert.equal(skipped.headline, "Matched last time on 2 of 2 lifts compared");
  assert.ok(!/every lift/.test(skipped.headline));
  const nd = skipped.exercises.find((e) => e.exerciseId === "b");
  assert.deepEqual(nd.cmp, { k: "skip", t: "Not done" });
  assert.equal(nd.next, "Not done today. Next time it is planned from a baseline.");
  const notCompared = H.summary(s, today, { goals: { a: { kase: "match" } } });
  assert.equal(notCompared.exercises[0].cmp.t, "Not compared");
});

test("History cards: newest first, PR count, best set, 'No working sets logged', deload label", () => {
  const ws = [W("2026-11-01", [E("a", N(185, [8]))]), W("2026-11-08", [E("a", N(195, [8])), E("b", [S("W", 0, 5)])], { id: "late" }), W("2026-11-05", [E("a", N(100, [5]))], { deload: true })];
  const cards = H.historyCards(state(ws));
  assert.deepEqual(cards.map((c) => c.date), ["2026-11-08", "2026-11-05", "2026-11-01"]);
  assert.equal(cards[0].prCount, 1);
  assert.equal(cards[0].exercises[0].best.load, 195);
  assert.equal(cards[0].exercises[1].text, "No working sets logged");
  assert.equal(cards[1].deload, true);
  assert.equal(cards[1].prCount, 0);
});

test("deleting a workout removes it from the lift's records and from History; Undo restores both", () => {
  const ws = [W("2026-11-01", [E("a", N(185, [8]))]), W("2026-11-08", [E("a", N(205, [8]))], { id: "big" })];
  const s = state(ws);
  const before = { rec: H.liftRecords(s, "a"), cards: H.historyCards(s) };
  const del = C.deleteWorkout(s, "big");
  assert.equal(H.liftRecords(del.state, "a").heaviest.load, 185);
  assert.equal(H.historyCards(del.state).length, 1);
  const back = C.restoreWorkout(del.state, del.undo);
  assert.deepEqual(H.liftRecords(back, "a"), before.rec);
  assert.deepEqual(H.historyCards(back), before.cards);
});

(async () => {
  [M, H, C] = await Promise.all([lib("model.js"), lib("history.js"), lib("commands.js")]);
  let passed = 0;
  const failed = [];
  for (const [name, fn] of tests) {
    try { await fn(); passed++; } catch (error) { failed.push(name); console.error(`FAIL ${name}\n${error && error.stack || error}`); }
  }
  console.log(`app history: ${passed}/${tests.length} passed`);
  if (failed.length) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
