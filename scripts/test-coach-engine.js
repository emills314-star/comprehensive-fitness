"use strict";

const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const coach = require("../coach-engine.js");
let count = 0;
const failures = [];
let skipped = 0;

function test(name, run) {
  try {
    run();
    count += 1;
    console.log("PASS " + name);
  } catch (error) {
    if (error.skip) {
      skipped += 1;
      console.log("SKIP " + name + ": " + error.message);
      return;
    }
    failures.push(name);
    console.error("FAIL " + name);
    console.error(error && error.stack ? error.stack : String(error));
  }
}

function finishTests() {
  const total = count + failures.length + skipped;
  console.log((failures.length ? "FAIL" : "PASS") + " coach-engine: "
    + count + " passed, " + failures.length + " failed, " + total + " total"
    + (skipped ? ", " + skipped + " skipped" : ""));
  if (failures.length) process.exitCode = 1;
}

function runNode(args, options, spawn = spawnSync, report = console.error) {
  let child;
  try {
    child = spawn(process.execPath, args, options);
  } catch (error) {
    child = { status: null, error };
  }
  if (child.error) {
    const detail = (child.error.code || child.error.name || "unknown") + ": " + child.error.message;
    report("SPAWN ERROR " + detail);
    if (!child.pid && child.status === null
      && ["EPERM", "EACCES", "ENOENT", "ENOSYS", "ENOTSUP", "EAGAIN"].includes(child.error.code)) {
      const skip = new Error("Node spawning is unavailable (" + detail + ")");
      skip.skip = true;
      throw skip;
    }
    throw new Error("Node subprocess failed: " + detail);
  }
  if (child.status === null) {
    throw new Error("Node subprocess did not exit normally; signal=" + (child.signal || "unknown"));
  }
  return child;
}

function role(overrides = {}) {
  return {
    role: "straight", S: 2, rMin: 8, rMax: 12, eMin: 7, eMax: 9,
    restSeconds: 90, increment: { value: 5, unit: "lb" },
    defaultLoad: { value: 100, unit: "lb" }, defaultReps: 10,
    ...overrides
  };
}

function exposure(index, reps = [10, 10], options = {}) {
  const resistanceType = options.resistanceType || "external";
  return {
    exposureId: "history-" + index,
    variantIdentity: "synthetic-variant",
    targetVersion: "synthetic-targets/v1",
    date: "2026-01-" + String(index).padStart(2, "0"),
    completed: true,
    isDeload: Boolean(options.isDeload),
    sessionIsDeload: Boolean(options.sessionIsDeload),
    sets: reps.map((value, position) => ({
      setId: "history-" + index + "-" + position,
      role: options.role || "straight",
      position,
      sequenceIndex: position,
      load: options.load === undefined ? 100 : options.load,
      unit: options.unit || "lb",
      reps: value,
      rpe: options.rpe === undefined ? 8 : options.rpe,
      rpeSource: options.rpeSource || "typed",
      targetReps: options.targetReps === undefined ? 10 : options.targetReps,
      resistanceType,
      completed: true,
      skipped: false
    }))
  };
}

function input(history = [], options = {}) {
  const exercise = {
    exerciseId: "exercise",
    variantIdentity: "synthetic-variant",
    resistanceType: options.resistanceType || "external",
    targetVersion: "synthetic-targets/v1",
    roles: options.roles || [role()],
    history,
    ...(options.state ? { state: options.state } : {}),
    ...(options.exerciseDeload ? { isDeload: true } : {})
  };
  return {
    sessionId: "current",
    evaluationId: "evaluation",
    createdAt: "2026-01-20T12:00:00.000Z",
    date: "2026-01-20",
    isDeload: false,
    readiness: "usual",
    resolverAction: null,
    injurySkippedDates: [],
    exercises: [exercise],
    ...(options.session || {})
  };
}

function prescribe(history, options) {
  return coach.prescribeSession(input(history, options));
}

function stateOf(prescription) {
  const exercise = prescription.exercises[0];
  return {
    deteriorationEpisode: exercise.deteriorationEpisode,
    addedSetExperiment: exercise.addedSetExperiment
  };
}

function codes(prescription) {
  return prescription.exercises[0].codes;
}

function actual(prescription, index, values = {}) {
  const row = prescription.sets[index];
  return {
    setId: row.setId, completed: true, edited: false, skipped: false,
    load: row.target.load, unit: row.target.unit, reps: row.target.reps,
    rpe: 8, rpeSource: "typed", loadSource: "entered", repsSource: "entered",
    ...values
  };
}

function revise(prescription, sets, setId = sets.at(-1).setId) {
  return coach.reviseAfterSet(prescription, {
    at: "2026-01-20T12:01:00.000Z", sets
  }, setId);
}

test("8-12 range, missing RPE, 12 twice increases load without deadlock", () => {
  const p = prescribe([1, 2].map((i) => exposure(i, [12, 12], {
    rpe: null, rpeSource: "unknown"
  })));
  assert(codes(p).includes("add_load"));
  assert.equal(p.sets[0].target.load, 105);
  assert(p.sets.every((set) => set.target.reps >= 8 && set.target.reps <= 12));
});

test("25 percent increment holds and reps never exceed rMax", () => {
  const p = prescribe([1, 2].map((i) => exposure(i, [12, 12], { load: 10 })),
    { roles: [role({ increment: { value: 2.5, unit: "lb" } })] });
  assert(codes(p).includes("increment_too_coarse"));
  assert.equal(p.sets[0].target.load, 10);
  assert.equal(p.sets[0].target.reps, 12);
});

test("deterioration reduces once across successive loads and resets after two stable exposures", () => {
  const roles = [role({ rMin: 2, rMax: 20 })];
  const history = [exposure(1, [14, 14]), exposure(2, [12, 12]), exposure(3, [10, 10])];
  const first = prescribe(history, { roles });
  assert(codes(first).includes("deteriorating_hold"));
  assert(!codes(first).includes("reduce_load"));
  history.push(exposure(4, [8, 8]));
  const reduced = prescribe(history, { roles, state: stateOf(first) });
  assert.equal(reduced.sets[0].target.load, 95);
  assert(codes(reduced).includes("reduce_load"));
  history.push(exposure(5, [6, 6], { load: 95 }));
  const later = prescribe(history, { roles, state: stateOf(reduced) });
  assert(!codes(later).includes("reduce_load"));
  assert(later.exercises[0].deteriorationEpisode.reduced);
  history.push(exposure(6, [6, 6], { load: 95 }));
  const stableOne = prescribe(history, { roles, state: stateOf(later) });
  assert(stableOne.exercises[0].deteriorationEpisode.active);
  history.push(exposure(7, [6, 6], { load: 95 }));
  const stableTwo = prescribe(history, { roles, state: stateOf(stableOne) });
  assert(!stableTwo.exercises[0].deteriorationEpisode.active);
});

test("removed positions do not create deterioration from lower set totals", () => {
  const p = prescribe([exposure(1, [10, 10, 10]), exposure(2, [10, 10]),
    exposure(3, [10, 10])]);
  assert(!p.exercises[0].deteriorationEpisode.active);
});

test("typed RPE rise detects deterioration while unknown RPE does not", () => {
  const typed = prescribe([exposure(1, [10, 10], { rpe: 6 }),
    exposure(2, [10, 10], { rpe: 7 }), exposure(3, [10, 10], { rpe: 8 })]);
  assert(typed.exercises[0].deteriorationEpisode.active);
  const unknown = prescribe([1, 2, 3].map((i) =>
    exposure(i, [10, 10], { rpe: i + 5, rpeSource: "unknown" })));
  assert(!unknown.exercises[0].deteriorationEpisode.active);
});

test("add-set experiment lasts three exposures, ignores one fluctuation, ceiling S+1", () => {
  const history = [1, 2, 3, 4].map((i) => exposure(i));
  let p = prescribe(history);
  assert(codes(p).includes("add_set"));
  assert.equal(p.exercises[0].plannedSetCount, 3);
  history.push(exposure(5, [11, 11]));
  p = prescribe(history, { state: stateOf(p) });
  assert.equal(p.exercises[0].plannedSetCount, 3);
  assert.equal(p.exercises[0].addedSetExperiment[0].remainingExposures, 2);
  history.push(exposure(6, [10, 10]));
  p = prescribe(history, { state: stateOf(p) });
  assert.equal(p.exercises[0].plannedSetCount, 3);
  history.push(exposure(7, [11, 11]));
  p = prescribe(history, { state: stateOf(p) });
  assert(p.exercises[0].plannedSetCount <= 3);
  assert.equal(p.exercises[0].addedSetExperiment[0].remainingExposures, 0);
});

test("12@7, 9@9, 11@7 does not ping-pong after a downward revision", () => {
  let p = prescribe([], { roles: [role({ S: 4, eMax: 8 })] });
  const first = actual(p, 0, { reps: 12, rpe: 7 });
  p = revise(p, [first]);
  assert.equal(p.sets[1].target.reps, 11);
  const second = actual(p, 1, { reps: 9, rpe: 9 });
  p = revise(p, [first, second]);
  assert.equal(p.sets[2].target.reps, 9);
  const third = actual(p, 2, { reps: 11, rpe: 7 });
  p = revise(p, [first, second, third]);
  assert.equal(p.sets[3].target.reps, 10);
});

test("planned 100x10, actual 50x12 without RPE cannot increase", () => {
  const p = prescribe([]);
  const revised = revise(p, [actual(p, 0, {
    load: 50, reps: 12, rpe: null, rpeSource: "unknown"
  })]);
  assert.deepEqual(revised.sets[1].target, p.sets[1].anchor);
});

test("planned 100x10, actual 100x12 without RPE cannot increase", () => {
  const p = prescribe([]);
  const revised = revise(p, [actual(p, 0, {
    reps: 12, rpe: null, rpeSource: "unknown"
  })]);
  assert.deepEqual(revised.sets[1].target, p.sets[1].anchor);
});

test("typed easy performance at a different physical load cannot increase", () => {
  const p = prescribe([]);
  const revised = revise(p, [actual(p, 0, { load: 50, reps: 12, rpe: 7 })]);
  assert.deepEqual(revised.sets[1].target, p.sets[1].anchor);
});

test("reduction increment larger than five percent holds", () => {
  const p = prescribe([], { roles: [role({
    defaultLoad: { value: 10, unit: "lb" }, defaultReps: 8,
    increment: { value: 2.5, unit: "lb" }
  })] });
  const revised = revise(p, [actual(p, 0, { reps: 6, rpe: 10 })]);
  assert(codes(revised).includes("increment_too_coarse"));
  assert.equal(revised.sets[1].target.load, 10);
});

test("bodyweight and assisted resistance progress reps without load arithmetic", () => {
  for (const resistanceType of ["bodyweight", "assisted_bodyweight"]) {
    const p = prescribe([1, 2].map((i) => exposure(i, [10, 10], {
      resistanceType, load: 50, rpe: 7
    })), { resistanceType });
    assert(codes(p).includes("add_reps"));
    assert.equal(p.sets[0].target.load, 50);
    assert.equal(p.sets[0].target.reps, 11);
    assert(!codes(p).includes("add_load"));
  }
});

test("bodyweight plus load progresses added load", () => {
  const resistanceType = "bodyweight_plus_load";
  const p = prescribe([1, 2].map((i) => exposure(i, [12, 12], {
    resistanceType
  })), { resistanceType });
  assert.equal(p.sets[0].target.load, 105);
});

test("duration, distance and unknown resistance are factual only", () => {
  for (const resistanceType of ["duration", "distance", "band", "unknown"]) {
    const p = prescribe([], { resistanceType });
    assert(codes(p).includes("factual_only"));
    assert(p.sets.every((set) => set.target === null));
  }
});

test("missing increment disables load arithmetic while preserving reps rules", () => {
  const p = prescribe([exposure(1), exposure(2)], {
    roles: [role({ increment: null })]
  });
  assert(codes(p).includes("factual_only"));
  assert(codes(p).includes("add_reps"));
  assert.equal(p.sets[0].target.load, 100);
});

test("more than 28 days gives layoff reentry then one exposure permits progression", () => {
  const history = [exposure(1, [12, 12]), exposure(2, [12, 12])];
  const session = { date: "2026-03-01", createdAt: "2026-03-01T12:00:00Z" };
  const p = prescribe(history, { session });
  assert(codes(p).includes("layoff_reentry"));
  assert.equal(p.sets[0].target.load, 100);
  const back = exposure(3, [12, 12]);
  back.date = "2026-03-01";
  history.push(back);
  const resumed = prescribe(history, {
    session: { date: "2026-03-02", createdAt: "2026-03-02T12:00:00Z" }
  });
  assert(codes(resumed).includes("add_load"));
});

test("top-set results never revise back-off rows", () => {
  const p = prescribe([], { roles: [
    role({ role: "top", S: 1 }),
    role({ role: "backoff", S: 2 })
  ] });
  const revised = revise(p, [actual(p, 0, { reps: 12, rpe: 7 })]);
  assert.deepEqual(revised.sets.slice(1).map((set) => set.target),
    p.sets.slice(1).map((set) => set.target));
  const backoff = actual(revised, 1, { reps: 12, rpe: 7 });
  const own = revise(revised, [actual(p, 0), backoff]);
  assert.equal(own.sets[2].target.reps, 11);
});

test("kg history to lb target and lb history to kg target use available increments", () => {
  const kgLoad = 100 / 2.2046226218;
  const lb = prescribe([1, 2].map((i) =>
    exposure(i, [12, 12], { load: kgLoad, unit: "kg" })));
  assert.equal(lb.sets[0].target.load, 105);
  assert.equal(lb.sets[0].target.unit, "lb");
  const kg = prescribe([exposure(1, [12, 12]), exposure(2, [12, 12])], {
    roles: [role({ increment: { value: 2.5, unit: "kg" } })]
  });
  assert.equal(kg.sets[0].target.unit, "kg");
  assert.equal(kg.sets[0].target.load % 2.5, 0);
  assert.equal(coach.physicalLoad(kgLoad, "kg"), 100);
});

test("pain/illness and other exception actions suppress all targets", () => {
  for (const code of ["stop_or_skip_work", "skip_exercise"]) {
    const p = prescribe([exposure(1, [12, 12]), exposure(2, [12, 12])], {
      session: { resolverAction: { code, overridden: false } }
    });
    assert(codes(p).includes("exception_suppressed"));
    assert(p.sets.every((set) => set.target === null));
  }
});

test("overridden exception restores targets without increases", () => {
  const p = prescribe([exposure(1, [12, 12]), exposure(2, [12, 12])], {
    session: { resolverAction: { code: "stop_or_skip_work", overridden: true } }
  });
  assert.equal(p.sets[0].target.load, 100);
  assert(!codes(p).includes("add_load"));
});

test("Worse than usual holds increases and removes one set", () => {
  const p = prescribe([exposure(1, [12, 12]), exposure(2, [12, 12])], {
    session: { readiness: "meaningfully_poor" }
  });
  assert(codes(p).includes("readiness_hold"));
  assert(codes(p).includes("remove_set"));
  assert.equal(p.exercises[0].plannedSetCount, 1);
  assert.equal(p.sets[0].target.load, 100);
});

test("warm-up and drop counts stay unchanged during readiness reduction", () => {
  const p = prescribe([], {
    roles: [role({ role: "warmup", S: 1 }), role(),
      role({ role: "drop", S: 1 })],
    session: { readiness: "meaningfully_poor" }
  });
  assert.equal(p.sets.filter((set) => set.role === "warmup").length, 1);
  assert.equal(p.sets.filter((set) => set.role === "drop").length, 1);
  assert.equal(p.sets.filter((set) => set.role === "straight").length, 1);
});

test("edited, completed and skipped rows never receive revisions", () => {
  const p = prescribe([], { roles: [role({ S: 4 })] });
  const first = actual(p, 0, { reps: 12, rpe: 7 });
  const revised = revise(p, [first,
    { setId: p.sets[1].setId, edited: true },
    { setId: p.sets[2].setId, completed: true },
    { setId: p.sets[3].setId, skipped: true }
  ], first.setId);
  assert(p.sets.slice(1).every((set, i) =>
    JSON.stringify(set.target) === JSON.stringify(revised.sets[i + 1].target)));
});

test("undo restores and locks a row; recompletion is byte-idempotent", () => {
  const p = prescribe([]);
  const first = actual(p, 0, { reps: 12, rpe: 7 });
  const once = revise(p, [first]);
  assert.equal(once.sets[1].target.reps, 11);
  assert.equal(JSON.stringify(revise(once, [first])), JSON.stringify(once));
  const undone = coach.undoRevision(once, once.sets[1].setId);
  assert.equal(undone.sets[1].target.reps, 10);
  const changed = revise(undone, [{ ...first, reps: 13 }]);
  assert.equal(changed.sets[1].target.reps, 10);
  assert(changed.sets[1].revisions.some((revision) => revision.locked));
});

test("editing a completed result re-evaluates from the anchor", () => {
  const p = prescribe([]);
  const first = actual(p, 0, { reps: 12, rpe: 7 });
  const increased = revise(p, [first]);
  const changed = revise(increased, [{ ...first, reps: 8, rpe: 10 }]);
  assert.equal(changed.sets[1].target.reps, 9);
  assert.equal(JSON.stringify(revise(changed, [{ ...first, reps: 8, rpe: 10 }])),
    JSON.stringify(changed));
});

test("between-set revisions can be disabled", () => {
  const p = prescribe([]);
  const first = actual(p, 0, { reps: 12, rpe: 7 });
  const revised = coach.reviseAfterSet(p, {
    at: "2026-01-20T12:01:00Z", revisionEnabled: false, sets: [first]
  }, first.setId);
  assert.deepEqual(revised.sets.map((set) => set.target), p.sets.map((set) => set.anchor));
  assert(revised.sets.every((set) => !set.revisions.some((revision) =>
    !revision.superseded && ["add_reps", "add_load", "reduce_reps", "reduce_load"].includes(revision.code))));
});

test("very difficult set marks the final untouched same-role set optional", () => {
  const p = prescribe([], { roles: [role({ S: 3 })] });
  const revised = revise(p, [actual(p, 0, { reps: 5, rpe: 9.5 })]);
  assert.deepEqual(revised.exercises[0].optionalSetIds, [p.sets[2].setId]);
  assert.equal(revised.sets.length, p.sets.length);
});

test("deload exposure marks never seed, progress, plateau or extend deterioration", () => {
  for (const mark of ["isDeload", "sessionIsDeload", "setType"]) {
    const history = [exposure(1, [12, 12]), exposure(2, [12, 12])];
    const deload = exposure(3, [2, 2], { load: 20 });
    if (mark === "setType") deload.sets.forEach((set) => { set.role = "deload"; });
    else deload[mark] = true;
    history.push(deload);
    const p = prescribe(history);
    assert.equal(p.sets[0].target.load, 105);
    assert.deepEqual(p.exercises[0].comparisonExposureIds, ["history-1", "history-2"]);
    assert(!p.exercises[0].deteriorationEpisode.active);
  }
  const plateau = prescribe([exposure(1), exposure(2), exposure(3),
    exposure(4, [10, 10], { isDeload: true })]);
  assert(!codes(plateau).includes("add_set"));
});

test("deload activity is not a layoff gap and current deload repeats normal work", () => {
  const old = exposure(1, [12, 12]);
  const deload = exposure(2, [2, 2], { isDeload: true, load: 20 });
  deload.date = "2026-02-10";
  const p = prescribe([old, deload], {
    session: { date: "2026-02-11", createdAt: "2026-02-11T12:00:00Z" }
  });
  assert(!codes(p).includes("layoff_reentry"));
  for (const options of [{ exerciseDeload: true }, { session: { isDeload: true } }]) {
    const marked = prescribe([exposure(1, [12, 12]), exposure(2, [12, 12])], options);
    assert(codes(marked).includes("deload_marked"));
    assert.equal(marked.sets[0].target.load, 100);
  }
});

test("deload does not reset an existing deterioration episode", () => {
  const history = [exposure(1, [14, 14]), exposure(2, [12, 12]), exposure(3, [10, 10])];
  const roles = [role({ rMax: 20 })];
  const before = prescribe(history, { roles });
  history.push(exposure(4, [20, 20], { isDeload: true }));
  const after = prescribe(history, { roles, state: stateOf(before) });
  assert(after.exercises[0].deteriorationEpisode.active);
  assert.equal(after.exercises[0].deteriorationEpisode.stableExposures, 0);
  assert.equal(after.exercises[0].deteriorationEpisode.lastExposureId, "history-3");
});

test("injury reentry repeats, excludes deterioration, then progression resumes", () => {
  const history = [exposure(1, [12, 12]), exposure(2, [12, 12])];
  const session = { injurySkippedDates: ["2026-01-03"] };
  const returning = prescribe(history, { session });
  assert(codes(returning).includes("injury_reentry"));
  assert.equal(returning.sets[0].target.load, 100);
  const back = exposure(10, [12, 12]);
  history.push(back);
  const resumed = prescribe(history, { session });
  assert(!codes(resumed).includes("injury_reentry"));
  assert(codes(resumed).includes("add_load"));
  assert(!resumed.exercises[0].deteriorationEpisode.active);
});

test("long injury gap also applies layoff reentry", () => {
  const p = prescribe([exposure(1), exposure(2)], {
    session: { injurySkippedDates: ["2026-01-10"],
      date: "2026-03-01", createdAt: "2026-03-01T12:00:00Z" }
  });
  assert(codes(p).includes("injury_reentry"));
  assert(codes(p).includes("layoff_reentry"));
});

test("exact identity and target version mismatches are excluded", () => {
  const wrong = exposure(2, [12, 12]);
  wrong.variantIdentity = "another-variant";
  const old = exposure(3, [12, 12]);
  old.targetVersion = "older-targets";
  const p = prescribe([exposure(1), wrong, old]);
  assert.deepEqual(p.exercises[0].comparisonExposureIds, ["history-1"]);
});

test("same input is byte-identical with identical digest and no mutation", () => {
  const source = input([exposure(1), exposure(2)]);
  const before = JSON.stringify(source);
  const first = coach.prescribeSession(source);
  const second = coach.prescribeSession(source);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.inputDigest, second.inputDigest);
  assert.equal(JSON.stringify(source), before);
  assert(Object.isFrozen(first.stableTargets[0].roles[0].increment));
  assert(Object.isFrozen(coach.COACH_PARAMETERS_V1));
});

test("strict validator rejects unknown keys, invalid ranges, versions and nonfinite values", () => {
  const p = prescribe([]);
  assert(coach.validatePrescription(p).ok);
  const mutations = [
    (v) => { v.extra = true; },
    (v) => { v.sets[0].target.extra = true; },
    (v) => { v.stableTargets[0].roles[0].increment.extra = true; },
    (v) => { v.sets[0].target.reps = 13; },
    (v) => { v.sets[0].anchor.reps = 7; },
    (v) => { v.contractVersion = "wrong"; },
    (v) => { v.engineVersion = "wrong"; },
    (v) => { v.parameterVersion = "wrong"; },
    (v) => { v.sets[0].target.load = Infinity; }
  ];
  mutations.forEach((mutate) => {
    const invalid = JSON.parse(JSON.stringify(p));
    mutate(invalid);
    assert(!coach.validatePrescription(invalid).ok);
  });
});

test("UMD browser global loads without DOM, storage or a clock read", () => {
  const context = vm.createContext({});
  const source = fs.readFileSync(path.join(__dirname, "..", "coach-engine.js"), "utf8");
  vm.runInContext(source, context);
  assert.equal(context.ComprehensiveFitnessCoach.COACH_CONTRACT_VERSION,
    coach.COACH_CONTRACT_VERSION);
});

function assertCanonical(value) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach(assertCanonical);
    return;
  }
  const keys = Object.keys(value);
  assert.deepEqual(keys, keys.slice().sort());
  Object.values(value).forEach(assertCanonical);
}

test("every prescription return path uses recursive canonical key order", () => {
  const p = prescribe([]);
  const original = JSON.stringify(p);
  const first = actual(p, 0, { reps: 12, rpe: 7 });
  const changed = revise(p, [first]);
  const undone = coach.undoRevision(changed, changed.sets[1].setId);
  const outputs = [
    p, changed, revise(changed, [first]), undone,
    coach.undoRevision(undone, undone.sets[1].setId),
    coach.undoRevision(changed, "missing-row"),
    coach.reviseAfterSet(changed, {
      at: "2026-01-20T12:01:00Z", revisionEnabled: false, sets: [first]
    }, first.setId),
    coach.reviseAfterSet(changed, {
      at: "2026-01-20T12:01:00Z", sets: []
    }, "missing-row")
  ];
  outputs.forEach((output) => {
    assertCanonical(output);
    assert(Object.isFrozen(output.stableTargets));
    assert(Object.isFrozen(output.stableTargets[0].roles[0].increment));
  });
  assert.equal(JSON.stringify(p), original);
  assert.equal(JSON.stringify(revise(changed, [first])), JSON.stringify(changed));
  assert.equal(JSON.stringify(coach.undoRevision(undone, undone.sets[1].setId)),
    JSON.stringify(undone));
});

test("test runner records failures, continues and exits nonzero with a summary", () => {
  const source = fs.readFileSync(__filename, "utf8");
  const runnerSource = source.slice(0, source.indexOf("function role("));
  const child = runNode(["-e", runnerSource +
    "\ntest('intentional failure', () => { throw new Error('synthetic failure'); });" +
    "\ntest('later test', () => {});\nfinishTests();"], {
    cwd: __dirname, encoding: "utf8", timeout: 30000
  });
  assert.equal(child.status, 1);
  assert(child.stderr.includes("FAIL intentional failure"));
  assert(child.stderr.includes("synthetic failure"));
  assert.equal(child.stdout, "PASS later test\nFAIL coach-engine: 1 passed, 1 failed, 2 total\n");
});

test("held loads stay exactly 103 through seed, hold, readiness, injury, layoff and deload", () => {
  const h = [exposure(1, [10, 10], { load: 103, rpe: 9 }),
    exposure(2, [10, 10], { load: 103, rpe: 9 })];
  const variants = [
    prescribe([h[0]]), prescribe(h),
    prescribe(h, { session: { readiness: "meaningfully_poor" } }),
    prescribe(h, { session: { injurySkippedDates: ["2026-01-03"] } }),
    prescribe(h, { session: { date: "2026-03-01", createdAt: "2026-03-01T12:00:00Z" } }),
    prescribe(h, { session: { isDeload: true } })
  ];
  variants.forEach((p) => p.sets.forEach((set) => {
    assert.equal(set.anchor.load, 103);
    assert.equal(set.target.load, 103);
  }));
});

test("96x12 with a 10 lb increment holds against the unrounded load cap", () => {
  const p = prescribe([1, 2].map((i) => exposure(i, [12, 12], { load: 96 })),
    { roles: [role({ increment: { value: 10, unit: "lb" } })] });
  assert(codes(p).includes("increment_too_coarse"));
  assert.equal(p.sets[0].target.load, 96);
});

test("102 lb deterioration cannot round a 5 lb reduction down to 95", () => {
  const roles = [role({ rMin: 2, rMax: 20 })];
  const h = [exposure(1, [14, 14], { load: 102 }),
    exposure(2, [12, 12], { load: 102 }), exposure(3, [10, 10], { load: 102 })];
  const held = prescribe(h, { roles });
  h.push(exposure(4, [8, 8], { load: 102 }));
  const p = prescribe(h, { roles, state: stateOf(held) });
  assert(codes(p).includes("reduce_load"));
  assert.equal(p.sets[0].target.load, 100);
  assert(p.exercises[0].deteriorationEpisode.reduced);
  assert.match(p.exercises[0].reasonText, /-2 lb/);
});

test("alternating position losses 12,12 to 10,12 to 10,10 are not deterioration", () => {
  const p = prescribe([exposure(1, [12, 12]), exposure(2, [10, 12]),
    exposure(3, [10, 10])]);
  assert(!p.exercises[0].deteriorationEpisode.active);
  assert(!codes(p).includes("deteriorating_hold"));
});

test("cold-start deterioration must issue a hold before a later session can reduce", () => {
  const roles = [role({ rMin: 2, rMax: 20 })];
  const h = [exposure(1, [16, 16]), exposure(2, [14, 14]),
    exposure(3, [12, 12]), exposure(4, [10, 10])];
  const held = prescribe(h, { roles });
  assert(codes(held).includes("deteriorating_hold"));
  assert(!codes(held).includes("reduce_load"));
  assert.equal(held.exercises[0].deteriorationEpisode.holdIssuedAfterExposureId, "history-4");
  assert(!codes(prescribe(h, { roles, state: stateOf(held) })).includes("reduce_load"));
  h.push(exposure(5, [8, 8]));
  assert(codes(prescribe(h, { roles, state: stateOf(held) })).includes("reduce_load"));
});

test("current and historical deloads pause an experiment without consuming or cancelling it", () => {
  const h = [1, 2, 3, 4].map((i) => exposure(i));
  const start = prescribe(h);
  const paused = prescribe(h, { state: stateOf(start), session: { isDeload: true } });
  assert.equal(paused.exercises[0].addedSetExperiment[0].remainingExposures, 3);
  assert(paused.exercises[0].addedSetExperiment[0].active);
  assert(!codes(paused).includes("add_set"));
  h.push(exposure(5, [2, 2], { isDeload: true, load: 20 }));
  const resumed = prescribe(h, { state: stateOf(paused) });
  assert.equal(resumed.exercises[0].addedSetExperiment[0].remainingExposures, 3);
  assert.equal(resumed.exercises[0].plannedSetCount, 3);
});

test("an ended experiment needs four fresh exposures and records readiness cancellation", () => {
  const h = [1, 2, 3, 4].map((i) => exposure(i));
  let p = prescribe(h);
  for (let i = 5; i <= 7; i += 1) {
    h.push(exposure(i));
    p = prescribe(h, { state: stateOf(p) });
  }
  assert.equal(p.exercises[0].addedSetExperiment[0].endedReason, "completed");
  assert(!codes(p).includes("add_set"));
  for (let i = 8; i <= 10; i += 1) {
    h.push(exposure(i));
    p = prescribe(h, { state: stateOf(p) });
    assert(!codes(p).includes("add_set"));
  }
  h.push(exposure(11));
  p = prescribe(h, { state: stateOf(p) });
  assert(codes(p).includes("add_set"));
  const cancelled = prescribe(h, { state: stateOf(p),
    session: { readiness: "meaningfully_poor" } });
  assert.equal(cancelled.exercises[0].addedSetExperiment[0].endedReason, "readiness");
  assert(!cancelled.exercises[0].addedSetExperiment[0].active);
});

test("Worse than usual removes a set together with injury, layoff and deload", () => {
  for (const session of [
    { injurySkippedDates: ["2026-01-03"] },
    { date: "2026-03-01", createdAt: "2026-03-01T12:00:00Z" },
    { isDeload: true }
  ]) {
    const p = prescribe([exposure(1), exposure(2)], {
      roles: [role({ S: 3 })],
      session: { ...session, readiness: "meaningfully_poor" }
    });
    assert(codes(p).includes("remove_set"));
    assert.equal(p.exercises[0].plannedSetCount, 2);
  }
});

test("overridden exception persists as an increase block after 12 at RPE 7", () => {
  const p = prescribe([], { session: {
    resolverAction: { code: "stop_or_skip_work", overridden: true }
  } });
  const q = revise(p, [actual(p, 0, { reps: 12, rpe: 7 })]);
  assert(q.exercises[0].increaseBlockedReasons.includes("exception_overridden"));
  assert.equal(q.sets[1].target.reps, 10);
});

test("active deterioration persists as an increase block after an easy set", () => {
  const p = prescribe([exposure(1, [14, 14]), exposure(2, [12, 12]),
    exposure(3, [10, 10])], { roles: [role({ S: 3, rMax: 20 })] });
  assert(p.exercises[0].increaseBlockedReasons.includes("deterioration"));
  const q = revise(p, [actual(p, 0, { reps: 12, rpe: 7 })]);
  assert.equal(q.sets[1].target.reps, q.sets[1].anchor.reps);
});

test("all readiness and reentry increase blocks allow decreases but never increases", () => {
  const variants = [
    { readiness: "meaningfully_poor" },
    { injurySkippedDates: ["2026-01-03"] },
    { date: "2026-03-01", createdAt: "2026-03-01T12:00:00Z" },
    { isDeload: true }
  ];
  variants.forEach((session) => {
    const p = prescribe([exposure(1), exposure(2)], { roles: [role({ S: 3 })], session });
    const easy = revise(p, [actual(p, 0, { reps: 12, rpe: 7 })]);
    assert.equal(easy.sets[1].target.reps, easy.sets[1].anchor.reps);
    const hard = revise(p, [actual(p, 0, { reps: 8, rpe: 10 })]);
    assert.equal(hard.sets[1].target.reps, 9);
  });
});

test("A-to-B-to-A completion corrections keep IDs unique and reconcile optional marks", () => {
  let p = prescribe([], { roles: [role({ S: 3 })] });
  const a = actual(p, 0, { reps: 5, rpe: 10 });
  const b = { ...a, reps: 10, rpe: 8 };
  p = revise(p, [a]);
  assert.equal(p.exercises[0].optionalSetIds.length, 1);
  p = revise(p, [b]);
  assert.deepEqual(p.exercises[0].optionalSetIds, []);
  assert.equal(p.sets[1].target.reps, 10);
  p = revise(p, [a]);
  assert.equal(p.exercises[0].optionalSetIds.length, 1);
  const ids = p.sets.flatMap((set) => set.revisions.map((revision) => revision.revisionId));
  assert.equal(new Set(ids).size, ids.length);
  assert(coach.validatePrescription(p).ok);
  assert.equal(JSON.stringify(revise(p, [a])), JSON.stringify(p));
});

test("validator rejects unrecorded changes, broken chains and load jumps from the anchor", () => {
  const p = prescribe([]);
  for (const change of [
    (q) => { q.sets[0].target.reps = 11; },
    (q) => { q.sets[0].target.load = 10000; }
  ]) {
    const q = JSON.parse(JSON.stringify(p));
    change(q);
    assert(!coach.validatePrescription(q).ok);
  }
  const revised = revise(p, [actual(p, 0, { reps: 12, rpe: 7 })]);
  assert(coach.validatePrescription(revised).ok);
  revised.sets[1].revisions[0].from.reps = 9;
  assert(!coach.validatePrescription(revised).ok);
});

test("reason text names evidence for seed, hold, progression, deterioration and arbitration codes", () => {
  const checks = [
    [prescribe([exposure(1, [10, 10], { load: 103, rpe: 9 })]), /103 lb.*10, 10.*9/],
    [prescribe([1, 2].map((i) => exposure(i, [10, 10], { rpe: 9 }))), /Holding 100 lb.*10, 10/],
    [prescribe([exposure(1), exposure(2)]), /\+1 rep.*10, 10.*RPE.*8/],
    [prescribe([1, 2].map((i) => exposure(i, [12, 12]))), /\+5 lb.*all 2 sets.*12.*last 2.*8/],
    [prescribe([1, 2].map((i) => exposure(i, [12, 12], { load: 96 })),
      { roles: [role({ increment: { value: 10, unit: "lb" } })] }), /96 lb.*10 lb.*10%/],
    [prescribe([exposure(1, [12, 12]), exposure(2, [10, 10]), exposure(3, [8, 8])]),
      /Holding 100 lb.*12.*8.*2 comparisons/],
    [prescribe([1, 2, 3, 4].map((i) => exposure(i))), /set added.*4 sessions/],
    [prescribe([], { session: { readiness: "meaningfully_poor" } }), /removing.*Worse than usual/],
    [prescribe([exposure(1)], { session: { injurySkippedDates: ["2026-01-03"] } }), /injury skip/],
    [prescribe([exposure(1)], { session: {
      date: "2026-03-01", createdAt: "2026-03-01T12:00:00Z"
    } }), /gap was.*days/],
    [prescribe([], { session: { isDeload: true } }), /marked as a deload/],
    [prescribe([], { session: { resolverAction: { code: "stop_or_skip_work" } } }),
      /stop_or_skip_work.*unresolved/],
    [prescribe([], { resistanceType: "duration" }), /duration/]
  ];
  checks.forEach(([p, pattern]) => {
    assert.match(p.exercises[0].reasonText, pattern);
    assert.doesNotMatch(p.exercises[0].reasonText, /confidence|probably|likely/i);
  });
  const p = prescribe([]);
  assert.match(revise(p, [actual(p, 0, { reps: 8, rpe: 9.5 })])
    .exercises[0].reasonText, /Set 2: -1 rep.*set 1.*9.5/);
});

test("history preprocessing grows linearly from 1300 to 2600 exposures", () => {
  const make = (size) => {
    const h = Array.from({ length: size }, (_, index) => {
      const item = exposure(1);
      item.exposureId = "benchmark-" + index;
      item.date = new Date(Date.UTC(2010, 0, index + 1)).toISOString().slice(0, 10);
      return item;
    });
    return input(h, { session: { date: "2030-01-01", createdAt: "2030-01-01T12:00:00Z" } });
  };
  const small = make(1300), large = make(2600);
  const measure = (value) => {
    const start = performance.now();
    coach.prescribeSession(value);
    return performance.now() - start;
  };
  for (let i = 0; i < 3; i += 1) { measure(small); measure(large); }
  const a = [], b = [];
  for (let i = 0; i < 7; i += 1) { a.push(measure(small)); b.push(measure(large)); }
  a.sort((x, y) => x - y); b.sort((x, y) => x - y);
  assert(a[3] < 500, "1300 exposures exceeded the generous 500 ms ceiling");
  assert(b[3] < 3 * a[3], "2600 exposures must take less than 3x the 1300-exposure time");
  console.log("PERF 1300=" + a[3].toFixed(2) + "ms 2600=" + b[3].toFixed(2) + "ms");
});

test("correcting one exercise never restores targets on another factual-only exercise", () => {
  const source = input([]);
  source.exercises.push({ ...source.exercises[0], exerciseId: "timer",
    resistanceType: "duration", variantIdentity: "synthetic-timer" });
  const p = coach.prescribeSession(source);
  const first = actual(p, 0, { reps: 12, rpe: 7 });
  const q = revise(p, [first]);
  assert(q.sets.filter((set) => set.exerciseId === "timer").every((set) => set.target === null));
});

test("reduction and continuing-experiment reasons name the actual delta and remaining exposures", () => {
  const roles = [role({ rMin: 2, rMax: 20 })];
  const h = [exposure(1, [16, 16]), exposure(2, [14, 14]), exposure(3, [12, 12])];
  const held = prescribe(h, { roles });
  h.push(exposure(4, [10, 10]));
  const reduced = prescribe(h, { roles, state: stateOf(held) });
  assert.match(reduced.exercises[0].reasonText, /-5 lb.*14.*10.*2 comparisons/);
  const plateau = [1, 2, 3, 4].map((i) => exposure(i));
  const start = prescribe(plateau);
  plateau.push(exposure(5, [11, 11]));
  const continuing = prescribe(plateau, { state: stateOf(start) });
  assert.match(continuing.exercises[0].reasonText, /3rd set retained.*2 exposures remain/);
});

function effectivePrescription(prescription) {
  return {
    exercises: prescription.exercises.map((exercise) => ({
      exerciseId: exercise.exerciseId, codes: exercise.codes,
      reasonText: exercise.reasonText, optionalSetIds: exercise.optionalSetIds,
      increaseBlockedReasons: exercise.increaseBlockedReasons,
      bounds: exercise.bounds, thisSession: exercise.nextAction.thisSession
    })),
    sets: prescription.sets.map((row) => ({
      setId: row.setId, target: row.target,
      effects: row.revisions.filter((revision) => !revision.superseded && !revision.undone
        && revision.code !== "event_evaluated").map((revision) => ({
        code: revision.code, afterSetId: revision.afterSetId,
        from: revision.from, to: revision.to, locked: revision.locked
      }))
    }))
  };
}

test("superseded downward results cannot block the corrected easy result", () => {
  const base = prescribe([], { roles: [role({ S: 3 })] });
  const hard = actual(base, 0, { reps: 5, rpe: 10 });
  const easy = { ...hard, reps: 12, rpe: 7 };
  const prior = revise(base, [hard]);
  const corrected = revise(prior, [easy]);
  const fresh = revise(base, [easy]);
  assert.deepEqual(corrected.sets.map((row) => row.target.reps), [10, 11, 10]);
  assert.deepEqual(effectivePrescription(corrected), effectivePrescription(fresh));
  assert.deepEqual(corrected.exercises[0].optionalSetIds, []);
  assert.match(corrected.exercises[0].reasonText, /Set 2: \+1 rep.*set 1.*7/);
  assert.doesNotMatch(corrected.exercises[0].reasonText, /optional|5 reps|RPE 10/);
  assert(corrected.sets.some((row) => row.revisions.some((revision) => revision.superseded)));
});

test("correcting one hard result preserves an optional mark justified by another result", () => {
  const base = prescribe([], { roles: [role({ S: 4 })] });
  const first = actual(base, 0, { reps: 5, rpe: 10 });
  let p = revise(base, [first]);
  const second = actual(p, 1, { reps: 5, rpe: 10 });
  p = revise(p, [first, second]);
  const corrected = revise(p, [{ ...first, reps: 10, rpe: 8 }, second]);
  assert.deepEqual(corrected.exercises[0].optionalSetIds, [base.sets[3].setId]);
  assert.match(corrected.exercises[0].reasonText, /Set 4 is optional: set 2.*5 reps.*10/);
  const marks = corrected.sets[3].revisions.filter((revision) =>
    !revision.superseded && !revision.undone && revision.code === "optional_last_set");
  assert.equal(marks.length, 1);
  assert.equal(marks[0].afterSetId, second.setId);
});

test("ambiguous roles are factual-only and cannot invalidate or change other exercises", () => {
  const source = input([], { roles: [role({ role: "unknown" })] });
  source.exercises.push({ ...source.exercises[0], exerciseId: "normal",
    variantIdentity: "normal-variant", roles: [role()] });
  const p = coach.prescribeSession(source);
  assert(coach.validatePrescription(p).ok);
  assert(p.exercises[0].codes.includes("factual_only"));
  assert.match(p.exercises[0].reasonText, /ambiguous/);
  assert(p.sets.filter((row) => row.exerciseId === "exercise").every((row) => row.target === null));
  const index = p.sets.findIndex((row) => row.exerciseId === "normal");
  const q = revise(p, [actual(p, index, { reps: 12, rpe: 7 })]);
  assert.equal(q.sets[index + 1].target.reps, 11);
  assert(q.sets.filter((row) => row.exerciseId === "exercise").every((row) => row.target === null));
});

test("rounded load changes display their actual delta rather than the configured increment", () => {
  const p = prescribe([], { roles: [role({
    defaultLoad: { value: 102, unit: "lb" }, defaultReps: 12
  })] });
  const q = revise(p, [actual(p, 0, { reps: 14, rpe: 7 })]);
  assert.equal(q.sets[1].target.load, 105);
  assert.match(q.exercises[0].reasonText, /\+3 lb/);
  assert.doesNotMatch(q.exercises[0].reasonText, /\+5 lb/);
});

test("disabling revisions rebuilds from anchors and removes prior transient explanations", () => {
  const base = prescribe([]);
  const first = actual(base, 0, { reps: 12, rpe: 7 });
  const p = revise(base, [first]);
  const q = coach.reviseAfterSet(p, { at: "2026-01-20T12:02:00Z",
    sets: [first], revisionEnabled: false }, first.setId);
  assert.equal(q.sets[1].target.reps, 10);
  assert.equal(q.exercises[0].reasonText, base.exercises[0].reasonText);
  assert(!q.exercises[0].codes.includes("add_reps"));
});

test("seeded completions, corrections, skip transitions and undos equal a fresh replay of final facts", () => {
  let exercisedUndos = 0, exercisedSkips = 0, exercisedUnskips = 0, exercisedFlags = 0;
  for (const seed of [7, 991, 1234567]) {
    let randomState = seed;
    const random = (maximum) => {
      randomState ^= randomState << 13;
      randomState ^= randomState >>> 17;
      randomState ^= randomState << 5;
      return (randomState >>> 0) % maximum;
    };
    const seededInput = boundsInput(boundsHistory(10, [10, 10, 10, 10, 10], { rpe: 10 }), { roles: [role({ S: 5 })] });
    const base = coach.prescribeSession(seededInput);
    let p = base;
    let facts = [];
    for (let step = 0; step < 90; step += 1) {
      const forced = [[0, 0], [1, 2], [3, 3], [2, 0], [4, 3], [1, 0], [3, 3]][step];
      const index = forced ? forced[0] : random(base.sets.length);
      const action = forced ? forced[1] : random(4);
      const prior = p;
      const priorFacts = new Map(facts.map((fact) => [fact.setId, fact]));
      if (action === 2) {
        const before = p.exercises[0].revisionReplay.undoLocks.length;
        p = coach.undoRevision(p, base.sets[index].setId);
        if (p.exercises[0].revisionReplay.undoLocks.length > before) exercisedUndos += 1;
      } else {
        const byId = new Map(facts.map((fact) => [fact.setId, { ...fact }]));
        const previous = byId.get(base.sets[index].setId);
        if (action === 3) {
          const skip = !previous?.skipped;
          if (skip) exercisedSkips += 1;
          else exercisedUnskips += 1;
          byId.set(base.sets[index].setId, {
            ...(previous || {}), setId: base.sets[index].setId,
            completed: false, edited: false, skipped: skip,
            completionOrder: null,
            ...(skip ? {} : { freezeOrder: null, prescribedTarget: null, editedTarget: null })
          });
        } else {
          byId.set(base.sets[index].setId, {
            ...(previous || {}), setId: base.sets[index].setId, completed: true,
            skipped: false, edited: false, load: 100, unit: "lb",
            reps: step === 0 ? 12 : step === 3 ? 8 : [5, 8, 10, 12, 14][random(5)],
            rpe: step === 0 ? 7 : step === 3 ? 10 : [7, 8, 10][random(3)],
            rpeSource: "typed"
          });
        }
        p = coach.reviseAfterSet(p, { at: "2026-01-20T12:01:00Z",
          sets: [...byId.values()] }, base.sets[index].setId);
      }
      facts = JSON.parse(JSON.stringify(p.exercises.flatMap((exercise) =>
        exercise.revisionReplay.facts)));
      const undoLocks = JSON.parse(JSON.stringify(p.exercises.flatMap((exercise) =>
        exercise.revisionReplay.undoLocks)));
      const state = { at: "2026-01-20T12:01:00Z", sets: facts, undoLocks };
      const fresh = coach.reviseAfterSet(base, state, "fresh-replay");
      assert.deepEqual(effectivePrescription(p), effectivePrescription(fresh),
        "seed " + seed + ", step " + step);
      facts.forEach((fact) => {
        const before = priorFacts.get(fact.setId);
        if ((before?.completed || before?.skipped || before?.edited)
          && (fact.completed || fact.skipped || fact.edited)) {
          assert.deepEqual(p.sets.find((row) => row.setId === fact.setId).target,
            prior.sets.find((row) => row.setId === fact.setId).target,
            "frozen target changed: seed " + seed + ", step " + step);
          assert.equal(fact.freezeOrder, before.freezeOrder);
        }
      });
      const ids = p.sets.flatMap((row) => row.revisions.map((revision) => revision.revisionId));
      assert.equal(new Set(ids).size, ids.length);
      assert(coach.validatePrescription(p).ok);
      assertStandingDownwardOrder(p, "seed " + seed + ", step " + step);
      exercisedFlags += flags030(p).length;
      assert.equal(JSON.stringify(coach.reviseAfterSet(p, state, "repeat")), JSON.stringify(p));
      assert.equal(JSON.stringify(coach.reviseAfterSet(p,
        { ...state, sets: facts.slice().reverse() }, "reordered")), JSON.stringify(p));
    }
    const finished = revise(p, p.sets.map((row, index) => actual(p, index, { reps: 10, rpe: 9 })));
    assertPreviewMatchesRealStart(finished, seededInput, false);
  }
  assert(exercisedFlags > 0, "Seeded replay exercises ready bounds and real flags");
  assert(exercisedUndos >= 3);
  assert(exercisedSkips >= 6);
  assert(exercisedUnskips >= 3);
});

test("subprocess failures expose errors and skip only when no child could start", () => {
  const messages = [];
  const denied = Object.assign(new Error("synthetic spawn denied"), { code: "EPERM" });
  assert.throws(() => runNode([], {}, () => ({ status: null, error: denied }),
    (message) => messages.push(message)), (error) => error.skip === true);
  assert.match(messages[0], /SPAWN ERROR EPERM.*synthetic spawn denied/);
  const child = runNode([], {}, () => ({ status: 1, pid: 123, stderr: "child failed" }));
  assert.equal(child.status, 1);
  const timeout = Object.assign(new Error("synthetic timeout"), { code: "ETIMEDOUT" });
  assert.throws(() => runNode([], {}, () => ({ status: null, pid: 123, error: timeout }),
    (message) => messages.push(message)), (error) => !error.skip && /ETIMEDOUT/.test(error.message));
});

test("current explanations omit hypothetical changes to already-completed targets", () => {
  const base = prescribe([], { roles: [role({ S: 3 })] });
  const hard = actual(base, 0, { reps: 5, rpe: 10 });
  let p = revise(base, [hard]);
  const second = actual(p, 1, { reps: 10, rpe: 8 });
  p = revise(p, [hard, second]);
  const corrected = revise(p, [{ ...hard, reps: 12, rpe: 7 }, second]);
  assert.equal(corrected.sets[1].target.reps, 9);
  assert.equal(corrected.exercises[0].reasonText, base.exercises[0].sessionStart.reasonText);
  assert(!corrected.exercises[0].codes.includes("add_reps"));
});

test("skipped rows freeze their revised target and consume rather than redirect the revision", () => {
  const base = prescribe([], { roles: [role({ S: 3 })] });
  const first = actual(base, 0, { reps: 8, rpe: 10 });
  const changed = revise(base, [first]);
  assert.deepEqual(changed.sets.map((row) => row.target.reps), [10, 9, 10]);
  const skip = { setId: base.sets[1].setId, completed: false, skipped: true };
  const frozen = revise(changed, [first, skip]);
  assert.deepEqual(frozen.sets.map((row) => row.target.reps), [10, 9, 10]);
  assert.equal(JSON.stringify(revise(frozen, [first, skip])), JSON.stringify(frozen));
  assert.equal(JSON.stringify(coach.undoRevision(frozen, skip.setId)), JSON.stringify(frozen));
  const corrected = revise(frozen, [{ ...first, reps: 12, rpe: 7 }, skip]);
  assert.deepEqual(corrected.sets.map((row) => row.target.reps), [10, 9, 10]);
  const disabled = coach.reviseAfterSet(corrected, {
    at: "2026-01-20T12:02:00Z", revisionEnabled: false,
    sets: [{ ...first, reps: 12, rpe: 7 }, skip]
  }, first.setId);
  assert.deepEqual(disabled.sets.map((row) => row.target.reps), [10, 9, 10]);
  const facts = corrected.exercises[0].revisionReplay.facts;
  const fresh = revise(base, facts);
  assert.deepEqual(effectivePrescription(corrected), effectivePrescription(fresh));
  assert(coach.validatePrescription(frozen).ok);
  const optionalBase = prescribe([], { roles: [role({ S: 4 })] });
  const hard = actual(optionalBase, 0, { reps: 5, rpe: 10 });
  const optional = revise(optionalBase, [hard]);
  assert.deepEqual(optional.exercises[0].optionalSetIds, [optional.sets[3].setId]);
  const skippedLast = revise(optional, [hard,
    { setId: optional.sets[3].setId, skipped: true }]);
  assert.deepEqual(skippedLast.exercises[0].optionalSetIds, []);
  assert.equal(skippedLast.sets[2].target.reps, 10);
});

test("skipping an upward-revised row freezes it even through corrections and status changes", () => {
  const base = prescribe([], { roles: [role({ S: 3 })] });
  const first = actual(base, 0, { reps: 12, rpe: 7 });
  let p = revise(base, [first]);
  const skip = { setId: base.sets[1].setId, completed: false, skipped: true };
  p = revise(p, [first, skip]);
  assert.deepEqual(p.sets.map((row) => row.target.reps), [10, 11, 10]);
  p = revise(p, [{ ...first, reps: 8, rpe: 10 }, skip]);
  assert.deepEqual(p.sets.map((row) => row.target.reps), [10, 11, 10]);
  const second = actual(p, 1, { reps: 11, rpe: 8 });
  p = revise(p, [{ ...first, reps: 8, rpe: 10 }, second]);
  assert.equal(p.sets[1].target.reps, 11);
  const edited = { ...second, completed: false, edited: true };
  p = revise(p, [{ ...first, reps: 12, rpe: 7 }, edited]);
  assert.equal(p.sets[1].target.reps, 11);
  assert(coach.validatePrescription(p).ok);
});

test("off-grid load steps select available loads within one increment at session start and between sets", () => {
  const upRoles = [role({ defaultLoad: { value: 103, unit: "lb" }, defaultReps: 12 })];
  const base = prescribe([], { roles: upRoles });
  const raised = revise(base, [actual(base, 0, { reps: 14, rpe: 7 })]);
  assert.equal(raised.sets[1].target.load, 105);
  assert.match(raised.exercises[0].reasonText, /\+2 lb/);
  assert(!codes(raised).includes("increment_too_coarse"));
  const start = prescribe([1, 2].map((i) => exposure(i, [12, 12], { load: 103 })),
    { roles: upRoles });
  assert.equal(start.sets[0].target.load, 105);
  assert.match(start.exercises[0].reasonText, /\+2 lb/);
  const downRoles = [role({ defaultLoad: { value: 103, unit: "lb" }, defaultReps: 8 })];
  const down = prescribe([], { roles: downRoles });
  const lowered = revise(down, [actual(down, 0, { reps: 6, rpe: 10 })]);
  assert.equal(lowered.sets[1].target.load, 100);
  assert.match(lowered.exercises[0].reasonText, /-3 lb/);
  const h = [exposure(1, [14, 14], { load: 103 }),
    exposure(2, [12, 12], { load: 103 }), exposure(3, [10, 10], { load: 103 })];
  const roles = [role({ rMin: 2, rMax: 20 })];
  const held = prescribe(h, { roles });
  h.push(exposure(4, [8, 8], { load: 103 }));
  const reduced = prescribe(h, { roles, state: stateOf(held) });
  assert.equal(reduced.sets[0].target.load, 100);
  assert.match(reduced.exercises[0].reasonText, /-3 lb/);
  for (const unit of ["lb", "kg"]) {
    const historyUnit = unit === "kg" ? "lb" : "kg";
    const rawLoad = unit === "kg" ? 103 / 2.2046226218 : 103 * 2.2046226218;
    const roles = [role({
      defaultLoad: { value: rawLoad, unit }, defaultReps: 12,
      increment: { value: 5, unit: historyUnit }
    })];
    const mixed = prescribe([], { roles });
    const q = revise(mixed, [actual(mixed, 0, { reps: 14, rpe: 7 })]);
    assert.equal(q.sets[1].target.unit, historyUnit);
    assert.equal(q.sets[1].target.load, 105);
    assert(coach.validatePrescription(q).ok);
  }
});

test("shared load-step holds name the actual cap or lack of an available load", () => {
  const roles = [role({ defaultLoad: { value: 96, unit: "lb" },
    defaultReps: 12, increment: { value: 10, unit: "lb" } })];
  const base = prescribe([], { roles });
  const between = revise(base, [actual(base, 0, { reps: 14, rpe: 7 })]);
  const start = prescribe([1, 2].map((i) => exposure(i, [12, 12], { load: 96 })), { roles });
  assert.equal(between.sets[1].target.load, 96);
  assert.match(between.exercises[0].reasonText, /10 lb increment exceeds the 10% increase cap/);
  assert.equal(between.exercises[0].reasonText, start.exercises[0].reasonText);
  const reductionRoles = [role({ defaultLoad: { value: 10, unit: "lb" },
    defaultReps: 8, increment: { value: 2.5, unit: "lb" } })];
  const reduction = prescribe([], { roles: reductionRoles });
  const reduced = revise(reduction, [actual(reduction, 0, { reps: 6, rpe: 10 })]);
  assert.match(reduced.exercises[0].reasonText, /2.5 lb increment exceeds the 5% reduction cap/);
  const noLoad = prescribe([], { roles: [role({
    defaultLoad: { value: 0, unit: "lb" }, defaultReps: 12
  })] });
  const unavailable = revise(noLoad, [actual(noLoad, 0, { reps: 14, rpe: 7 })]);
  assert.match(unavailable.exercises[0].reasonText, /no available load/);
  assert.doesNotMatch(unavailable.exercises[0].reasonText, /10%|5%|anchor bound/);
});

test("skipping a downward-revised row preserves the no-increase restriction", () => {
  for (const defaultReps of [10, 8]) {
    const base = prescribe([], { roles: [role({ S: 4, defaultReps })] });
    const first = actual(base, 0, { reps: defaultReps - 2, rpe: 10 });
    let p = revise(base, [first]);
    const downTarget = JSON.parse(JSON.stringify(p.sets[1].target));
    const skip = { setId: p.sets[1].setId, completed: false, skipped: true };
    p = revise(p, [first, skip]);
    const third = actual(p, 2, { reps: defaultReps + 2, rpe: 7 });
    p = revise(p, [first, skip, third]);
    assert.deepEqual(p.sets[1].target, downTarget);
    assert.deepEqual(p.sets[3].target, base.sets[3].anchor);
    assert(!codes(p).includes("add_reps"));
    const facts = p.exercises[0].revisionReplay.facts;
    assert(facts[0].completionOrder < facts[1].freezeOrder);
    assert(facts[1].freezeOrder < facts[2].completionOrder);
    const fresh = revise(base, facts);
    assert.deepEqual(effectivePrescription(p), effectivePrescription(fresh));
    if (defaultReps === 10) {
      assert.deepEqual(p.sets.map((row) => row.target.reps), [10, 9, 10, 10]);
    } else {
      assert.equal(p.sets[1].target.load, 95);
    }
  }
});

test("a row skipped before the triggering completion is bypassed for the next untouched row", () => {
  const base = prescribe([], { roles: [role({ S: 3 })] });
  const skip = { setId: base.sets[1].setId, completed: false, skipped: true };
  let p = revise(base, [skip]);
  const first = actual(p, 0, { reps: 8, rpe: 10 });
  p = revise(p, [first, skip]);
  assert.deepEqual(p.sets.map((row) => row.target.reps), [10, 10, 9]);
  const facts = p.exercises[0].revisionReplay.facts;
  assert(facts[1].freezeOrder < facts[0].completionOrder);
  assert.deepEqual(effectivePrescription(p), effectivePrescription(revise(base, facts)));
  const explicit = revise(base, [
    { ...first, completionOrder: 1, freezeOrder: 1 },
    { ...skip, freezeOrder: 0 }
  ]);
  assert.deepEqual(explicit.sets.map((row) => row.target.reps), [10, 10, 9]);
  const easy = revise(p, [{ ...first, reps: 12, rpe: 7 }, skip]);
  assert.deepEqual(easy.sets.map((row) => row.target.reps), [10, 10, 11]);
  for (const frozen of [
    { setId: base.sets[1].setId, edited: true },
    actual(base, 1, { reps: 10, rpe: 8 })
  ]) {
    const before = revise(base, [frozen]);
    const after = revise(before, [first, frozen]);
    assert.deepEqual(after.sets.map((row) => row.target.reps), [10, 10, 9]);
  }
});

test("supported stored engine profiles validate their own fact shapes without upgrading", () => {
  const legacyVersion = "comprehensive-fitness-coach-engine/1.0.3";
  assert.deepEqual(coach.SUPPORTED_ENGINE_VERSIONS, [legacyVersion, "comprehensive-fitness-coach-engine/1.0.4", coach.ENGINE_VERSION]);
  assert(Object.isFrozen(coach.SUPPORTED_ENGINE_VERSIONS));
  assert.deepEqual(coach.validatePrescription(prescribe([])), { ok: true, errors: [], archived: false });
  for (const name of ["start", "revised"]) {
    const archived = JSON.parse(fs.readFileSync(path.join(__dirname,
      "../tests/fixtures/coach-prescription-1.0.3-" + name + ".json"), "utf8"));
    const before = JSON.stringify(archived);
    assert.deepEqual(coach.validatePrescription(archived), { ok: true, errors: [], archived: true });
    assert.equal(JSON.stringify(archived), before);
    assert(archived.exercises.every((exercise) => exercise.revisionReplay.facts
      .every((fact) => !Object.hasOwn(fact, "freezeOrder"))));
  }
  const legacy = require("../tests/fixtures/coach-prescription-1.0.3-revised.json");
  const changed = (base, change) => {
    const copy = JSON.parse(JSON.stringify(base));
    change(copy, copy.exercises[0].revisionReplay.facts[0]);
    const replay = copy.exercises[0].revisionReplay;
    replay.factsDigest = coach.stableDigest({ facts: replay.facts, undoLocks: replay.undoLocks, enabled: replay.enabled });
    return copy;
  };
  for (const order of [null, -2.5, 0, 1.25]) {
    assert(coach.validatePrescription(changed(legacy, (_copy, fact) => { fact.completionOrder = order; })).ok);
  }
  for (const change of [
    (_copy, fact) => { fact.freezeOrder = 0; },
    (_copy, fact) => { delete fact.completionOrder; },
    (_copy, fact) => { fact.completionOrder = "1"; },
    (_copy, fact) => { fact.completionOrder = Infinity; },
    (_copy, fact) => { fact.extra = true; },
    (copy) => { copy.contractVersion = "comprehensive-fitness-coach/1.1.0"; },
    (copy) => { copy.parameterVersion = "unknown"; }
  ]) {
    // Nonfinite facts cannot be digested; the validator must reject them directly.
    const copy = JSON.parse(JSON.stringify(legacy));
    change(copy, copy.exercises[0].revisionReplay.facts[0]);
    const replay = copy.exercises[0].revisionReplay;
    if (replay.facts[0].completionOrder !== Infinity) {
      replay.factsDigest = coach.stableDigest({ facts: replay.facts, undoLocks: replay.undoLocks, enabled: replay.enabled });
    }
    assert.equal(coach.validatePrescription(copy).ok, false);
  }
  for (const version of ["comprehensive-fitness-coach-engine/9.0.0", "unknown", "__proto__",
    [legacyVersion], [coach.ENGINE_VERSION], null, 104]) {
    const copy = JSON.parse(JSON.stringify(legacy));
    copy.engineVersion = version;
    assert.equal(coach.validatePrescription(copy).ok, false);
    assert.equal(coach.validatePrescription(copy).archived, false);
  }
  const current = revise(prescribe([]), [actual(prescribe([]), 0)]);
  for (const change of [
    (_copy, fact) => { delete fact.freezeOrder; },
    (_copy, fact) => { fact.freezeOrder = -1; },
    (_copy, fact) => { fact.freezeOrder = 0.5; },
    (_copy, fact) => { fact.freezeOrder = null; },
    (_copy, fact) => { fact.completionOrder = -2.5; },
    (_copy, fact) => { fact.completionOrder = null; },
    (_copy, fact) => { fact.freezeOrder = fact.completionOrder + 1; }
  ]) assert.equal(coach.validatePrescription(changed(current, change)).ok, false);
});

test("archived prescriptions refuse revision, replay and every undo path without mutation", () => {
  for (const name of ["start", "revised"]) {
    const archived = JSON.parse(fs.readFileSync(path.join(__dirname,
      "../tests/fixtures/coach-prescription-1.0.3-" + name + ".json"), "utf8"));
    const before = JSON.stringify(archived);
    const state = { at: "2026-11-03T18:00:00Z", sets: archived.exercises.flatMap((exercise) => exercise.revisionReplay.facts) };
    const beforeState = JSON.stringify(state);
    assert.throws(() => coach.reviseAfterSet(archived, state, archived.sets[0].setId), TypeError);
    assert.throws(() => coach.reviseAfterSet(archived, state, "fresh-replay"), TypeError);
    for (const setId of [...archived.sets.map((row) => row.setId), "missing-row"]) {
      assert.throws(() => coach.undoRevision(archived, setId), TypeError);
    }
    assert.equal(JSON.stringify(archived), before);
    assert.equal(JSON.stringify(state), beforeState);
  }
});

function relativeHintScenario() {
  const base = prescribe([], { roles: [role({ S: 8 })] });
  const frozen = [4, 5, 6, 7].map((index) => ({ setId: base.sets[index].setId,
    ...(index === 4 ? { edited: true } : { skipped: true }) }));
  let prior = revise(base, frozen);
  prior = revise(prior, [...frozen, { setId: base.sets[0].setId, edited: true }]);
  const first = actual(prior, 0, { completionOrder: 1 });
  prior = revise(prior, [...frozen, first]);
  const earlier = actual(prior, 2, { reps: 12, rpe: 7, completionOrder: 2 });
  const later = actual(prior, 1, { reps: 8, rpe: 10, completionOrder: 3 });
  return { base, prior, frozen, first, earlier, later };
}

test("new completions honor relative hints below the stored maximum and match one-at-a-time delivery", () => {
  const { base, prior, frozen, first, earlier, later } = relativeHintScenario();
  const storedMaximum = Math.max(...prior.exercises[0].revisionReplay.facts
    .flatMap((fact) => [fact.freezeOrder ?? -1, fact.completionOrder ?? -1]));
  assert(earlier.completionOrder < storedMaximum && later.completionOrder < storedMaximum);
  const batch = revise(prior, [first, later, earlier, ...frozen]);
  const single = revise(revise(prior, [first, earlier, ...frozen]), [first, later, earlier, ...frozen]);
  const facts = batch.exercises[0].revisionReplay.facts;
  assert(facts[2].completionOrder < facts[1].completionOrder);
  assert.equal(batch.sets[3].target.reps, 9);
  assert.deepEqual(effectivePrescription(batch), effectivePrescription(single));
  assert.deepEqual(effectivePrescription(batch), effectivePrescription(revise(base, facts)));
});

test("new ordinals exceed every stored ordinal regardless of hint magnitudes", () => {
  const { prior, frozen, first, earlier, later } = relativeHintScenario();
  const maximum = Math.max(...prior.exercises[0].revisionReplay.facts
    .flatMap((fact) => [fact.freezeOrder ?? -1, fact.completionOrder ?? -1]));
  const next = revise(prior, [first, later, earlier, ...frozen]);
  for (const index of [1, 2]) {
    const fact = next.exercises[0].revisionReplay.facts[index];
    assert(fact.freezeOrder > maximum);
    assert(fact.completionOrder > maximum);
    assert(fact.freezeOrder <= fact.completionOrder);
  }
  const small = prescribe([]);
  const hugeHint = revise(small, [actual(small, 0, { completionOrder: 1000000 })]);
  const hugeFact = hugeHint.exercises[0].revisionReplay.facts[0];
  assert(hugeFact.freezeOrder <= hugeFact.completionOrder);
  assert(hugeFact.completionOrder < 1000000, "A relative hint never reserves its absolute ordinal");
});

test("stored ordinals are immutable across later calls and conflicting hints", () => {
  const { prior, frozen, first, earlier, later } = relativeHintScenario();
  const next = revise(prior, [first, later, earlier, ...frozen]);
  const facts = next.exercises[0].revisionReplay.facts;
  const corrected = revise(next, facts.map((fact) => ({ ...fact,
    completionOrder: fact.completed ? 1000 : null,
    freezeOrder: fact.completed || fact.edited || fact.skipped ? 2000 : null,
    ...(fact.setId === first.setId ? { reps: 11 } : {}) })));
  for (let index = 0; index < facts.length; index += 1) {
    const after = corrected.exercises[0].revisionReplay.facts[index];
    assert.equal(after.completionOrder, facts[index].completionOrder);
    assert.equal(after.freezeOrder, facts[index].freezeOrder);
  }
});

test("new event hints use freeze-first ties and array-order fallbacks", () => {
  const base = prescribe([], { roles: [role({ S: 6 })] });
  const next = revise(base, [
    actual(base, 0, { completionOrder: 4 }),
    actual(base, 1, { completionOrder: 4 }),
    { setId: base.sets[2].setId, edited: true, freezeOrder: 4 },
    actual(base, 3),
    { setId: base.sets[4].setId, skipped: true },
    actual(base, 5)
  ]);
  const facts = next.exercises[0].revisionReplay.facts;
  assert(facts[4].freezeOrder < facts[2].freezeOrder);
  assert(facts[2].freezeOrder < facts[0].completionOrder);
  assert(facts[0].completionOrder < facts[1].completionOrder);
  assert(facts[1].completionOrder < facts[3].completionOrder);
  assert(facts[3].completionOrder < facts[5].completionOrder);
});

test("a new freeze precedes an earlier-array completion with the same relative hint", () => {
  const base = prescribe([], { roles: [role({ S: 3 })] });
  const prior = revise(base, [{ setId: base.sets[0].setId, edited: true }]);
  const next = revise(prior, [
    actual(prior, 0, { reps: 12, rpe: 7, completionOrder: 4 }),
    actual(prior, 1, { reps: 10, rpe: 8, completionOrder: 4 })
  ]);
  const facts = next.exercises[0].revisionReplay.facts;
  assert(facts[1].freezeOrder < facts[0].completionOrder);
  assert(facts[0].completionOrder < facts[1].completionOrder);
  assert.deepEqual(next.sets[1].target, base.sets[1].anchor, "The tied row freezes before the earlier completion can revise it");
  assert.deepEqual(effectivePrescription(next), effectivePrescription(revise(base, facts)));
});

function plain030(value) { return JSON.parse(JSON.stringify(value)); }

function boundsHistory(count = 10, reps = [10, 10], options = {}) {
  return Array.from({ length: count }, (_, index) => {
    const result = exposure(index + 1, typeof reps === "function" ? reps(index) : reps, { rpe: 9, ...options });
    result.date = new Date(Date.UTC(2026, 3, 1 - count + index)).toISOString().slice(0, 10);
    return result;
  });
}

function boundsInput(history = boundsHistory(), options = {}) {
  return input(history, { ...options, session: {
    createdAt: "2026-04-01T12:00:00Z", date: "2026-04-01", ...(options.session || {})
  } });
}

function boundsStart(history, options) { return coach.prescribeSession(boundsInput(history, options)); }
function exercise030(p) { return p.exercises[0]; }
function flags030(p) { return exercise030(p).bounds.flags; }
function suggestion030(p) { return exercise030(p).nextAction.thisSession; }
function core030(p) {
  return { sets: p.sets, stableTargets: p.stableTargets, exercises: p.exercises.map((exercise) => ({
    codes: exercise.codes, reasonText: exercise.reasonText, optionalSetIds: exercise.optionalSetIds,
    deteriorationEpisode: exercise.deteriorationEpisode, addedSetExperiment: exercise.addedSetExperiment,
    sessionStart: exercise.sessionStart, plannedSetCount: exercise.plannedSetCount
  })) };
}

function assertStandingDownwardOrder(p, label = "standing downward target") {
  for (const exercise of p.exercises) {
    const rows = p.sets.filter((row) => row.exerciseId === exercise.exerciseId);
    const facts = new Map(exercise.revisionReplay.facts.map((fact) => [fact.setId, fact]));
    const downward = (target, anchor) => target && (target.reps < anchor.reps
      || (coach.physicalLoad(target.load, target.unit) !== null && coach.physicalLoad(anchor.load, anchor.unit) !== null
        && coach.physicalLoad(target.load, target.unit) < coach.physicalLoad(anchor.load, anchor.unit) - 1e-8));
    const orders = [];
    for (const row of rows) {
      const fact = facts.get(row.setId);
      if (fact && downward(fact.completed || fact.skipped ? fact.prescribedTarget : fact.edited ? fact.editedTarget : null, row.anchor)) {
        assert(Number.isSafeInteger(fact.downwardIssueOrder), label + ": frozen reduction must retain its issue event");
        orders.push(fact.downwardIssueOrder);
      }
      const lock = exercise.revisionReplay.undoLocks.find((entry) => entry.setId === row.setId);
      if (lock && downward(lock.target, row.anchor)) {
        assert(Number.isSafeInteger(lock.downwardIssueOrder), label + ": downward undo lock must retain its issue event");
        orders.push(lock.downwardIssueOrder);
      }
    }
    if (!orders.length) continue;
    const first = Math.min(...orders);
    for (const row of rows) for (const revision of row.revisions) {
      if (revision.undone || revision.superseded || !["add_reps", "add_load"].includes(revision.code)) continue;
      const source = facts.get(revision.afterSetId);
      if (source?.completionOrder !== null && source?.completionOrder !== undefined) {
        assert(source.completionOrder <= first, label + ": upward source follows a standing reduction");
      }
    }
  }
}

function exposure030(p, metadata) {
  const stable = p.stableTargets[0];
  const facts = new Map(p.exercises[0].revisionReplay.facts.map((fact) => [fact.setId, fact]));
  return { exposureId: metadata.exposureId, variantIdentity: stable.variantIdentity,
    targetVersion: stable.targetVersion, date: metadata.date, completed: true,
    isDeload: Boolean(metadata.isDeload), sessionIsDeload: Boolean(metadata.sessionIsDeload),
    sets: p.sets.filter((row) => row.exerciseId === stable.exerciseId).flatMap((row) => {
      const fact = facts.get(row.setId);
      if (!fact?.completed || fact.skipped || !Number.isInteger(fact.reps) || fact.reps <= 0
        || ["warmup", "drop", "deload", "unknown"].includes(row.role)) return [];
      return [{ setId: row.setId, role: row.role, position: row.position, sequenceIndex: row.sequenceIndex,
        load: fact.load, unit: fact.unit, reps: fact.reps, rpe: fact.rpe, rpeSource: fact.rpeSource,
        targetReps: fact.prescribedTarget?.reps ?? null, resistanceType: stable.resistanceType, completed: true, skipped: false }];
    }) };
}

function preview030(p, original, options = {}) {
  const metadata = { exerciseId: p.stableTargets[0].exerciseId, exposureId: "current-exposure",
    date: original.date, isDeload: Boolean(original.exercises[0].isDeload), sessionIsDeload: Boolean(original.isDeload) };
  const next = plain030(original);
  next.sessionId = "next"; next.evaluationId = "next-evaluation";
  next.date = new Date(Date.parse(original.date) + 86400000).toISOString().slice(0, 10);
  next.createdAt = next.date + "T12:00:00Z";
  const settings = { at: original.date + "T13:00:00Z", final: false, exposures: [metadata], ...options };
  return { prescription: coach.previewNextSession(p, next, settings), nextInput: next, metadata, settings };
}

function assertPreviewMatchesRealStart(p, original, final) {
  const { prescription: stored, nextInput, metadata } = preview030(p, original, { final });
  const preview = stored.exercises[0].nextAction.nextSession;
  assert(preview, "Finished exercise has a preview");
  const real = plain030(nextInput);
  real.readiness = "usual"; real.resolverAction = null; real.isDeload = false;
  real.injurySkippedDates = (original.injurySkippedDates || []).filter((date) => date.slice(0, 10) <= metadata.date.slice(0, 10));
  delete real.recoveryContext;
  real.exercises[0].isDeload = false;
  real.exercises[0].history.push(exposure030(p, metadata));
  real.exercises[0].state = stateOf(p);
  const next = coach.prescribeSession(real);
  const targets = next.sets.filter((row) => !["warmup", "drop", "deload", "unknown"].includes(row.role) && row.target)
    .map((row) => ({ role: row.role, position: row.position, ...row.anchor }));
  assert.deepEqual(preview.targets, targets);
  assert.deepEqual(preview.codes, next.exercises[0].sessionStart.codes);
  assert.equal(preview.plannedSetCount, next.exercises[0].plannedSetCount);
  return stored;
}

test("a frozen reduction blocks later increases from its issue event after a correction", () => {
  const base = prescribe([], { roles: [role({ S: 4 })] });
  let first = actual(base, 0, { reps: 8, rpe: 10 });
  let p = revise(base, [first]);
  assert.deepEqual(p.sets.map((row) => row.target.reps), [10, 9, 10, 10]);
  const third = actual(p, 2, { reps: 12, rpe: 7 });
  p = revise(p, [first, third]);
  const skip = { setId: p.sets[1].setId, skipped: true };
  p = revise(p, [first, third, skip]);
  first = { ...first, reps: 10, rpe: 7 };
  p = revise(p, [first, third, skip]);
  assert.deepEqual(p.sets.map((row) => row.target.reps), [10, 9, 10, 10]);
  const facts = p.exercises[0].revisionReplay.facts;
  assert.equal(facts[1].downwardIssueOrder, facts[0].completionOrder);
  assert(facts[1].downwardIssueOrder < facts[2].completionOrder);
  assert(facts[2].completionOrder < facts[1].freezeOrder);
  assertStandingDownwardOrder(p);
  assert.deepEqual(effectivePrescription(p), effectivePrescription(revise(base, facts)));
});

test("an increase issued before a later frozen reduction survives a correction", () => {
  const base = prescribe([], { roles: [role({ S: 4 })] });
  const first = actual(base, 0, { reps: 12, rpe: 7 });
  let p = revise(base, [first]);
  let third = actual(p, 2, { reps: 8, rpe: 10 });
  p = revise(p, [first, third]);
  const skip = { setId: p.sets[3].setId, skipped: true };
  p = revise(p, [first, third, skip]);
  third = { ...third, reps: 10, rpe: 7 };
  p = revise(p, [first, third, skip]);
  assert.deepEqual(p.sets.map((row) => row.target.reps), [10, 11, 10, 9]);
  assert(p.sets[1].revisions.some((revision) => revision.code === "add_reps" && !revision.superseded && !revision.undone));
  assertStandingDownwardOrder(p);
  assert.deepEqual(effectivePrescription(p), effectivePrescription(revise(base, p.exercises[0].revisionReplay.facts)));
});

test("downward undo locks preserve the original issue event without suppressing earlier increases", () => {
  const base = prescribe([], { roles: [role({ S: 4 })] });
  const first = actual(base, 0, { reps: 12, rpe: 7 });
  let p = revise(base, [first]);
  let third = actual(p, 2, { reps: 5, rpe: 10 });
  p = revise(p, [first, third]);
  p = coach.undoRevision(p, p.sets[3].setId);
  const lock = p.exercises[0].revisionReplay.undoLocks[0];
  assert.equal(lock.target.reps, 9);
  assert.equal(lock.downwardIssueOrder, p.exercises[0].revisionReplay.facts[2].completionOrder);
  const originalIssueOrder = lock.downwardIssueOrder;
  const lockedPrescription = p, beforeReplay = JSON.stringify(p);
  third = { ...third, reps: 10, rpe: 7 };
  p = revise(p, [first, third]);
  assert.equal(JSON.stringify(lockedPrescription), beforeReplay, "Default undo-lock normalization cannot mutate its input");
  assert.equal(p.exercises[0].revisionReplay.undoLocks[0].downwardIssueOrder, originalIssueOrder);
  assert.equal(JSON.stringify(revise(p, p.exercises[0].revisionReplay.facts)), JSON.stringify(p), "Unchanged facts are byte-idempotent with a standing downward lock");
  assert.deepEqual(p.sets.map((row) => row.target.reps), [10, 11, 10, 9]);
  assertStandingDownwardOrder(p);
  const fresh = coach.reviseAfterSet(base, { at: "2026-01-20T12:01:00Z", sets: p.exercises[0].revisionReplay.facts,
    undoLocks: p.exercises[0].revisionReplay.undoLocks });
  assert.deepEqual(effectivePrescription(p), effectivePrescription(fresh));
});

test("a skip at ordinal zero cannot invert a new hinted freeze and completion", () => {
  const base = prescribe([], { roles: [role({ S: 3 })] });
  const skip = { setId: base.sets[1].setId, skipped: true };
  const prior = revise(base, [skip]);
  assert.equal(prior.exercises[0].revisionReplay.facts[1].freezeOrder, 0);
  const next = revise(prior, [skip, actual(prior, 0, { freezeOrder: 0, completionOrder: 1 })]);
  const fact = next.exercises[0].revisionReplay.facts[0];
  assert(fact.freezeOrder <= fact.completionOrder);
  assert(coach.validatePrescription(next).ok);
});

test("all supported stored triples keep their own shapes and archived engines refuse preview", () => {
  assert.equal(coach.COACH_CONTRACT_VERSION, "comprehensive-fitness-coach/1.1.0");
  assert.equal(coach.ENGINE_VERSION, "comprehensive-fitness-coach-engine/1.1.0");
  assert.equal(coach.PARAMETER_VERSION, "comprehensive-fitness-coach-parameters/1.1.0");
  for (const version of ["1.0.3", "1.0.4"]) {
    const archived = require("../tests/fixtures/coach-prescription-" + version + "-revised.json");
    assert.deepEqual(coach.validatePrescription(archived), { ok: true, archived: true, errors: [] });
    const before = JSON.stringify(archived);
    assert(!Object.hasOwn(archived, "recoveryShadow"));
    assert(!Object.hasOwn(archived.exercises[0], "bounds"));
    assert(!Object.hasOwn(archived.exercises[0], "nextAction"));
    assert.throws(() => coach.previewNextSession(archived, input([]), { at: "2026-04-01T12:00:00Z", final: true, exposures: [] }), TypeError);
    for (const field of ["contractVersion", "parameterVersion"]) {
      const copy = plain030(archived); copy[field] = field === "contractVersion" ? coach.COACH_CONTRACT_VERSION : coach.PARAMETER_VERSION;
      assert.equal(coach.validatePrescription(copy).ok, false, "Mixed stored version triple");
      assert.throws(() => coach.reviseAfterSet(copy, { at: "2026-04-01T12:00:00Z", sets: [] }), TypeError);
      assert.throws(() => coach.undoRevision(copy, "missing"), TypeError);
      assert.throws(() => coach.previewNextSession(copy, input([]), { at: "2026-04-01T12:00:00Z", final: true, exposures: [] }), TypeError);
    }
    assert.equal(JSON.stringify(archived), before);
  }
});



test("bounds parameters are explicit uncalibrated settings and frozen baselines keep per-position samples", () => {
  const parameters = coach.COACH_PARAMETERS_V1;
  for (const key of ["boundsWindow", "boundsMinimumSamples", "boundsSpreadFloor", "boundsRelativeFloor", "boundsWidth", "boundsLoadTolerance", "backoffFraction"]) {
    assert(Number.isFinite(parameters[key]) && parameters[key] > 0, key);
  }
  const history = boundsHistory(parameters.boundsMinimumSamples + 2, [12, 8, 8, 8], { rpe: 10 });
  const start = boundsStart(history, { roles: [role({ S: 4 })] });
  const bounds = start.exercises[0].bounds;
  assert.equal(bounds.status, "ready");
  const drops = bounds.baselines.filter((entry) => entry.metric === "set_drop");
  assert.deepEqual(drops.map((entry) => [entry.position, entry.center, entry.spread]), [[1, -4, 0], [2, 0, 0], [3, 0, 0]]);
  assert(bounds.baselines.every((entry) => entry.sampleSize <= parameters.boundsWindow));
  assert(bounds.baselines.filter((entry) => entry.metric === "vs_last").every((entry) => entry.position === null));
  assert.equal(bounds.reference.length, 4);
  assert(bounds.reference.every((entry) => entry.exposureId === history.at(-1).exposureId));
  const completed = revise(start, start.sets.map((row, index) => actual(start, index, { reps: [12, 8, 8, 8][index], rpe: 9 })));
  assert.deepEqual(flags030(completed), [], "Ten identical 12,8,8,8 exposures make the same drop normal");
  assert.deepEqual(start.exercises[0].bounds, bounds, "Replay leaves session-start bounds untouched");
});

test("bounds median and MAD retain raw spread, round four decimals and cap each sample window", () => {
  const minimum = coach.COACH_PARAMETERS_V1.boundsMinimumSamples;
  const values = Array.from({ length: minimum }, (_, index) => index - Math.floor(minimum / 2));
  const history = boundsHistory(minimum, (index) => [20, 20 + values[index]], { rpe: 10 });
  const start = boundsStart(history, { roles: [role({ rMin: 1, rMax: 40 })] });
  const drop = start.exercises[0].bounds.baselines.find((entry) => entry.metric === "set_drop");
  const median = (sample) => { const sorted = sample.slice().sort((a, b) => a - b); const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2; };
  const center = median(values);
  assert.equal(drop.center, Number(center.toFixed(4)));
  assert.equal(drop.spread, Number((1.4826 * median(values.map((value) => Math.abs(value - center)))).toFixed(4)));
  const window = coach.COACH_PARAMETERS_V1.boundsWindow;
  const long = boundsStart(boundsHistory(window + 5, (index) => [20, 20 + index % 3], { rpe: 10 }), { roles: [role({ rMin: 1, rMax: 40 })] });
  assert(long.exercises[0].bounds.baselines.every((entry) => entry.sampleSize <= window));
  assert.equal(long.exercises[0].bounds.baselines.find((entry) => entry.metric === "set_drop").sampleSize, window);
});

test("bounds need their own minimum sample count and use the last usable exposure of each role", () => {
  const minimum = coach.COACH_PARAMETERS_V1.boundsMinimumSamples;
  const short = boundsStart(boundsHistory(minimum - 1, [10], { rpe: 10 }), { roles: [role({ S: 1 })] });
  assert.equal(short.exercises[0].bounds.status, "insufficient_history");
  assert.deepEqual(short.exercises[0].bounds.baselines, []);
  assert.equal(short.exercises[0].bounds.reference.length, 1);
  const split = boundsHistory(minimum + 1, [10], { rpe: 10 });
  split.at(-1).sets[0].role = "backoff";
  const twoRoles = boundsStart(split, { roles: [role({ S: 1 }), role({ role: "backoff", S: 1 })] });
  const straight = twoRoles.exercises[0].bounds.reference.find((entry) => entry.role === "straight");
  const backoff = twoRoles.exercises[0].bounds.reference.find((entry) => entry.role === "backoff");
  assert.equal(straight.exposureId, split.at(-2).exposureId);
  assert.equal(backoff.exposureId, split.at(-1).exposureId);
});

test("bounds exclude later injury and layoff reentry pairs and mismatched arithmetic loads", () => {
  const minimum = coach.COACH_PARAMETERS_V1.boundsMinimumSamples;
  const history = boundsHistory(minimum + 1, [10], { rpe: 10 });
  const injury = boundsStart(history, { roles: [role({ S: 1 })], session: { injurySkippedDates: [history.at(-1).date] } });
  assert(!injury.exercises[0].bounds.baselines.some((entry) => entry.metric === "vs_last"));
  const spaced = plain030(history);
  spaced.forEach((entry, index) => { entry.date = new Date(Date.UTC(2026, 2, 30) - (spaced.length - index - 1) * 40 * 86400000).toISOString().slice(0, 10); });
  const layoff = boundsStart(spaced, { roles: [role({ S: 1 })] });
  assert(!layoff.exercises[0].bounds.baselines.some((entry) => entry.metric === "vs_last"));
  const changing = boundsHistory(minimum + 2, [10], { rpe: 10 });
  changing.forEach((entry, index) => { entry.sets[0].load = index % 2 ? 150 : 100; });
  const mismatch = boundsStart(changing, { roles: [role({ S: 1 })] });
  assert(!mismatch.exercises[0].bounds.baselines.some((entry) => entry.metric === "vs_last"));
});

test("not-evaluated bounds have no baselines, references or flags for excluded exercises", () => {
  const history = boundsHistory();
  const cases = [
    { session: { isDeload: true } }, { exerciseDeload: true },
    { session: { injurySkippedDates: ["2026-04-01"] } },
    { session: { date: "2026-06-01", createdAt: "2026-06-01T12:00:00Z" } },
    { session: { resolverAction: { code: "stop_or_skip_work" } } },
    { resistanceType: "duration" }, { roles: [role({ role: "unknown" })] },
    { roles: [role(), role({ role: "deload", S: 1 })] }
  ];
  for (const options of cases) {
    const bounds = boundsStart(history, options).exercises[0].bounds;
    assert.deepEqual(bounds, { status: "not_evaluated", baselines: [], reference: [], flags: [] });
  }
});

test("older history can change baselines without changing section-three/four decisions", () => {
  const original = boundsHistory(14, [10, 10], { rpe: 10 });
  const changed = plain030(original);
  changed.slice(0, -5).forEach((entry) => { entry.sets[1].reps = 11; });
  const carried = stateOf(boundsStart(original));
  carried.deteriorationEpisode.lastExposureId = original.at(-2).exposureId;
  carried.addedSetExperiment.forEach((entry) => { entry.lastExposureId = original.at(-2).exposureId; });
  const first = boundsStart(original, { state: carried });
  const second = boundsStart(changed, { state: carried });
  assert.deepEqual(core030(first), core030(second));
  assert.notDeepEqual(first.exercises[0].bounds.baselines, second.exercises[0].bounds.baselines);
});

test("flags use exactly one metric, strict raw bands, provenance and deterministic plain text", () => {
  const start = boundsStart(boundsHistory(10, [20, 20], { rpe: 10 }), { roles: [role({ rMin: 1, rMax: 40 })] });
  const width = coach.COACH_PARAMETERS_V1.boundsWidth * Math.max(coach.COACH_PARAMETERS_V1.boundsSpreadFloor,
    coach.COACH_PARAMETERS_V1.boundsRelativeFloor * 20);
  for (const edge of [20 - width, 20 + width].filter(Number.isInteger)) {
    assert.deepEqual(flags030(revise(start, [actual(start, 0, { reps: edge, rpe: 9 })])), []);
  }
  const below = revise(start, [actual(start, 0, { reps: 1, rpe: 9 })]);
  assert.equal(flags030(below).length, 1);
  assert.equal(flags030(below)[0].metric, "vs_last");
  assert.equal(flags030(below)[0].direction, "below");
  assert.equal(flags030(below)[0].comparedSetId, null);
  assert.equal(flags030(below)[0].comparedExposureId, start.exercises[0].bounds.reference[0].exposureId);
  assert.match(flags030(below)[0].text, /^Set 1: 1 reps is below your usual range against last time \(/);
  assert(!/[<>\n]/.test(flags030(below)[0].text));
  assert.deepEqual(flags030(revise(start, [actual(start, 0, { reps: 1, rpe: 6, rpeSource: "typed" })])), []);
  assert.equal(flags030(revise(start, [actual(start, 0, { reps: 1, rpe: 6, rpeSource: "unknown" })]))[0].direction, "below");
  const above = revise(start, [actual(start, 0, { reps: 40, rpe: 9 })]);
  assert.equal(flags030(above)[0].direction, "above");
  assert.equal(flags030(above)[0].metric, "vs_last");
});

test("set-drop flags use the matching adjacent pair only when vs-last cannot be computed", () => {
  const start = boundsStart(boundsHistory(10, [20, 20, 20], { rpe: 10 }), { roles: [role({ S: 3, rMin: 1, rMax: 40 })] });
  const p = revise(start, [actual(start, 0, { load: 200, reps: 20, rpe: 9 }), actual(start, 1, { load: 200, reps: 1, rpe: 9 })]);
  assert.equal(flags030(p).length, 1);
  const flag = flags030(p)[0];
  assert.equal(flag.metric, "set_drop");
  assert.equal(flag.comparedSetId, start.sets[0].setId);
  assert.equal(flag.comparedExposureId, null);
  assert.equal(flag.expected, 20);
  assert.match(flag.text, /^Set 2: -19 reps from set 1 is below your usual set-to-set change \(/);
  const missing = revise(start, [actual(start, 1, { load: 200, reps: 1, rpe: 9 })]);
  assert.deepEqual(flags030(missing), []);
  const mismatch = revise(start, [actual(start, 0, { load: 250, reps: 20, rpe: 9 }), actual(start, 1, { load: 200, reps: 1, rpe: 9 })]);
  assert.deepEqual(flags030(mismatch), []);
});

test("equivalent physical units compare normally and absent reps-only loads remain null", () => {
  const start = boundsStart(boundsHistory(10, [10, 10], { rpe: 10 }));
  const p = revise(start, [actual(start, 0, { load: 100 / 2.2046226218, unit: "kg", reps: 10, rpe: 9 })]);
  assert.deepEqual(flags030(p), []);
  const bodyHistory = boundsHistory(10, [10, 10], { rpe: 10, load: null, resistanceType: "bodyweight" });
  bodyHistory.forEach((entry) => entry.sets.forEach((set) => { set.unit = null; }));
  const body = boundsStart(bodyHistory, { resistanceType: "bodyweight", roles: [role({ defaultLoad: null })] });
  assert(body.exercises[0].bounds.reference.every((entry) => entry.load === null && entry.unit === null));
  const actuals = body.sets.slice(0, 2).map((row, index) => ({ setId: row.setId, completed: true,
    load: null, unit: null, reps: index ? 1 : 10, rpe: 9, rpeSource: "typed" }));
  assert.equal(flags030(revise(body, actuals)).at(-1).metric, "vs_last");
});

test("rounded raw outlier 98.7743 by 8 remains flagged and validator-valid at the serialized edge", () => {
  const start = boundsStart(boundsHistory(10, [14, 14], { rpe: 10 }), { roles: [role({ rMin: 1, rMax: 25 })] });
  const p = revise(start, [actual(start, 0, { load: 98.7743, reps: 8, rpe: 9 })]);
  const flag = flags030(p)[0];
  assert(flag && flag.direction === "below");
  assert.equal(flag.value, flag.low, "Two-decimal storage lands the raw outlier on its serialized edge");
  assert(coach.validatePrescription(p).ok);
});

test("flags never alter targets, revisions, codes, reasons, optional rows or carried state", () => {
  const start = boundsStart(boundsHistory(10, [20, 20], { rpe: 10 }), { roles: [role({ rMin: 1, rMax: 40 })] });
  const noBaseline = plain030(start);
  noBaseline.exercises[0].bounds = { status: "insufficient_history", baselines: [], reference: [], flags: [] };
  const facts = [actual(start, 0, { reps: 1, rpe: 9 })];
  const withFlag = revise(start, facts), withoutFlag = revise(noBaseline, facts);
  assert.equal(flags030(withFlag).length, 1);
  assert.deepEqual(flags030(withoutFlag), []);
  assert.deepEqual(core030(withFlag), core030(withoutFlag));
  const corrected = revise(withFlag, [actual(start, 0, { reps: 20, rpe: 9 })]);
  assert.deepEqual(flags030(corrected), []);
});

test("a heterogeneous later plan gets a backoff proposal for the next row only", () => {
  const history = boundsHistory(10, [18, 10, 9], { rpe: 10 });
  history.forEach((entry) => { entry.sets[2].load = 80; });
  const start = boundsStart(history, { roles: [role({ S: 3, rMin: 8, rMax: 25 })] });
  const p = revise(start, [actual(start, 0, { reps: 8, rpe: 9 })]);
  assert.equal(p.sets[1].target.reps, 9);
  assert.deepEqual(p.sets[2].target, { load: 80, unit: "lb", reps: 9 });
  const suggestion = suggestion030(p);
  assert.equal(suggestion.code, "back_off_load");
  assert.deepEqual(suggestion.setIds, [p.sets[1].setId]);
  assert.deepEqual(suggestion.proposal, { load: 95, unit: "lb", reps: 9 });
  assert.equal(suggestion.text, "Suggest 95 lb for set 2 (-5 lb) to keep 9 reps.");
  assert(suggestion.proposal.load < p.sets[1].target.load);
  assert(!suggestion.setIds.includes(p.sets[2].setId));
});

test("95 by 10 does not attain the next target of 100 by 10", () => {
  const start = boundsStart(boundsHistory(10, [20, 11], { rpe: 10 }), { roles: [role({ rMin: 8, rMax: 25 })] });
  const p = revise(start, [actual(start, 0, { load: 95, reps: 10, rpe: 9 })]);
  assert.equal(p.sets[1].target.reps, 10);
  assert.equal(suggestion030(p).code, "back_off_load");
  assert.deepEqual(suggestion030(p).proposal, { load: 95, unit: "lb", reps: 10 });
});

test("a reps-only flagged latest set attaining the revised target is never remaining-optional", () => {
  const history = boundsHistory(10, [18, 9], { rpe: 10, load: null, resistanceType: "bodyweight" });
  history.forEach((entry) => entry.sets.forEach((set) => { set.unit = null; }));
  const start = boundsStart(history, { resistanceType: "bodyweight", roles: [role({ rMin: 8, rMax: 25, defaultLoad: null })] });
  const p = revise(start, [{ setId: start.sets[0].setId, completed: true, load: null, unit: null, reps: 8, rpe: 9, rpeSource: "typed" }]);
  assert(flags030(p).some((flag) => flag.direction === "below"));
  assert.equal(p.sets[1].target.reps, 8);
  assert(["follow_revision", "continue_as_planned"].includes(suggestion030(p).code));
  assert.equal(suggestion030(p).flagSetId, p.sets[0].setId);
  assert.equal(suggestion030(p).proposal, null);
});

test("latest completion order drives suggestions and missing loads justify no load proposal", () => {
  const start = boundsStart(boundsHistory(10, [20, 20, 20], { rpe: 10 }), { roles: [role({ S: 3, rMin: 8, rMax: 40 })] });
  let p = revise(start, [actual(start, 0, { reps: 1, rpe: 9 })]);
  assert.equal(suggestion030(p).code, "remaining_optional");
  assert(suggestion030(p).setIds.length >= 1);
  p = revise(p, [actual(start, 0, { reps: 1, rpe: 9 }), actual(p, 1, { reps: 20, rpe: 9 })]);
  assert.equal(suggestion030(p).flagSetId, null, "An earlier flag stops driving the suggestion");
  assert.notEqual(suggestion030(p).code, "remaining_optional");
  const above = revise(start, [actual(start, 0, { reps: 40, rpe: 9 })]);
  assert.equal(suggestion030(above).code, "confirm_or_continue");
  assert.equal(suggestion030(above).text, "Keep today's plan; the next session will reflect this. If the entry was mistyped, correct it.");
  const done = revise(start, start.sets.map((row, index) => actual(start, index, { reps: 20, rpe: 9 })));
  assert.equal(suggestion030(done).code, "none");
  assert.equal(suggestion030(start).code, "continue_as_planned");
  assert.deepEqual(suggestion030(prescribe([], { session: { resolverAction: { code: "stop_or_skip_work" } } })),
    { code: "none", flagSetId: null, setIds: [], proposal: null, text: null });
});



test("preview reuses session-start rules without mutating inputs or compounding carried state", () => {
  const original = boundsInput(boundsHistory(10, [10, 10], { rpe: 10 }));
  const start = coach.prescribeSession(original);
  const completed = revise(start, start.sets.map((row, index) => actual(start, index, { reps: 12, rpe: 8 })));
  const before = JSON.stringify(completed), beforeInput = JSON.stringify(original);
  const once = assertPreviewMatchesRealStart(completed, original, false);
  const twice = preview030(once, original).prescription;
  assert.deepEqual(twice, once, "Repeated preview never advances the stored state again");
  assert.equal(JSON.stringify(completed), before);
  assert.equal(JSON.stringify(original), beforeInput);
  const removed = plain030(once); removed.exercises[0].nextAction.nextSession = null;
  assert.deepEqual(removed, plain030(completed), "Preview changes only nextSession");
  assertCanonical(once);
  assert(coach.validatePrescription(once).ok);
  const changed = revise(once, once.exercises[0].revisionReplay.facts.map((fact, index) => ({ ...fact, ...(index ? {} : { reps: 9 }) })));
  assert.equal(changed.exercises[0].nextAction.nextSession, null, "A changed fact invalidates the preview");
});

test("preview completion gates exclude all-edited and all-skipped work but final includes partial eligible work", () => {
  const original = boundsInput(boundsHistory(10, [10, 10], { rpe: 10 }));
  const start = coach.prescribeSession(original);
  const edited = revise(start, start.sets.map((row) => ({ setId: row.setId, edited: true })));
  assert.equal(preview030(edited, original).prescription.exercises[0].nextAction.nextSession, null);
  assert.equal(preview030(edited, original, { final: true }).prescription.exercises[0].nextAction.nextSession, null);
  const skipped = revise(start, start.sets.map((row) => ({ setId: row.setId, skipped: true })));
  assert.equal(preview030(skipped, original).prescription.exercises[0].nextAction.nextSession, null);
  const partial = revise(start, [actual(start, 0, { reps: 10, rpe: 9 })]);
  assert.equal(preview030(partial, original).prescription.exercises[0].nextAction.nextSession, null);
  assert(preview030(partial, original, { final: true }).prescription.exercises[0].nextAction.nextSession);
  const finished = revise(partial, [actual(start, 0, { reps: 10, rpe: 9 }), ...start.sets.slice(1).map((row) => ({ setId: row.setId, skipped: true }))]);
  assert(preview030(finished, original).prescription.exercises[0].nextAction.nextSession);
});

test("preview ignores next-session modifiers and supplied state and uses fixed-position current facts", () => {
  const original = boundsInput(boundsHistory(10, [10, 10], { rpe: 10 }));
  const start = coach.prescribeSession(original);
  const completed = revise(start, start.sets.map((row, index) => actual(start, index, { reps: 10 + index, rpe: 8 })));
  const expected = preview030(completed, original);
  const poison = plain030(expected.nextInput);
  poison.readiness = "meaningfully_poor"; poison.resolverAction = { code: "stop_or_skip_work" };
  poison.isDeload = true; poison.injurySkippedDates = ["2099-01-01"]; poison.date = "2099-01-01"; poison.createdAt = "2099-01-01T12:00:00Z";
  poison.recoveryContext = { invalid: true };
  poison.exercises[0].isDeload = true;
  poison.exercises[0].state = { deteriorationEpisode: { broken: true }, addedSetExperiment: [{ broken: true }] };
  const actualPreview = coach.previewNextSession(completed, poison, expected.settings);
  assert.deepEqual(actualPreview.exercises[0].nextAction.nextSession, expected.prescription.exercises[0].nextAction.nextSession);
  for (const key of ["exerciseId", "variantIdentity", "targetVersion", "resistanceType"]) {
    const incompatible = plain030(expected.nextInput); incompatible.exercises[0][key] = "different";
    assert.equal(coach.previewNextSession(completed, incompatible, expected.settings).exercises[0].nextAction.nextSession, null, key);
  }
  assert.equal(preview030(completed, original, { exposures: [] }).prescription.exercises[0].nextAction.nextSession, null);
});

test("a deload-marked exposure contributes no eligible rows and therefore has no next-session preview", () => {
  const original = boundsInput(boundsHistory(10, [10, 10], { rpe: 10 }), { exerciseDeload: true });
  const start = coach.prescribeSession(original);
  const completed = revise(start, start.sets.map((row, index) => actual(start, index, { reps: 1, rpe: 10 })));
  const result = preview030(completed, original).prescription;
  assert.equal(result.exercises[0].nextAction.nextSession, null,
    "Deload exclusion leaves no eligible current exposure contribution, so preview remains null");
  assert.deepEqual(result.exercises[0].deteriorationEpisode, completed.exercises[0].deteriorationEpisode);
  assert.deepEqual(result.exercises[0].addedSetExperiment, completed.exercises[0].addedSetExperiment);
});

test("a first reduction proposed by the preview does not itself suggest a deload", () => {
  const original = boundsInput(boundsHistory(3, (index) => [[14], [12], [10]][index], { rpe: 9 }), { roles: [role({ S: 1, rMin: 8, rMax: 20 })] });
  const start = coach.prescribeSession(original);
  assert.equal(start.exercises[0].deteriorationEpisode.active, true);
  assert.equal(start.exercises[0].deteriorationEpisode.reduced, false);
  const completed = revise(start, [actual(start, 0, { reps: 8, rpe: 9 })]);
  assert.deepEqual(flags030(completed), []);
  const preview = preview030(completed, original).prescription.exercises[0].nextAction.nextSession;
  assert(preview.codes.includes("reduce_load"));
  assert.equal(preview.targets[0].load, 95);
  assert.equal(preview.considerDeload, false);
});

test("preview failure is isolated per exercise and returns a valid canonical prescription", () => {
  const original = boundsInput(boundsHistory(10, [10, 10], { rpe: 10 }));
  const second = plain030(original.exercises[0]);
  second.exerciseId = "second"; original.exercises.push(second);
  const start = coach.prescribeSession(original);
  const completed = revise(start, start.sets.map((row, index) => actual(start, index, { reps: 10, rpe: 9 })));
  const next = plain030(original); next.sessionId = "next"; next.evaluationId = "next"; next.createdAt = "2026-04-02T12:00:00Z"; next.date = "2026-04-02";
  next.exercises[1].roles[0].rMin = 100;
  const result = coach.previewNextSession(completed, next, { at: "2026-04-01T13:00:00Z", final: true,
    exposures: completed.stableTargets.map((stable) => ({ exerciseId: stable.exerciseId, exposureId: "current:" + stable.exerciseId,
      date: "2026-04-01", isDeload: false, sessionIsDeload: false })) });
  assert(result.exercises[0].nextAction.nextSession);
  assert.equal(result.exercises[1].nextAction.nextSession, null);
  assert(coach.validatePrescription(result).ok);
  assertCanonical(result);
});

function recovery030(current = {}) {
  return { measurementDate: "2026-04-01", observations: [
    ...Array.from({ length: coach.COACH_PARAMETERS_V1.recoveryMinimumDays }, (_, index) => ({
      date: new Date(Date.UTC(2026, 2, 31 - index)).toISOString().slice(0, 10),
      sleepMinutes: 400 + index, hrvRmssd: index + 1, restingHeartRate: 60 + index
    })),
    { date: "2026-04-01", sleepMinutes: 100, hrvRmssd: 2, restingHeartRate: 120, ...current }
  ] };
}

function withoutRecovery030(p) { const copy = plain030(p); delete copy.recoveryShadow; return copy; }

test("recovery uses prior calendar days and interpolated percentiles without retaining raw values", () => {
  const original = boundsInput(boundsHistory());
  original.recoveryContext = recovery030();
  const p = coach.prescribeSession(original);
  const shadow = p.recoveryShadow;
  assert.equal(shadow.measurementDate, "2026-04-01");
  assert.equal(shadow.markers.find((marker) => marker.metric === "hrv").status, "below", "1..14 gives interpolated p10=2.3, so current2 is below");
  assert(shadow.markers.every((marker) => marker.baselineDays === coach.COACH_PARAMETERS_V1.recoveryMinimumDays));
  assert.equal(shadow.adverseCount, 3);
  assert.equal(shadow.candidateHold, true);
  assert.equal(shadow.applied, false);
  assert.deepEqual(Object.keys(shadow).sort(), ["measurementDate", "markers", "adverseCount", "candidateHold", "applied"].sort());
  assert(shadow.markers.every((marker) => Object.keys(marker).sort().join() === "baselineDays,metric,status"));
  const changed = plain030(original);
  changed.recoveryContext.observations.push({ date: "2026-04-02", sleepMinutes: 9999, hrvRmssd: 9999, restingHeartRate: 9999 });
  changed.recoveryContext.observations.unshift({ date: "2026-01-01", sleepMinutes: 9999, hrvRmssd: 9999, restingHeartRate: 9999 });
  assert.deepEqual(coach.prescribeSession(changed).recoveryShadow, shadow, "Future and older-than-28-day observations cannot enter the baseline");
});

test("recovery missing observations and insufficient baselines stay non-adverse", () => {
  const noObservation = boundsInput(); noObservation.recoveryContext = recovery030({ sleepMinutes: null, hrvRmssd: null, restingHeartRate: null });
  const shadow = coach.prescribeSession(noObservation).recoveryShadow;
  assert(shadow.markers.every((marker) => marker.status === "no_observation"));
  assert.equal(shadow.adverseCount, 0); assert.equal(shadow.candidateHold, false);
  const insufficient = boundsInput(); insufficient.recoveryContext = recovery030(); insufficient.recoveryContext.observations = insufficient.recoveryContext.observations.slice(-2);
  assert(coach.prescribeSession(insufficient).recoveryShadow.markers.every((marker) => marker.status === "no_baseline"));
  const equal = boundsInput(); equal.recoveryContext = recovery030();
  equal.recoveryContext.observations.forEach((entry) => { entry.sleepMinutes = 400; entry.hrvRmssd = 20; entry.restingHeartRate = 60; });
  assert(coach.prescribeSession(equal).recoveryShadow.markers.every((marker) => marker.status === "usual"), "Percentile comparisons are strict");
});

test("invalid recovery context is ignored, including nonfinite numbers, bad keys and duplicate dates", () => {
  const invalid = [null, [], {}, { measurementDate: "2026-02-30", observations: [] },
    { measurementDate: "2026-04-01", observations: [{ date: "bad", sleepMinutes: 1, hrvRmssd: 1, restingHeartRate: 1 }] },
    { ...recovery030(), unexpected: true },
    { ...recovery030(), observations: Array.from({ length: 1001 }, (_, index) => ({ date: new Date(Date.UTC(2025, 0, index + 1)).toISOString().slice(0, 10), sleepMinutes: 1, hrvRmssd: 1, restingHeartRate: 1 })) }];
  const duplicate = recovery030(); duplicate.observations.push(plain030(duplicate.observations[0])); invalid.push(duplicate);
  for (const value of [-1, Infinity, NaN, "10", undefined]) {
    const context = recovery030(); context.observations[0].hrvRmssd = value; invalid.push(context);
  }
  for (const context of invalid) {
    const original = boundsInput(); const baseline = coach.prescribeSession(original);
    original.recoveryContext = context;
    const actualPrescription = coach.prescribeSession(original);
    assert.equal(actualPrescription.recoveryShadow, null);
    assert.deepEqual(withoutRecovery030(actualPrescription), withoutRecovery030(baseline));
  }
});

test("recovery context cannot alter any session-start, replay or next-session preview field", () => {
  const spread = [boundsInput(), boundsInput([], { session: { isDeload: true } }),
    boundsInput(boundsHistory(3, (index) => [[14, 14], [12, 12], [10, 10]][index], { rpe: 9 })),
    boundsInput(boundsHistory(), { session: { readiness: "meaningfully_poor" } })];
  for (const original of spread) {
    const enriched = plain030(original); enriched.recoveryContext = recovery030();
    let plain = coach.prescribeSession(original), shadowed = coach.prescribeSession(enriched);
    assert.deepEqual(withoutRecovery030(plain), withoutRecovery030(shadowed));
    const facts = plain.sets.filter((row) => row.target).map((row, index) => actual(plain, index, { reps: 8, rpe: 9 }));
    plain = revise(plain, facts); shadowed = revise(shadowed, facts);
    assert.deepEqual(withoutRecovery030(plain), withoutRecovery030(shadowed));
    const previewPlain = preview030(plain, original, { final: true }).prescription;
    const previewShadow = preview030(shadowed, enriched, { final: true }).prescription;
    assert.deepEqual(withoutRecovery030(previewPlain), withoutRecovery030(previewShadow));
  }
});



test("current advisory validator rejects one mutation for every structural and semantic rule", () => {
  const original = boundsInput(boundsHistory(10, [20, 11], { rpe: 10 }), { roles: [role({ rMin: 8, rMax: 25 })] });
  original.recoveryContext = recovery030();
  const start = coach.prescribeSession(original);
  const evaluated = revise(start, [actual(start, 0, { load: 95, reps: 10, rpe: 9 })]);
  assert.equal(suggestion030(evaluated).code, "back_off_load");
  const valid = preview030(evaluated, original, { final: true }).prescription;
  assert(coach.validatePrescription(valid).ok);
  assert(valid.exercises[0].nextAction.nextSession);
  const mutations = [
    ["unknown root key", (p) => { p.unexpected = true; }],
    ["missing recoveryShadow", (p) => { delete p.recoveryShadow; }],
    ["unknown bounds key", (_p,e) => { e.bounds.extra = true; }],
    ["missing bounds status", (_p,e) => { delete e.bounds.status; }],
    ["bounds status enum", (_p,e) => { e.bounds.status = "maybe"; }],
    ["bounds arrays", (_p,e) => { e.bounds.baselines = {}; }],
    ["ready without baseline", (_p,e) => { e.bounds.baselines = []; }],
    ["not-evaluated arrays", (_p,e) => { e.bounds.status = "not_evaluated"; }],
    ["insufficient-history arrays", (_p,e) => { e.bounds.status = "insufficient_history"; }],
    ["baseline unknown key", (_p,e) => { e.bounds.baselines[0].extra = true; }],
    ["baseline missing key", (_p,e) => { delete e.bounds.baselines[0].center; }],
    ["baseline role", (_p,e) => { e.bounds.baselines[0].role = "warmup"; }],
    ["baseline metric", (_p,e) => { e.bounds.baselines[0].metric = "both"; }],
    ["baseline vs-last position", (_p,e) => { e.bounds.baselines.find((b)=>b.metric==="vs_last").position = 0; }],
    ["baseline drop position", (_p,e) => { e.bounds.baselines.find((b)=>b.metric==="set_drop").position = 0; }],
    ["baseline fractional position", (_p,e) => { e.bounds.baselines.find((b)=>b.metric==="set_drop").position = 0.5; }],
    ["baseline outside position", (_p,e) => { e.bounds.baselines.find((b)=>b.metric==="set_drop").position = 1000; }],
    ["baseline duplicate", (_p,e) => { e.bounds.baselines.push(plain030(e.bounds.baselines[0])); }],
    ["baseline minimum sample", (_p,e) => { e.bounds.baselines[0].sampleSize = coach.COACH_PARAMETERS_V1.boundsMinimumSamples - 1; }],
    ["baseline maximum sample", (_p,e) => { e.bounds.baselines[0].sampleSize = coach.COACH_PARAMETERS_V1.boundsWindow + 1; }],
    ["baseline fractional sample", (_p,e) => { e.bounds.baselines[0].sampleSize = 8.5; }],
    ["baseline center finite", (_p,e) => { e.bounds.baselines[0].center = NaN; }],
    ["baseline spread nonnegative", (_p,e) => { e.bounds.baselines[0].spread = -1; }],
    ["baseline spread finite", (_p,e) => { e.bounds.baselines[0].spread = Infinity; }],
    ["reference role", (_p,e) => { e.bounds.reference[0].role = "drop"; }],
    ["reference position", (_p,e) => { e.bounds.reference[0].position = original.exercises[0].roles[0].S; }],
    ["reference duplicate", (_p,e) => { e.bounds.reference.push(plain030(e.bounds.reference[0])); }],
    ["reference identity", (_p,e) => { e.bounds.reference[0].exposureId = ""; }],
    ["reference finite load", (_p,e) => { e.bounds.reference[0].load = Infinity; }],
    ["reference unit", (_p,e) => { e.bounds.reference[0].unit = "stone"; }],
    ["reference null unit", (_p,e) => { e.bounds.reference[0].load = null; }],
    ["reference integer reps", (_p,e) => { e.bounds.reference[0].reps = 10.5; }],
    ["reference positive reps", (_p,e) => { e.bounds.reference[0].reps = 0; }],
    ["flag unknown key", (_p,e) => { e.bounds.flags[0].extra = true; }],
    ["flag missing expected", (_p,e) => { delete e.bounds.flags[0].expected; }],
    ["flag metric enum", (_p,e) => { e.bounds.flags[0].metric = "both"; }],
    ["flag direction enum", (_p,e) => { e.bounds.flags[0].direction = "usual"; }],
    ["flag finite value", (_p,e) => { e.bounds.flags[0].value = Infinity; }],
    ["flag finite expected", (_p,e) => { e.bounds.flags[0].expected = Infinity; }],
    ["flag owned set", (_p,e) => { e.bounds.flags[0].setId = "foreign"; }],
    ["flag unique set", (_p,e) => { e.bounds.flags.push(plain030(e.bounds.flags[0])); }],
    ["flag inside band", (_p,e) => { e.bounds.flags[0].value = e.bounds.flags[0].center; }],
    ["flag named direction", (_p,e) => { e.bounds.flags[0].direction = "above"; }],
    ["flag band order", (_p,e) => { e.bounds.flags[0].low = e.bounds.flags[0].high + 1; }],
    ["flag low beyond rounding tolerance", (_p,e) => { e.bounds.flags[0].low = e.bounds.flags[0].center + 0.01; }],
    ["flag high beyond rounding tolerance", (_p,e) => { e.bounds.flags[0].high = e.bounds.flags[0].center - 0.01; }],
    ["flag center agrees with baseline", (_p,e) => { e.bounds.flags[0].center += 1; }],
    ["flag metric reference", (_p,e) => { e.bounds.flags[0].comparedSetId = e.bounds.reference[0].setId || "foreign"; }],
    ["flag exposure reference", (_p,e) => { e.bounds.flags[0].comparedExposureId = "foreign"; }],
    ["flag empty text", (_p,e) => { e.bounds.flags[0].text = ""; }],
    ["flag bounded text", (_p,e) => { e.bounds.flags[0].text = "x".repeat(301); }],
    ["nextAction unknown key", (_p,e) => { e.nextAction.extra = true; }],
    ["nextAction missing nextSession", (_p,e) => { delete e.nextAction.nextSession; }],
    ["thisSession unknown key", (_p,e) => { e.nextAction.thisSession.extra = true; }],
    ["thisSession code", (_p,e) => { e.nextAction.thisSession.code = "change_everything"; }],
    ["thisSession flag ownership", (_p,e) => { e.nextAction.thisSession.flagSetId = "foreign"; }],
    ["thisSession flag evidence", (p,e) => { e.nextAction.thisSession.flagSetId = p.sets[1].setId; }],
    ["thisSession set ownership", (_p,e) => { e.nextAction.thisSession.setIds = ["foreign"]; }],
    ["thisSession duplicate set", (_p,e) => { e.nextAction.thisSession.setIds.push(e.nextAction.thisSession.setIds[0]); }],
    ["proposal only backoff", (_p,e) => { e.nextAction.thisSession.code = "continue_as_planned"; }],
    ["proposal requires one set", (_p,e) => { e.nextAction.thisSession.setIds = []; }],
    ["proposal positive load", (_p,e) => { e.nextAction.thisSession.proposal.load = 0; }],
    ["proposal valid unit", (_p,e) => { e.nextAction.thisSession.proposal.unit = "stone"; }],
    ["proposal integer reps", (_p,e) => { e.nextAction.thisSession.proposal.reps = 10.5; }],
    ["proposal bounded reps", (_p,e) => { e.nextAction.thisSession.proposal.reps = 100; }],
    ["proposal strict keys", (_p,e) => { e.nextAction.thisSession.proposal.extra = true; }],
    ["thisSession text bound", (_p,e) => { e.nextAction.thisSession.text = "x".repeat(301); }],
    ["nextSession unknown key", (_p,e) => { e.nextAction.nextSession.extra = true; }],
    ["nextSession codes", (_p,e) => { e.nextAction.nextSession.codes = ["surprise"]; }],
    ["nextSession count", (_p,e) => { e.nextAction.nextSession.plannedSetCount += 1; }],
    ["nextSession targets array", (_p,e) => { e.nextAction.nextSession.targets = {}; }],
    ["nextSession target role", (_p,e) => { e.nextAction.nextSession.targets[0].role = "warmup"; }],
    ["nextSession target position", (_p,e) => { e.nextAction.nextSession.targets[0].position = 100; }],
    ["nextSession target reps", (_p,e) => { e.nextAction.nextSession.targets[0].reps = 100; }],
    ["nextSession target load", (_p,e) => { e.nextAction.nextSession.targets[0].load = -1; }],
    ["nextSession target unit", (_p,e) => { e.nextAction.nextSession.targets[0].unit = "stone"; }],
    ["nextSession target keys", (_p,e) => { e.nextAction.nextSession.targets[0].extra = true; }],
    ["nextSession target position unique", (_p,e) => { e.nextAction.nextSession.targets[1] = plain030(e.nextAction.nextSession.targets[0]); }],
    ["nextSession flagged enum", (_p,e) => { e.nextAction.nextSession.flagged = "sometimes"; }],
    ["nextSession deload boolean", (_p,e) => { e.nextAction.nextSession.considerDeload = 1; }],
    ["nextSession text empty", (_p,e) => { e.nextAction.nextSession.text = ""; }],
    ["nextSession text bound", (_p,e) => { e.nextAction.nextSession.text = "x".repeat(301); }],
    ["nextSession timestamp", (_p,e) => { e.nextAction.nextSession.at = "bad"; }],
    ["recovery unknown key", (p) => { p.recoveryShadow.extra = true; }],
    ["recovery missing key", (p) => { delete p.recoveryShadow.adverseCount; }],
    ["recovery measurement date", (p) => { p.recoveryShadow.measurementDate = "2026-02-30"; }],
    ["recovery marker count", (p) => { p.recoveryShadow.markers.pop(); }],
    ["recovery marker unique", (p) => { p.recoveryShadow.markers[1].metric = p.recoveryShadow.markers[0].metric; }],
    ["recovery marker metric", (p) => { p.recoveryShadow.markers[0].metric = "steps"; }],
    ["recovery marker status", (p) => { p.recoveryShadow.markers[0].status = "maybe"; }],
    ["recovery marker keys", (p) => { p.recoveryShadow.markers[0].extra = true; }],
    ["recovery baseline integer", (p) => { p.recoveryShadow.markers[0].baselineDays = 1.5; }],
    ["recovery baseline maximum", (p) => { p.recoveryShadow.markers[0].baselineDays = 29; }],
    ["recovery status coverage", (p) => { p.recoveryShadow.markers[0].baselineDays = 0; }],
    ["recovery adverse count", (p) => { p.recoveryShadow.adverseCount = 0; }],
    ["recovery candidate hold", (p) => { p.recoveryShadow.candidateHold = false; }],
    ["recovery never applied", (p) => { p.recoveryShadow.applied = true; }],
    ["current issue order missing", (_p,e) => { delete e.revisionReplay.facts[0].downwardIssueOrder; }],
    ["current issue order finite", (_p,e) => { e.revisionReplay.facts[0].downwardIssueOrder = Infinity; }],
    ["current issue order integer", (_p,e) => { e.revisionReplay.facts[0].downwardIssueOrder = 0.5; }],
    ["current issue order nonnegative", (_p,e) => { e.revisionReplay.facts[0].downwardIssueOrder = -1; }]
  ];
  for (const [name, mutate] of mutations) {
    const candidate = plain030(valid);
    mutate(candidate, candidate.exercises[0]);
    for (const exercise of candidate.exercises) {
      const replay = exercise.revisionReplay;
      try { replay.factsDigest = coach.stableDigest({ facts: replay.facts, undoLocks: replay.undoLocks, enabled: replay.enabled }); }
      catch { /* The validator must also reject nonfinite JSON itself. */ }
    }
    const before = JSON.stringify(candidate);
    assert.equal(coach.validatePrescription(candidate).ok, false, name);
    assert.equal(JSON.stringify(candidate), before, "Validator leaves invalid input unchanged: " + name);
  }
  const ordered = boundsStart(boundsHistory(10, [20, 20, 20], { rpe: 10 }), { roles: [role({ S: 3, rMin: 1, rMax: 40 })] });
  const twoFlags = revise(ordered, [actual(ordered, 0, { reps: 1, rpe: 9 }), actual(ordered, 1, { reps: 1, rpe: 9 })]);
  assert.equal(flags030(twoFlags).length, 2);
  const reversed = plain030(twoFlags); reversed.exercises[0].bounds.flags.reverse();
  assert.equal(coach.validatePrescription(reversed).ok, false, "Flag sequence order");
});



test("arithmetic missing loads cannot build set-drop baselines or evaluate a fallback flag", () => {
  const history = boundsHistory(10, [20, 20], { rpe: 10 });
  const missing = plain030(history);
  missing.forEach((entry) => entry.sets.forEach((set) => { set.load = null; set.unit = null; }));
  const withoutLoads = boundsStart(missing, { roles: [role({ rMin: 1, rMax: 40 })] });
  assert.deepEqual(withoutLoads.exercises[0].bounds.baselines, []);
  const start = boundsStart(history, { roles: [role({ rMin: 1, rMax: 40 })] });
  const p = revise(start, [actual(start, 0, { load: null, unit: null, reps: 20, rpe: 9 }),
    actual(start, 1, { load: null, unit: null, reps: 1, rpe: 9 })]);
  assert.deepEqual(flags030(p), [], "Unknown arithmetic loads prove neither vs-last nor same-load set-drop");
});

test("the terminal none suggestion retains the latest set's flag identity", () => {
  const start = boundsStart(boundsHistory(10, [20], { rpe: 10 }), { roles: [role({ S: 1, rMin: 1, rMax: 40 })] });
  const p = revise(start, [actual(start, 0, { reps: 1, rpe: 9 })]);
  assert.equal(flags030(p).length, 1);
  assert.equal(suggestion030(p).code, "none");
  assert.equal(suggestion030(p).flagSetId, p.sets[0].setId);
  assert.deepEqual(suggestion030(p).setIds, []);
  assert.equal(suggestion030(p).proposal, null);
});



test("a later no-op optional mark cannot replace a frozen reduction's original issue event", () => {
  const base = prescribe([], { roles: [role({ S: 6 })] });
  let fifth = actual(base, 4, { reps: 8, rpe: 10 });
  let p = revise(base, [fifth]);
  const first = actual(p, 0, { reps: 12, rpe: 7 });
  p = revise(p, [fifth, first]);
  const third = actual(p, 2, { reps: 5, rpe: 10 });
  p = revise(p, [fifth, first, third]);
  assert(p.sets[5].revisions.some((revision) => revision.code === "optional_last_set" && !revision.superseded));
  const skip = { setId: p.sets[5].setId, skipped: true };
  p = revise(p, [fifth, first, third, skip]);
  fifth = { ...fifth, reps: 10, rpe: 7 };
  p = revise(p, [fifth, first, third, skip]);
  const facts = p.exercises[0].revisionReplay.facts;
  assert.equal(p.sets[1].target.reps, 10);
  assert.equal(facts[5].downwardIssueOrder, facts[4].completionOrder);
  assert(facts[5].downwardIssueOrder < facts[0].completionOrder);
  assertStandingDownwardOrder(p);
  assert.deepEqual(effectivePrescription(p), effectivePrescription(revise(base, facts)));
});

test("optional suggestions exclude locked rows and list disjoint untouched positions honestly", () => {
  const start = boundsStart(boundsHistory(10, [20, 20, 20, 20, 20], { rpe: 10 }), { roles: [role({ S: 5, rMin: 8, rMax: 40 })] });
  const frozen = [{ setId: start.sets[1].setId, skipped: true }, { setId: start.sets[3].setId, edited: true }];
  const p = revise(revise(start, frozen), [...frozen, actual(start, 0, { reps: 1, rpe: 9 })]);
  assert.equal(suggestion030(p).code, "remaining_optional");
  assert.deepEqual(suggestion030(p).setIds, [start.sets[2].setId, start.sets[4].setId]);
  assert.match(suggestion030(p).text, /3, 5/);
  assert.doesNotMatch(suggestion030(p).text, /3-5/);
  const three = boundsStart(boundsHistory(10, [20, 20, 20], { rpe: 10 }), { roles: [role({ S: 3, rMin: 8, rMax: 40 })] });
  const first = actual(three, 0, { reps: 1, rpe: 9 });
  const locked = coach.undoRevision(revise(three, [first]), three.sets[1].setId);
  assert.equal(suggestion030(locked).code, "remaining_optional");
  assert.deepEqual(suggestion030(locked).setIds, [three.sets[2].setId]);
  assert.equal(suggestion030(locked).text, "Suggest treating set 3 as optional today.");
});

test("a previously used reduction plus another bad comparison suggests a deload without a flag", () => {
  const history = boundsHistory(4, (index) => [[20], [18], [16], [14]][index], { rpe: 9 });
  const options = { roles: [role({ S: 1, rMin: 1, rMax: 25 })] };
  const held = boundsStart(history.slice(0, 3), options);
  const original = boundsInput(history, { ...options, state: stateOf(held) });
  const start = coach.prescribeSession(original);
  assert.equal(start.exercises[0].deteriorationEpisode.reduced, true);
  const p = revise(start, [actual(start, 0, { load: 100, reps: 12, rpe: 9 })]);
  assert.deepEqual(flags030(p), []);
  const preview = preview030(p, original).prescription.exercises[0].nextAction.nextSession;
  assert.equal(preview.flagged, null);
  assert.equal(preview.considerDeload, true);
  assert.match(preview.text, /This lift keeps slipping: consider marking the next session a deload\./);
});

test("preview records mixed and above flags and only below-bearing active episodes suggest deload", () => {
  const history = boundsHistory(10, (index) => Array(3).fill(index < 7 ? 20 : 20 - 2 * (index - 6)), { rpe: 9 });
  const original = boundsInput(history, { roles: [role({ S: 3, rMin: 1, rMax: 40 })] });
  const start = coach.prescribeSession(original);
  assert.equal(start.exercises[0].deteriorationEpisode.active, true);
  const mixed = revise(start, [actual(start, 0, { reps: 1, rpe: 9 }), actual(start, 1, { reps: 40, rpe: 9 })]);
  assert.deepEqual(new Set(flags030(mixed).map((flag) => flag.direction)), new Set(["below", "above"]));
  const preview = preview030(mixed, original).prescription.exercises[0].nextAction.nextSession;
  assert.equal(preview.flagged, "mixed");
  assert.equal(preview.considerDeload, true);
  assert.match(preview.text, /Today had sets both below and above your usual range; one session does not change the plan\./);
  const usual = boundsInput(boundsHistory(10, [20], { rpe: 10 }), { roles: [role({ S: 1, rMin: 1, rMax: 40 })] });
  const unflagged = coach.prescribeSession(usual);
  const above = revise(unflagged, [actual(unflagged, 0, { reps: 40, rpe: 9 })]);
  const abovePreview = preview030(above, usual).prescription.exercises[0].nextAction.nextSession;
  assert.equal(abovePreview.flagged, "above");
  assert.equal(abovePreview.considerDeload, false);
  assert.match(abovePreview.text, /Today was above your usual range\./);
});

test("preview text groups physical targets in sequence and uses a reps-only sentence when appropriate", () => {
  const original = boundsInput(boundsHistory(10, [10, 10, 10], { rpe: 10 }), { roles: [role({ S: 3 })] });
  const start = coach.prescribeSession(original);
  const complete = revise(start, start.sets.map((row, index) => actual(start, index, { load: index === 2 ? 80 : 100, reps: index === 2 ? 8 : 9, rpe: 10 })));
  assert.match(preview030(complete, original).prescription.exercises[0].nextAction.nextSession.text,
    /^Next session: 100 lb x 9, 9; 80 lb x 8\./);
  const history = boundsHistory(10, [10, 10], { rpe: 10, load: null, resistanceType: "bodyweight" });
  history.forEach((entry) => entry.sets.forEach((set) => { set.unit = null; }));
  const bodyInput = boundsInput(history, { resistanceType: "bodyweight", roles: [role({ defaultLoad: null })] });
  const body = coach.prescribeSession(bodyInput);
  const bodyDone = revise(body, body.sets.map((row, index) => ({ setId: row.setId, completed: true,
    load: null, unit: null, reps: index ? 9 : 10, rpe: 10, rpeSource: "typed" })));
  assert.match(preview030(bodyDone, bodyInput).prescription.exercises[0].nextAction.nextSession.text,
    /^Next session: 10, 9 reps\./);
});



test("a long heterogeneous preview retains every exact target while bounding its summary text", () => {
  const count = 12;
  const original = boundsInput(boundsHistory(10, Array(count).fill(10), { rpe: 10 }), { roles: [role({ S: count })] });
  const start = coach.prescribeSession(original);
  assert.equal(start.sets.length, count);
  const completed = revise(start, start.sets.map((row, index) => actual(start, index, {
    load: 100.123456789012 + index * 1.111111111111, reps: 10, rpe: 10
  })));
  const before = JSON.stringify(completed), beforeInput = JSON.stringify(original);
  const result = preview030(completed, original).prescription;
  const preview = result.exercises[0].nextAction.nextSession;
  assert(preview, "Long text cannot discard an otherwise valid preview");
  assert.equal(preview.targets.length, count);
  assert.equal(preview.plannedSetCount, count);
  const expanded = "Next session: " + preview.targets.map((target) => target.load + " " + target.unit + " x " + target.reps).join("; ");
  assert(expanded.length > 300, "The fixture requires a compact summary rather than its complete textual load list");
  assert(preview.text.length > 0 && preview.text.length <= 300);
  const facts = new Map(completed.exercises[0].revisionReplay.facts.map((fact) => [fact.setId, fact]));
  for (const target of preview.targets) {
    const row = completed.sets.find((set) => set.role === target.role && set.position === target.position);
    const fact = facts.get(row.setId);
    assert.equal(target.load, fact.load, "Text compaction preserves each unrounded physical target");
    assert.equal(target.reps, fact.reps);
  }
  assert(coach.validatePrescription(result).ok);
  assert.equal(JSON.stringify(completed), before);
  assert.equal(JSON.stringify(original), beforeInput);
});

test("caller-supplied app history sets resolve missing-RPE preview targetReps disagreement", () => {
  const original = boundsInput(boundsHistory(1, [10], { rpe: 9 }), { roles: [role({ S: 1 })] });
  const start = coach.prescribeSession(original);
  const done = revise(start, [actual(start, 0, { reps: 9, rpe: null, rpeSource: "unknown" })]);
  const normal = preview030(done, original);
  assert.equal(normal.prescription.exercises[0].nextAction.nextSession.targets[0].reps, 9,
    "The original planned exposure records prescribedTarget.reps=10");
  const submitted = exposure030(done, normal.metadata);
  submitted.sets.forEach((set) => { delete set.sequenceIndex; set.targetReps = 9; });
  const before = JSON.stringify({ done, original, submitted });
  const preview = coach.previewNextSession(done, normal.nextInput, { ...normal.settings,
    exposures: [{ ...normal.metadata, sets: submitted.sets }] });
  const next = plain030(normal.nextInput);
  next.exercises[0].history.push(submitted);
  next.exercises[0].state = stateOf(done);
  const actualNext = coach.prescribeSession(next);
  const stored = preview.exercises[0].nextAction.nextSession;
  assert.equal(stored.targets[0].reps, 10);
  assert.deepEqual(stored.codes, ["add_reps"]);
  assert.deepEqual(stored.targets, actualNext.sets.filter((set) => set.target)
    .map((set) => ({ role: set.role, position: set.position, ...set.anchor })));
  assert.deepEqual(stored.codes, actualNext.exercises[0].sessionStart.codes);
  assert.equal(stored.plannedSetCount, actualNext.exercises[0].plannedSetCount);
  assert.equal(JSON.stringify({ done, original, submitted }), before);
  assert(coach.validatePrescription(preview).ok);
  for (const targetReps of [undefined, null]) {
    const sets = plain030(submitted.sets);
    if (targetReps === undefined) delete sets[0].targetReps;
    else sets[0].targetReps = targetReps;
    const result = coach.previewNextSession(done, normal.nextInput, { ...normal.settings,
      exposures: [{ ...normal.metadata, sets }] });
    assert.equal(result.exercises[0].nextAction.nextSession.targets[0].reps, 9,
      "Missing or null historical target is never replaced by the prescription snapshot");
  }
});

test("caller-supplied preview exposure retains eligible extra positions beyond the planned rows", () => {
  const original = boundsInput(boundsHistory(1, [10], { rpe: 9 }), { roles: [role({ S: 1 })] });
  const start = coach.prescribeSession(original);
  const skipped = revise(start, [{ setId: start.sets[0].setId, skipped: true }]);
  const normal = preview030(skipped, original);
  assert.equal(normal.prescription.exercises[0].nextAction.nextSession, null);
  const submitted = exposure030(skipped, normal.metadata);
  submitted.sets.push({ setId: "synthetic-extra", role: "straight", position: 1,
    load: 100, unit: "lb", reps: 9, rpe: 9, rpeSource: "typed", resistanceType: "external",
    completed: true, skipped: false, isWarmup: false });
  const result = coach.previewNextSession(skipped, normal.nextInput, { ...normal.settings,
    exposures: [{ ...normal.metadata, sets: submitted.sets }] });
  const actual = plain030(normal.nextInput);
  actual.exercises[0].history.push(submitted); actual.exercises[0].state = stateOf(skipped);
  const next = coach.prescribeSession(actual);
  assert(result.exercises[0].nextAction.nextSession, "The actual completed extra row contributes an eligible exposure");
  assert.deepEqual(result.exercises[0].nextAction.nextSession.targets,
    next.sets.filter((set) => set.target).map((set) => ({ role: set.role, position: set.position, ...set.anchor })));
  assert.deepEqual(result.exercises[0].nextAction.nextSession.codes, next.exercises[0].sessionStart.codes);
});

test("malformed supplied preview history sets fail per exercise without mutating or invalidating the prescription", () => {
  const original = boundsInput(boundsHistory(1, [10], { rpe: 9 }), { roles: [role({ S: 1 })] });
  const start = coach.prescribeSession(original);
  const done = revise(start, [actual(start, 0, { reps: 10, rpe: 9 })]);
  const settings = preview030(done, original);
  const submitted = exposure030(done, settings.metadata).sets;
  const changes = [
    (sets) => sets.push({ ...sets[0] }),
    (sets) => sets.push({ ...sets[0], setId: "duplicate-position" }),
    (sets) => { sets[0].unexpected = true; },
    (sets) => { delete sets[0].reps; },
    (sets) => { sets[0].role = "invented"; },
    (sets) => { sets[0].position = -1; },
    (sets) => { sets[0].load = Infinity; },
    (sets) => { sets[0].load = -1; },
    (sets) => { sets[0].unit = "stone"; },
    (sets) => { sets[0].reps = 9.5; },
    (sets) => { sets[0].rpe = 11; },
    (sets) => { sets[0].rpeSource = "guessed"; },
    (sets) => { sets[0].resistanceType = ""; },
    (sets) => { sets[0].completed = 1; },
    (sets) => { sets[0].skipped = 1; },
    (sets) => { sets[0].isWarmup = 1; },
    (sets) => { sets[0].sequenceIndex = 1.5; },
    (sets) => { sets[0].targetReps = -1; }
  ];
  for (const change of changes) {
    const sets = plain030(submitted); change(sets);
    const before = JSON.stringify(sets), beforePrescription = JSON.stringify(done);
    const result = coach.previewNextSession(done, settings.nextInput, { ...settings.settings,
      exposures: [{ ...settings.metadata, sets }] });
    assert.equal(result.exercises[0].nextAction.nextSession, null);
    assert.equal(JSON.stringify(done), beforePrescription);
    assert.equal(JSON.stringify(sets), before);
    assert(coach.validatePrescription(result).ok);
  }
  for (const sets of [null, {}, [], [{ ...submitted[0], completed: false }], [{ ...submitted[0], role: "deload" }]]) {
    const result = coach.previewNextSession(done, settings.nextInput, { ...settings.settings,
      exposures: [{ ...settings.metadata, sets }] });
    assert.equal(result.exercises[0].nextAction.nextSession, null);
    assert(coach.validatePrescription(result).ok);
  }
});

test("sparse caller-supplied preview exposure arrays are rejected without dropping holes", () => {
  const original = boundsInput(boundsHistory(1, [10], { rpe: 9 }), { roles: [role({ S: 1 })] });
  const start = coach.prescribeSession(original);
  const done = revise(start, [actual(start, 0, { reps: 10, rpe: 9 })]);
  const settings = preview030(done, original);
  const sets = exposure030(done, settings.metadata).sets;
  const invoke = () => coach.previewNextSession(done, settings.nextInput, { ...settings.settings,
    exposures: [{ ...settings.metadata, sets }] });
  assert(invoke().exercises[0].nextAction.nextSession, "The populated row is otherwise a valid exposure");
  sets.length += 1;
  assert.equal(Object.hasOwn(sets, 1), false);
  const result = invoke();
  assert.equal(result.exercises[0].nextAction.nextSession, null);
  assert.equal(sets.length, 2);
  assert.equal(Object.hasOwn(sets, 1), false, "Validation leaves the caller's sparse array untouched");
  assert(coach.validatePrescription(result).ok);
});

function refreshReviewFactsDigest(prescription) {
  for (const exercise of prescription.exercises) {
    const replay = exercise.revisionReplay;
    replay.factsDigest = coach.stableDigest({ facts: replay.facts, undoLocks: replay.undoLocks, enabled: replay.enabled });
  }
  return prescription;
}

test("review: back-off proposals must match their named row, increment, cap and flag direction", () => {
  const original = boundsInput(boundsHistory(10, [10, 10, 10, 10], { rpe: 9 }), { roles: [role({ S: 4 })] });
  const start = coach.prescribeSession(original);
  const evaluated = revise(start, [actual(start, 0, { reps: 5, rpe: 9 })]);
  const action = suggestion030(evaluated);
  assert.equal(action.code, "back_off_load");
  assert.deepEqual(action.proposal, { load: 85, unit: "lb", reps: 9 });
  assert(coach.validatePrescription(evaluated).ok);
  const changes = [
    ["arbitrary high load", (p) => { suggestion030(p).proposal.load = 1000; }],
    ["not below current target", (p) => { suggestion030(p).proposal.load = 100; }],
    ["off increment grid", (p) => { suggestion030(p).proposal.load = 86; }],
    ["over reduction cap", (p) => { suggestion030(p).proposal.load = 80; }],
    ["wrong increment unit", (p) => { Object.assign(suggestion030(p).proposal, { load: 40, unit: "kg" }); }],
    ["different current reps", (p) => { suggestion030(p).proposal.reps = 10; }],
    ["missing current target load", (p) => { const row = p.sets.find((item) => item.setId === suggestion030(p).setIds[0]); row.target.load = null; row.target.unit = null; }],
    ["no owner increment", (p) => { p.stableTargets[0].roles[0].increment = null; }],
    ["backoff without a flagged source", (p) => { suggestion030(p).flagSetId = null; }],
    ["optional without a below flag", (p) => { Object.assign(suggestion030(p), { code: "remaining_optional", flagSetId: null, proposal: null }); }],
    ["confirm with a below flag", (p) => { Object.assign(suggestion030(p), { code: "confirm_or_continue", proposal: null }); }]
  ];
  for (const [label, change] of changes) {
    const candidate = plain030(evaluated); change(candidate);
    assert.equal(coach.validatePrescription(candidate).ok, false, label);
  }
  const forged = plain030(evaluated); suggestion030(forged).proposal.load = 1000;
  assert.throws(() => revise(forged, forged.exercises[0].revisionReplay.facts), TypeError,
    "An unchanged-facts replay cannot preserve a forged proposal");
  const upperInput = boundsInput(boundsHistory(10, [10, 10], { rpe: 9 }), { roles: [role({ rMin: 1, rMax: 30 })] });
  const upperStart = coach.prescribeSession(upperInput);
  const upper = revise(upperStart, [actual(upperStart, 0, { reps: 20, rpe: 9 })]);
  assert.equal(suggestion030(upper).code, "confirm_or_continue");
  for (const code of ["remaining_optional", "back_off_load"]) {
    const wrong = plain030(upper); const row = wrong.sets[1];
    Object.assign(suggestion030(wrong), { code, setIds: [row.setId], proposal: code === "back_off_load" ? { load: 85, unit: "lb", reps: row.target.reps } : null });
    assert.equal(coach.validatePrescription(wrong).ok, false, code + " requires below, never above");
  }
});

test("review: injury-return previews retain historical skips on default and supplied exposure paths", () => {
  const original = input([exposure(1, [12, 12], { rpe: 9 }), exposure(2, [10, 10], { rpe: 9 })], {
    roles: [role({ S: 2 })], session: { date: "2026-01-04", createdAt: "2026-01-04T12:00:00Z", injurySkippedDates: ["2026-01-03", "2026-01-06"] }
  });
  const start = coach.prescribeSession(original);
  assert(codes(start).includes("injury_reentry"));
  assert.equal(start.exercises[0].deteriorationEpisode.active, false);
  const done = coach.reviseAfterSet(start, { at: "2026-01-04T12:01:00Z",
    sets: start.sets.map((row, index) => actual(start, index, { reps: 8, rpe: 9 })) });
  const next = plain030(original); next.sessionId = "next"; next.evaluationId = "next-evaluation";
  next.date = "2026-01-05"; next.createdAt = "2026-01-05T12:00:00Z";
  const metadata = { exerciseId: "exercise", exposureId: "current-injury-return", date: "2026-01-04", isDeload: false, sessionIsDeload: false };
  const observed = exposure030(done, metadata);
  const realInput = plain030(next); realInput.injurySkippedDates = ["2026-01-03"];
  realInput.exercises[0].history.push(observed); realInput.exercises[0].state = stateOf(done);
  const real = coach.prescribeSession(realInput);
  assert.equal(real.exercises[0].deteriorationEpisode.active, false);
  assert.equal(real.exercises[0].plannedSetCount, 2);
  assert(!codes(real).includes("injury_reentry"), "The historical return does not make the next day a new return");
  for (const supplied of [false, true]) {
    const preview = coach.previewNextSession(done, next, { at: "2026-01-04T13:00:00Z", final: true,
      exposures: [{ ...metadata, ...(supplied ? { sets: observed.sets } : {}) }] }).exercises[0].nextAction.nextSession;
    assert(preview, "The completed return workout has a preview");
    assert.deepEqual(preview.codes, real.exercises[0].sessionStart.codes, supplied ? "supplied" : "default");
    assert.equal(preview.plannedSetCount, real.exercises[0].plannedSetCount);
    assert.deepEqual(preview.targets, real.sets.filter((row) => row.target).map((row) => ({ role: row.role, position: row.position, ...row.anchor })));
    assert.equal(preview.considerDeload, false);
  }
});

test("review: recorded reps-only loads support flags and unchanged-load preview agreement without assistance arithmetic", () => {
  for (const resistanceType of ["assisted_bodyweight", "bodyweight"]) {
    const original = boundsInput(boundsHistory(10, [10, 10], { rpe: 10, load: 50, resistanceType }), {
      resistanceType, roles: [role({ defaultLoad: null })]
    });
    const start = coach.prescribeSession(original);
    assert(start.exercises[0].bounds.baselines.some((sample) => sample.metric === "vs_last" && sample.sampleSize === 18));
    assert(start.exercises[0].bounds.reference.every((reference) => reference.load === 50 && reference.unit === "lb"));
    const flagged = revise(start, [actual(start, 0, { load: 50, unit: "lb", reps: 1, rpe: 9 })]);
    assert.equal(flags030(flagged).find((flag) => flag.setId === start.sets[0].setId)?.direction, "below", resistanceType);
    assert.equal(flags030(flagged)[0].metric, "vs_last");
    const changed = revise(start, [actual(start, 0, { load: 40, unit: "lb", reps: 1, rpe: 9 })]);
    assert.deepEqual(flags030(changed), [], "A changed assistance or recorded load is not vs_last evidence");
    const equivalent = revise(start, [actual(start, 0, { load: 50 / 2.2046226218, unit: "kg", reps: 1, rpe: 9 })]);
    assert.equal(flags030(equivalent)[0]?.direction, "below", "Physical load matching includes unit conversion");
    const complete = revise(flagged, [actual(flagged, 0, { load: 50, unit: "lb", reps: 1, rpe: 9 }), actual(flagged, 1, { load: 50, unit: "lb", reps: 10, rpe: 9 })]);
    const settings = preview030(complete, original, { final: true });
    const observed = exposure030(complete, settings.metadata);
    assert(observed.sets.every((set) => set.load === 50 && set.unit === "lb"));
    const realInput = plain030(settings.nextInput); realInput.exercises[0].history.push(observed); realInput.exercises[0].state = stateOf(complete);
    const real = coach.prescribeSession(realInput);
    for (const supplied of [false, true]) {
      const preview = coach.previewNextSession(complete, settings.nextInput, { ...settings.settings,
        exposures: [{ ...settings.metadata, ...(supplied ? { sets: observed.sets } : {}) }] }).exercises[0].nextAction.nextSession;
      assert(preview);
      assert.deepEqual(preview.targets, real.sets.filter((row) => row.target).map((row) => ({ role: row.role, position: row.position, ...row.anchor })));
      assert.deepEqual(preview.codes, real.exercises[0].sessionStart.codes);
    }
    const alternating = boundsHistory(10, [10, 10], { rpe: 10, load: 50, resistanceType });
    alternating.forEach((entry, index) => entry.sets.forEach((set) => { set.load = index % 2 ? 40 : 50; }));
    assert(!boundsStart(alternating, { resistanceType, roles: [role({ defaultLoad: null })] }).exercises[0].bounds.baselines.some((sample) => sample.metric === "vs_last"),
      "Sampling also requires matching recorded assistance");
  }
});

test("review: current frozen snapshots and undo locks must be bounded and match frozen row targets", () => {
  const start = prescribe([], { roles: [role({ S: 2 })] });
  const complete = revise(start, [actual(start, 0, { reps: 10, rpe: 9 })]);
  assert(coach.validatePrescription(complete).ok);
  for (const [label, base, change] of [
    ["completed snapshot exceeds anchor", complete, (p) => { p.exercises[0].revisionReplay.facts[0].prescribedTarget.reps = 12; }],
    ["completed snapshot differs within bound", complete, (p) => { p.exercises[0].revisionReplay.facts[0].prescribedTarget.reps = 11; }],
    ["completed physical snapshot exceeds anchor", complete, (p) => { p.exercises[0].revisionReplay.facts[0].prescribedTarget.load = 150; }],
    ["skipped snapshot differs", revise(start, [{ setId: start.sets[0].setId, skipped: true }]), (p) => { p.exercises[0].revisionReplay.facts[0].prescribedTarget.reps = 12; }],
    ["edited snapshot differs", revise(start, [{ setId: start.sets[0].setId, edited: true }]), (p) => { p.exercises[0].revisionReplay.facts[0].editedTarget.reps = 12; }],
    ["undo target exceeds anchor", complete, (p) => { p.exercises[0].revisionReplay.undoLocks.push({ setId: p.sets[1].setId, target: { load: 100, unit: "lb", reps: 12 }, downwardIssueOrder: null }); }]
  ]) {
    const candidate = plain030(base); change(candidate); refreshReviewFactsDigest(candidate);
    assert.equal(coach.validatePrescription(candidate).ok, false, label);
  }
  const suppressed = prescribe([], { session: { resolverAction: { code: "stop_or_skip_work" } } });
  const suppressedDone = revise(suppressed, [{ setId: suppressed.sets[0].setId, completed: true,
    load: 100, unit: "lb", reps: 10, rpe: 9, rpeSource: "typed" }]);
  assert.equal(suppressedDone.sets[0].target, null);
  assert.equal(suppressedDone.exercises[0].revisionReplay.facts[0].prescribedTarget, null);
  assert(coach.validatePrescription(suppressedDone).ok, "Legitimate suppressed null snapshots remain valid");
  const corrected = revise(complete, [actual(complete, 0, { reps: 11, rpe: 9 })]);
  assert(coach.validatePrescription(corrected).ok, "A legitimate actual correction remains replayable");
  for (const version of ["1.0.3", "1.0.4"]) {
    const archived = plain030(require("../tests/fixtures/coach-prescription-" + version + "-revised.json"));
    const replay = archived.exercises[0].revisionReplay;
    const fact = replay.facts.find((item) => item.completed);
    fact.prescribedTarget.reps = 12;
    refreshReviewFactsDigest(archived);
    assert(coach.validatePrescription(archived).ok, "Archived snapshot rules remain version-specific: " + version);
  }
});

test("review: a latest completed zero-or-null-rep set cannot resurrect an earlier flag suggestion", () => {
  const original = boundsInput(boundsHistory(10, [20, 20, 20], { rpe: 10 }), { roles: [role({ S: 3, rMin: 1, rMax: 40 })] });
  const start = coach.prescribeSession(original);
  const first = actual(start, 0, { reps: 1, rpe: 9 });
  const initial = revise(start, [first]);
  assert.equal(suggestion030(initial).code, "remaining_optional");
  assert.equal(suggestion030(initial).flagSetId, first.setId);
  for (const reps of [0, null]) {
    const current = revise(initial, [first, actual(initial, 1, { reps, rpe: 9 })]);
    assert.equal(suggestion030(current).flagSetId, null, "Latest completion, not latest evaluable completion, owns the advice");
    assert(["follow_revision", "continue_as_planned"].includes(suggestion030(current).code));
    assert(flags030(current).some((flag) => flag.setId === first.setId), "The earlier flag remains factual information");
  }
});

test("review: valid out-of-window recovery observations cannot erase a shadow below the safety cap", () => {
  const measurementDate = "2026-04-30";
  const day = Date.parse(measurementDate);
  const observations = Array.from({ length: 120 }, (_, index) => ({ date: new Date(day - index * 86400000).toISOString().slice(0, 10),
    sleepMinutes: index ? 420 + index : 100, hrvRmssd: index ? 40 + index : 2, restingHeartRate: index ? 60 + index : 150 }));
  const original = boundsInput(); original.recoveryContext = { measurementDate, observations };
  const reference = coach.prescribeSession(original).recoveryShadow;
  assert(reference);
  const extended = plain030(original);
  extended.recoveryContext.observations.push({ date: new Date(day - 120 * 86400000).toISOString().slice(0, 10), sleepMinutes: 0, hrvRmssd: 0, restingHeartRate: 0 });
  assert.deepEqual(coach.prescribeSession(extended).recoveryShadow, reference, "One more valid old record never changes the current window");
  extended.recoveryContext.observations.push({ date: "2026-05-01", sleepMinutes: 9999, hrvRmssd: 9999, restingHeartRate: 9999 });
  assert.deepEqual(coach.prescribeSession(extended).recoveryShadow, reference, "Future valid records are also ignored");
  for (const date of ["2026-05-01", new Date(day - 120 * 86400000).toISOString().slice(0, 10)]) {
    const duplicateOutside = plain030(extended);
    duplicateOutside.recoveryContext.observations.push(plain030(duplicateOutside.recoveryContext.observations.find((item) => item.date === date)));
    assert.deepEqual(coach.prescribeSession(duplicateOutside).recoveryShadow, reference, "Duplicate out-of-window records are ignored with their dates");
  }
  const duplicateInside = plain030(extended);
  duplicateInside.recoveryContext.observations.push(plain030(duplicateInside.recoveryContext.observations[0]));
  assert.equal(coach.prescribeSession(duplicateInside).recoveryShadow, null, "Duplicate measurement/window dates remain invalid");
  const malformedOutside = plain030(extended);
  malformedOutside.recoveryContext.observations.find((item) => item.date === "2026-05-01").sleepMinutes = -1;
  assert.equal(coach.prescribeSession(malformedOutside).recoveryShadow, null, "Every raw observation is shape-validated before window filtering");
  const oversized = plain030(original);
  oversized.recoveryContext.observations = Array.from({ length: 1001 }, (_, index) => ({ date: new Date(day - index * 86400000).toISOString().slice(0, 10), sleepMinutes: 400, hrvRmssd: 40, restingHeartRate: 60 }));
  assert.equal(coach.prescribeSession(oversized).recoveryShadow, null, "The generous raw input safety cap remains bounded");
});

test("review: mixed preview text describes both below and above sets", () => {
  const original = boundsInput(boundsHistory(10, [20, 20, 20], { rpe: 10 }), { roles: [role({ S: 3, rMin: 1, rMax: 40 })] });
  const start = coach.prescribeSession(original);
  const current = revise(start, [actual(start, 0, { reps: 1, rpe: 9 }), actual(start, 1, { reps: 40, rpe: 9 })]);
  const result = preview030(current, original, { final: true }).prescription.exercises[0].nextAction.nextSession;
  assert.equal(result.flagged, "mixed");
  assert.match(result.text, /Today had sets both below and above your usual range; one session does not change the plan\./);
});


function exactAdviceStart(increment = 5) {
  return boundsStart(boundsHistory(10, [10, 10, 10, 10], { rpe: 9 }), {
    roles: [role({ S: 4, increment: { value: increment, unit: "lb" } })]
  });
}

function exactAdviceBackoff(increment = 5) {
  const start = exactAdviceStart(increment);
  return revise(start, [actual(start, 0, { reps: 5, rpe: 9 })]);
}

for (const load of [95, 90]) {
  test("second review: reject " + load + " lb back-off that cannot attain the next target", () => {
    const evaluated = exactAdviceBackoff();
    assert.deepEqual(suggestion030(evaluated).proposal, { load: 85, unit: "lb", reps: 9 });
    suggestion030(evaluated).proposal.load = load;
    assert.equal(coach.validatePrescription(evaluated).ok, false);
  });
}

test("second review: back-off must be the highest feasible grid load", () => {
  const evaluated = exactAdviceBackoff(1);
  assert.deepEqual(suggestion030(evaluated).proposal, { load: 89, unit: "lb", reps: 9 });
  suggestion030(evaluated).proposal.load = 85;
  assert.equal(coach.validatePrescription(evaluated).ok, false);
});

test("second review: back-off cannot name an already completed row", () => {
  const evaluated = exactAdviceBackoff();
  const completed = evaluated.sets[0];
  suggestion030(evaluated).setIds = [completed.setId];
  suggestion030(evaluated).proposal.reps = completed.target.reps;
  assert.equal(coach.validatePrescription(evaluated).ok, false);
});

function misplacedRichFlag() {
  const model = require("../tests/fixtures/synthetic-coach-backup").syntheticAdvisoryCoachBackup();
  const p = model.sessions[0].coachingPrescription;
  const row = p.sets[1], fact = p.exercises[0].revisionReplay.facts.find((item) => item.setId === row.setId);
  assert.equal(fact.completed, false);
  assert.equal(fact.reps, null);
  assert.equal(fact.completionOrder, null);
  assert.equal(fact.freezeOrder, null);
  flags030(p)[0].setId = row.setId;
  suggestion030(p).flagSetId = row.setId;
  return model;
}

test("second review: a stored flag cannot move to an uncompleted row with null facts", () => {
  const candidate = misplacedRichFlag().sessions[0].coachingPrescription;
  assert.equal(coach.validatePrescription(candidate).ok, false);
});

test("second review: strict backup import rejects a flag moved to an uncompleted row", () => {
  const backup = require("../backup-contract.js");
  const valid = require("../tests/fixtures/synthetic-coach-backup").syntheticAdvisoryCoachBackup();
  assert.doesNotThrow(() => backup.validateAndSanitizeBackup(valid));
  assert.throws(() => backup.validateAndSanitizeBackup(misplacedRichFlag()));
});

test("second review: stored flags exactly match facts, numbers, text and row order", () => {
  const original = boundsInput(boundsHistory(10, [10, 10, 10, 10], { rpe: 9 }), {
    roles: [role({ S: 4, rMin: 1, rMax: 40 })]
  });
  const start = coach.prescribeSession(original);
  const evaluated = revise(start, [actual(start, 0, { reps: 1, rpe: 9 }), actual(start, 2, { reps: 30, rpe: 9 })]);
  assert.equal(flags030(evaluated).length, 2);
  const changes = [
    ["delete flag", (p) => { flags030(p).pop(); }],
    ["delete all flags", (p) => { p.exercises[0].bounds.flags = []; }],
    ["row order", (p) => { flags030(p).reverse(); }],
    ["value", (p) => { flags030(p)[0].value -= 1; }],
    ["expected", (p) => { flags030(p)[0].expected += 1; }],
    ["center", (p) => { flags030(p)[0].center += 0.1; }],
    ["low", (p) => { flags030(p)[0].low += 0.1; }],
    ["high", (p) => { flags030(p)[0].high += 0.1; }],
    ["text", (p) => { flags030(p)[0].text = "A forged factual statement."; }],
    ["comparison exposure", (p) => { flags030(p)[0].comparedExposureId = "invented-prior-exposure"; }],
    ["counterfeit eligible row", (p) => { flags030(p)[0].setId = p.sets[1].setId; }]
  ];
  const accepted = [];
  for (const [label, change] of changes) {
    const candidate = plain030(evaluated); change(candidate);
    if (coach.validatePrescription(candidate).ok) accepted.push(label);
  }
  assert.deepEqual(accepted, [], "No altered recomputable flag field may validate");
});

test("second review: this-session advice exactly matches its facts and current targets", () => {
  const evaluated = exactAdviceBackoff();
  const changes = [
    ["code", (p) => { Object.assign(suggestion030(p), { code: "remaining_optional", proposal: null }); }],
    ["text", (p) => { suggestion030(p).text = "Suggest an arbitrary load."; }],
    ["destination", (p) => { suggestion030(p).setIds = [p.sets[2].setId]; suggestion030(p).proposal.reps = p.sets[2].target.reps; }],
    ["drop source and advice", (p) => { Object.assign(suggestion030(p), { code: "continue_as_planned", flagSetId: null, setIds: [], proposal: null, text: null }); }],
    ["unattainable proposal", (p) => { suggestion030(p).proposal.load = 90; }]
  ];
  const accepted = [];
  for (const [label, change] of changes) {
    const candidate = plain030(evaluated); change(candidate);
    if (coach.validatePrescription(candidate).ok) accepted.push(label);
  }
  assert.deepEqual(accepted, [], "No altered recomputable suggestion field may validate");
});

test("second review: follow-revision selection follows source ordinals rather than row order", () => {
  const start = prescribe([], { roles: [role({ S: 4 })] });
  const third = actual(start, 2, { reps: 12, rpe: 7 });
  let evaluated = revise(start, [third]);
  const first = actual(evaluated, 0, { reps: 12, rpe: 7 });
  evaluated = revise(evaluated, [first, third]);
  assert.equal(suggestion030(evaluated).code, "follow_revision");
  assert.deepEqual(suggestion030(evaluated).setIds, [start.sets[1].setId]);
  assert(evaluated.sets[3].revisions.some((revision) => !revision.superseded && !revision.undone && revision.code === "add_reps"));
  assert(coach.validatePrescription(evaluated).ok);
  const wrong = plain030(evaluated);
  suggestion030(wrong).setIds = [start.sets[3].setId];
  assert.equal(coach.validatePrescription(wrong).ok, false, "An earlier active visible revision is not the current advice");
});

test("second review: follow-revision advice remains exact after corrections, undos, optional marks and disabled revisions", () => {
  const start = prescribe([], { roles: [role({ S: 4 })] });
  const hard = actual(start, 0, { reps: 5, rpe: 10 });
  const reduced = revise(start, [hard]);
  const corrected = revise(reduced, [{ ...hard, reps: 12, rpe: 7 }]);
  const undone = coach.undoRevision(corrected, start.sets[1].setId, "2026-01-20T12:02:00Z");
  const second = actual(reduced, 1, { reps: 5, rpe: 10 });
  const optional = revise(reduced, [hard, second]);
  const disabled = coach.reviseAfterSet(corrected, { at: "2026-01-20T12:03:00Z", revisionEnabled: false,
    sets: [{ ...hard, reps: 12, rpe: 7 }] });
  assert.equal(suggestion030(corrected).code, "follow_revision");
  assert.equal(suggestion030(optional).code, "follow_revision");
  assert.deepEqual(suggestion030(optional).setIds, [start.sets[3].setId]);
  assert(["follow_revision", "continue_as_planned"].includes(suggestion030(undone).code));
  assert.equal(suggestion030(disabled).code, "continue_as_planned");
  const accepted = [];
  for (const [label, evaluated] of [["corrected", corrected], ["undo", undone], ["optional", optional], ["disabled", disabled]]) {
    assert(coach.validatePrescription(evaluated).ok, label + " remains valid engine output");
    const forged = plain030(evaluated);
    suggestion030(forged).text = "A different stored suggestion.";
    if (coach.validatePrescription(forged).ok) accepted.push(label);
  }
  assert.deepEqual(accepted, [], "Correction and audit states do not exempt advice from recomputation");
});

test("second review: follow-revision reason and suggestion cannot be forged together", () => {
  const start = prescribe([], { roles: [role({ S: 3 })] });
  const evaluated = revise(start, [actual(start, 0, { reps: 12, rpe: 7 })]);
  assert.equal(suggestion030(evaluated).code, "follow_revision");
  assert.equal(suggestion030(evaluated).text, evaluated.exercises[0].reasonText);
  const forged = plain030(evaluated);
  const text = "Set 2: use an invented coaching change.";
  forged.exercises[0].reasonText = text;
  suggestion030(forged).text = text;
  assert.equal(coach.validatePrescription(forged).ok, false);
});

test("second review: every stored prescription fixture retains valid version-specific advice", () => {
  const fixtures = path.join(__dirname, "../tests/fixtures");
  for (const name of fs.readdirSync(fixtures).filter((name) => /^coach-prescription-.*\.json$/.test(name))) {
    const prescription = JSON.parse(fs.readFileSync(path.join(fixtures, name), "utf8"));
    const before = JSON.stringify(prescription);
    assert.equal(coach.validatePrescription(prescription).ok, true, name);
    assert.equal(JSON.stringify(prescription), before, name + " remains untouched");
  }
  const backups = require("../tests/fixtures/synthetic-coach-backup");
  for (const make of [backups.syntheticCoachBackup, backups.syntheticAdvisoryCoachBackup]) {
    const prescription = make().sessions[0].coachingPrescription;
    const before = JSON.stringify(prescription);
    assert.equal(coach.validatePrescription(prescription).ok, true, make.name);
    assert.equal(JSON.stringify(prescription), before, make.name + " remains untouched");
  }
});

function validationTimingPrescription() {
  const original = boundsInput(boundsHistory(10, (index) => Array(4).fill(index % 2 ? 10 : 9), { rpe: 9 }), { roles: [role({ S: 4 })] });
  const prototype = original.exercises[0];
  original.exercises = Array.from({ length: 6 }, (_, index) => {
    const exercise = plain030(prototype);
    exercise.exerciseId = "validation-exercise-" + index;
    exercise.variantIdentity = "validation-variant-" + index;
    exercise.history.forEach((prior) => { prior.variantIdentity = exercise.variantIdentity; });
    return exercise;
  });
  const start = coach.prescribeSession(original);
  const facts = original.exercises.map((exercise) => {
    const index = start.sets.findIndex((row) => row.exerciseId === exercise.exerciseId);
    return actual(start, index, { reps: 5, rpe: 9 });
  });
  return revise(start, facts);
}

test("second review: validation timing on six exercises and twenty-four sets", () => {
  const prescription = validationTimingPrescription();
  assert.equal(prescription.exercises.length, 6);
  assert.equal(prescription.sets.length, 24);
  assert(prescription.exercises.every((exercise) => exercise.bounds.flags.length === 1
    && exercise.nextAction.thisSession.code === "back_off_load"));
  for (let index = 0; index < 1000; index += 1) assert(coach.validatePrescription(prescription).ok);
  const milliseconds = [];
  for (let batch = 0; batch < 5; batch += 1) {
    const at = process.hrtime.bigint();
    for (let index = 0; index < 1000; index += 1) assert(coach.validatePrescription(prescription).ok);
    milliseconds.push(Number(process.hrtime.bigint() - at) / 1e6 / 1000);
  }
  const mean = milliseconds.reduce((sum, value) => sum + value, 0) / milliseconds.length;
  const median = milliseconds.slice().sort((a, b) => a - b)[2];
  console.log("validation timing (6 exercises/24 sets; 1000 warmup, 5 x 1000 calls): mean "
    + mean.toFixed(4) + " ms/call, median batch " + median.toFixed(4) + " ms/call");
});

finishTests();
