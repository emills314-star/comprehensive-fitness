"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parseCSV, replayCSV, planSession } = require("./coach-replay.js");
const coach = require("../coach-engine.js");

const fixturePath = path.join(__dirname, "..", "tests", "fixtures",
  "coach-replay.synthetic.csv");
const csv = fs.readFileSync(fixturePath, "utf8");
const boundsCsv = fs.readFileSync(path.join(__dirname, "../tests/fixtures/coach-replay.bounds.synthetic.csv"), "utf8");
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
    console.error(error.stack || String(error));
  }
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

function serialize(rows) {
  const headers = Object.keys(rows[0]);
  const quote = (value) => {
    const text = String(value);
    return /[",\r\n]/.test(text) ? "\"" + text.replace(/"/g, "\"\"") + "\"" : text;
  };
  return [headers.join(","), ...rows.map((row) =>
    headers.map((header) => quote(row[header])).join(","))].join("\r\n") + "\r\n";
}

test("RFC-4180 parser handles BOM, embedded commas, quotes, CRLF and newlines", () => {
  const rows = parseCSV("\uFEFFa,b\r\n\"hello, \"\"coach\"\"\",\"two\nlines\"\r\n");
  assert.deepEqual(rows, [{ a: "hello, \"coach\"", b: "two\nlines" }]);
  assert.throws(() => parseCSV("a,b\n\"unterminated,b"));
  assert.throws(() => parseCSV("a,a\n1,2\n"));
  assert.throws(() => parseCSV("a,b\n1\n"));
});

test("synthetic replay has the exact aggregate-only top-level output shape", () => {
  const result = replayCSV(csv);
  assert.deepEqual(Object.keys(result).sort(), [
    "formatVersion", "aggregateOnly", "approximations", "sessions", "exercises",
    "skippedReasons", "codeDistribution", "unitInferences", "metrics",
    "oscillationCount", "boundViolationCount", "leakage", "setAccounting", "identityCoverage", "bounds"
  ].sort());
  assert.equal(result.aggregateOnly, true);
  assert.equal(result.sessions.total, 8);
  assert(result.sessions.evaluated > 0);
  assert(result.exercises.evaluated > 0);
  assert(result.skippedReasons.no_prior_structure > 0);
  assert(result.identityCoverage.unconfirmed.exposures > 0);
  assert.equal(result.skippedReasons.equipment_identity_unconfirmed, undefined);
  assert(result.skippedReasons.unsupported_resistance > 0);
  assert(result.unitInferences.rows > 0);
  assert.equal(result.oscillationCount, 0);
  assert.equal(result.boundViolationCount, 0);
  assert.equal(result.leakage.passed, true);
  assert.equal(result.leakage.violations, 0);
  assert(result.leakage.sessionHistoryChecks > 0);
  assert(result.leakage.setPrefixChecks > 0);
  assert(result.leakage.futurePerturbationChecks > 0);
  for (const name of ["coach", "repeatLast", "doubleProgression", "coachBetweenSets"]) {
    const metric = result.metrics[name];
    assert(metric.comparedSets > 0);
    assert.equal(metric.setsScored, result.setAccounting.commonScoredSets);
    assert.equal(metric.actualWorkingSets, result.setAccounting.actualWorkingSets);
    assert.equal(metric.coverage, metric.setsScored / metric.actualWorkingSets);
    assert(Number.isFinite(metric.mae));
    assert(Number.isFinite(metric.bias));
    assert(metric.loadMatchRate >= 0 && metric.loadMatchRate <= 1);
    if (metric.overshootRate !== null) {
      assert(metric.overshootRate >= 0 && metric.overshootRate <= 1);
    }
  }
  const encoded = JSON.stringify(result);
  for (const privateText of ["Synthetic Press", "synthetic_press", "secret-machine",
    "2026-01-01", "2026-01-08", "session-1", "row-1"]) {
    assert(!encoded.includes(privateText), "row-level value leaked");
  }
  function inspect(value) {
    if (!value || typeof value !== "object") return;
    assert(!Array.isArray(value), "row-level array in aggregate output");
    Object.keys(value).forEach((key) => {
      assert(!["rows", "records", "sets", "history", "exerciseId", "sessionId",
        "date", "load", "exerciseName"].includes(key)
        || (key === "rows" && value === result.unitInferences)
        || (key === "load" && value === result.bounds.previewAgreement.mismatchReasons && Number.isSafeInteger(value[key])));
      inspect(value[key]);
    });
  }
  inspect(result);
});

test("the last session's retrospective role labels cannot influence its predictions", () => {
  const rows = parseCSV(csv);
  const changed = rows.map((row) => row.session_id === "session-8"
    ? { ...row, set_type: "back_off_set" } : row);
  assert.deepEqual(replayCSV(serialize(changed)), replayCSV(csv));
});

test("future data is excluded from prior-target inference", () => {
  const result = replayCSV(csv);
  assert.equal(result.leakage.violations, 0);
  assert(result.leakage.futurePerturbationChecks >= result.exercises.evaluated);
});

test("optional injury dates produce aggregate injury reentry codes", () => {
  const result = replayCSV(csv, { injuryDates: ["2026-01-04"] });
  assert((result.codeDistribution.injury_reentry || 0) > 0);
  assert.throws(() => replayCSV(csv, { injuryDates: ["2026-02-31"] }));
});

test("explicit deload marks affect history without marking the predicted session", () => {
  const rows = parseCSV(csv).map((row) => row.session_id === "session-4"
    ? { ...row, set_type: "deload" } : row);
  const result = replayCSV(serialize(rows));
  assert.equal(result.codeDistribution.deload_marked || 0, 0);
  assert.equal(result.boundViolationCount, 0);
  assert.equal(result.leakage.violations, 0);
});

test("CLI replays the fixture end to end and prints only aggregate JSON", () => {
  const child = runNode([
    path.join(__dirname, "coach-replay.js"), fixturePath
  ], { encoding: "utf8", timeout: 30000 });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, "");
  const result = JSON.parse(child.stdout);
  assert.deepEqual(result, replayCSV(csv));
  assert(!child.stdout.includes("Synthetic Press"));
  assert(!child.stdout.includes(fixturePath));
});

test("CLI errors do not reveal input paths or row data", () => {
  const marker = path.join(__dirname, "private-synthetic-missing.csv");
  const child = runNode([
    path.join(__dirname, "coach-replay.js"), marker
  ], { encoding: "utf8", timeout: 30000 });
  assert.equal(child.status, 1);
  assert.equal(child.stdout, "");
  assert.equal(child.stderr, "Coach replay failed: invalid input or output destination.\n");
  assert(!child.stderr.includes(marker));
});

function priorFixture(count = 4) {
  return Array.from({ length: count }, (_, index) => ({
    exposureId: "prior-" + index, variantIdentity: "synthetic-key",
    targetVersion: "harness-inferred/v1", date: "2026-01-0" + (index + 1) + "T10:00:00.000Z",
    completed: true, isDeload: false, sessionIsDeload: false,
    sets: [0, 1].map((position) => ({
      setId: "prior-" + index + "-" + position, role: "straight", position,
      sequenceIndex: position, load: 100, unit: "lb", reps: 10, rpe: 8,
      rpeSource: "typed", targetReps: 10, resistanceType: "external", completed: true
    }))
  }));
}

function simpleCSV(exposures) {
  const template = parseCSV(csv).find((row) => row.record_id === "row-2");
  return serialize(exposures.flatMap((sets, index) => sets.map((set, position) => ({
    ...template, record_id: "synthetic-" + index + "-" + position,
    session_id: "synthetic-session-" + index,
    workout_date: "2026-01-" + String(index + 1).padStart(2, "0"),
    workout_time_local: "10:00:00",
    workout_local_datetime: "2026-01-" + String(index + 1).padStart(2, "0") + "T10:00:00",
    set_sequence_in_exercise: String(position + 1), session_set_sequence: String(position + 1),
    source_set_order_kind: "numeric_working", set_type: "straight_working_set",
    is_warmup: "false", load: "100", repetitions: String(set.reps),
    rpe: String(set.rpe === undefined ? 8 : set.rpe)
  }))));
}

test("all predicted-session labels including deload, completion and resistance are leakage-invariant", () => {
  const prior = priorFixture();
  const metadata = { sessionId: "future", at: "2026-01-10T10:00:00.000Z",
    key: "synthetic-key", records: parseCSV(csv).slice(0, 3), isDeload: false,
    resistanceType: "external" };
  const original = planSession(prior, metadata);
  const changed = planSession(prior, {
    ...metadata, isDeload: true, resistanceType: "duration", completed: false,
    records: metadata.records.map((row) => ({
      ...Object.fromEntries(Object.keys(row).map((key) => [key, "changed"])),
      set_type: "deload", is_warmup: "true", completed: "false",
      completion_inference: "not_completed", resistance_type: "duration",
      source_set_order_kind: "warmup", load: "99999", repetitions: "999", rpe: "10"
    }))
  });
  assert.deepEqual(changed, original);
  assert.equal(original.input.isDeload, false);
  assert.equal(original.input.exercises[0].resistanceType, "external");
  const deloadHistory = priorFixture();
  deloadHistory.at(-1).isDeload = true;
  const plan = planSession(deloadHistory, metadata);
  assert(!plan.prescription.exercises[0].comparisonExposureIds.includes("prior-3"));
});

test("fair scoring shares positions after removal and reports actual removed sets", () => {
  const result = replayCSV(simpleCSV([14, 12, 10, 8].map((reps) => [
    { reps }, { reps }
  ])));
  assert(result.setAccounting.coachRemovedPlannedSets > 0);
  assert(result.setAccounting.actualCoachRemovedSets > 0);
  assert(result.setAccounting.actualSetsOutsideCommonPlan > 0);
  const scored = result.setAccounting.commonScoredSets;
  for (const metric of Object.values(result.metrics)) {
    assert.equal(metric.setsScored, scored);
    assert.equal(metric.comparedSets, scored);
    assert.equal(metric.coverage, scored / result.setAccounting.actualWorkingSets);
  }
  assert.equal(result.metrics.coach.phase, "session_start");
  assert.equal(result.metrics.repeatLast.phase, "session_start");
  assert.equal(result.metrics.doubleProgression.phase, "session_start");
  assert.equal(result.metrics.coachBetweenSets.phase, "between_sets");
});

test("added experiment sets and missing actual added sets are counted outside the common cohort", () => {
  const sessions = Array.from({ length: 6 }, () => [{ reps: 10 }, { reps: 10 }]);
  sessions[5].push({ reps: 10 });
  const result = replayCSV(simpleCSV(sessions));
  assert(result.setAccounting.coachAddedPlannedSets > 0);
  assert(result.setAccounting.actualCoachAddedSets > 0);
  assert(result.setAccounting.unperformedCoachAddedSets > 0);
  assert(result.setAccounting.actualSetsOutsideCommonPlan > 0);
  assert.equal(result.metrics.coach.setsScored, result.metrics.repeatLast.setsScored);
});

test("session-start coach errors remain separate from revised coach errors on the same actual sets", () => {
  const result = replayCSV(simpleCSV([
    [{ reps: 10 }, { reps: 10 }],
    [{ reps: 10 }, { reps: 10 }],
    [{ reps: 13, rpe: 7 }, { reps: 10 }]
  ]));
  assert.equal(result.metrics.coach.setsScored, result.metrics.coachBetweenSets.setsScored);
  assert.notEqual(result.metrics.coach.mae, result.metrics.coachBetweenSets.mae);
  assert.equal(result.boundViolationCount, 0);
  assert.equal(result.oscillationCount, 0);
});

test("recorded name and variation identity ignores changing IDs and normalizes whitespace and case", () => {
  const changed = parseCSV(csv).map((row, index) => row.exercise_name_recorded === "Synthetic Press"
    ? { ...row, exercise_name_recorded: "  SYNTHETIC \t PRESS  ", exercise_variation: " FLAT ",
      exercise_id: "changed-id-" + index, comparison_group: "changed-group-" + index } : row);
  assert.deepEqual(replayCSV(serialize(changed)), replayCSV(csv));
});

test("unconfirmed recorded identities remain eligible and have separate aggregate coverage", () => {
  const changed = parseCSV(csv).map((row) => row.exercise_name_recorded === "Synthetic Press"
    ? { ...row, equipment_identity_status: "unconfirmed" } : row);
  const result = replayCSV(serialize(changed));
  assert(result.identityCoverage.unconfirmed.evaluated >= 7);
  assert(result.identityCoverage.unconfirmed.identities >= 2);
  assert(result.identityCoverage.confirmed.identities >= 1);
  assert.equal(result.skippedReasons.equipment_identity_unconfirmed, undefined);
  for (const coverage of Object.values(result.identityCoverage)) {
    assert.equal(coverage.evaluated + coverage.skipped, coverage.exposures);
    assert.equal(coverage.coverage, coverage.actualWorkingSets
      ? coverage.setsScored / coverage.actualWorkingSets : null);
  }
  assert.equal(result.identityCoverage.confirmed.actualWorkingSets
    + result.identityCoverage.unconfirmed.actualWorkingSets, result.setAccounting.actualWorkingSets);
  assert.equal(result.identityCoverage.confirmed.setsScored
    + result.identityCoverage.unconfirmed.setsScored, result.setAccounting.commonScoredSets);
});

test("explicit writer mapping conflicts and unmapped flags remain exclusions", () => {
  const changed = parseCSV(csv).map((row) => ({
    ...row, exercise_mapping_unmapped: row.session_id === "session-2" ? "true" : "false",
    exercise_mapping_conflict: row.session_id === "session-3" ? "true" : "false"
  }));
  const result = replayCSV(serialize(changed));
  assert.equal(result.skippedReasons.mapping_unmapped, 1);
  assert.equal(result.skippedReasons.mapping_conflict, 1);
  assert.equal(result.boundViolationCount, 0);
  assert.equal(result.leakage.passed, true);
});

test("bounds fixture reports ready coverage, both flag metrics, advice and next-session aggregates without rows", () => {
  const result = replayCSV(boundsCsv);
  const bounds = result.bounds;
  assert.equal(result.formatVersion, "comprehensive-fitness-coach-replay/1.1.0");
  assert(bounds.evaluatedWorkingSets > bounds.setsWithReadyBaseline);
  assert(bounds.setsWithReadyBaseline > 0);
  assert(bounds.flaggedSets > 0);
  for (const metric of ["vs_last", "set_drop"]) {
    assert(bounds.flagsByMetricAndDirection[metric].below > 0, metric + " below flags");
    assert(bounds.flagsByMetricAndDirection[metric].above > 0, metric + " above flags");
  }
  assert.equal(bounds.flaggedSets, Object.values(bounds.flagsByMetricAndDirection)
    .reduce((sum, directions) => sum + directions.below + directions.above, 0));
  assert.equal(bounds.flaggedSetRate, bounds.flaggedSets / bounds.evaluatedWorkingSets);
  assert.equal(bounds.flaggedReadySetRate, bounds.flaggedSets / bounds.setsWithReadyBaseline);
  assert(bounds.exposuresWithFlags > 0);
  assert(bounds.exposuresWithBelowFlags > 0);
  assert.equal(bounds.exposureFlagRate, bounds.exposuresWithFlags / bounds.evaluatedExposures);
  assert.equal(bounds.exposureBelowFlagRate, bounds.exposuresWithBelowFlags / bounds.evaluatedExposures);
  assert.equal(Object.values(bounds.thisSessionCodes).reduce((sum, value) => sum + value, 0), bounds.evaluatedExposures);
  assert(bounds.thisSessionCodes.none > 0);
  assert(bounds.backoffProposals > 0, "Intermediate advice must be counted before terminal none replaces it");
  assert(bounds.meanBackoffReductionFraction > 0);
  assert(bounds.meanBackoffReductionFraction <= coach.COACH_PARAMETERS_V1.backoffFraction + 1e-8);
  assert(bounds.previewsProduced > 0);
  assert(bounds.considerDeload > 0);
  assert(bounds.previewAgreement.compared > 0);
  assert(bounds.previewAgreement.matched > 0);
  assert.equal(bounds.previewAgreement.rate, bounds.previewAgreement.matched / bounds.previewAgreement.compared);
  const buckets = ["<=1", "<=2", "<=2.5", "<=3", "<=3.5", "<=4", ">4"];
  let measured = 0;
  for (const metric of Object.values(bounds.deviationHistogram)) {
    for (const histogram of Object.values(metric)) {
      assert.deepEqual(Object.keys(histogram), buckets);
      assert(Object.values(histogram).every((value) => Number.isSafeInteger(value) && value >= 0));
      measured += Object.values(histogram).reduce((sum, value) => sum + value, 0);
    }
  }
  assert.equal(measured, bounds.setsWithReadyBaseline, "One disjoint histogram bucket per computable set");
  assert.equal(result.leakage.boundsHistoryChecks, result.leakage.sessionHistoryChecks);
  assert.equal(result.leakage.passed, true);
  assert.equal(result.boundViolationCount, 0);
  const encoded = JSON.stringify(result);
  for (const privateText of ["Synthetic Bounds", "bounds-session-", "bounds-press", "2026-02-01"]) {
    assert(!encoded.includes(privateText), "Only aggregate output is permitted");
  }
  const inspect = (value) => {
    if (!value || typeof value !== "object") return;
    assert(!Array.isArray(value), "No row arrays in aggregate output");
    Object.values(value).forEach(inspect);
  };
  inspect(result);
});

test("bounds calibration histograms include unflagged values in each disjoint bucket and direction", () => {
  const parameters = coach.COACH_PARAMETERS_V1;
  const stableCount = parameters.boundsMinimumSamples + 2;
  const expectedReps = Math.max(20, Math.ceil(parameters.boundsSpreadFloor / parameters.boundsRelativeFloor));
  const scale = Math.max(parameters.boundsSpreadFloor, parameters.boundsRelativeFloor * expectedReps);
  const normal = Array.from({ length: stableCount + 1 }, () => [{ reps: expectedReps }, { reps: expectedReps }]);
  const baseline = replayCSV(simpleCSV(normal)).bounds;
  const cases = [[0.5, "<=1"], [1.5, "<=2"], [2.25, "<=2.5"], [2.75, "<=3"],
    [3.25, "<=3.5"], [3.75, "<=4"], [4.5, ">4"]].map(([ratio, bucket]) => [Math.round(ratio * scale), bucket]);
  for (const direction of ["below", "above"]) for (const [deviation, bucket] of cases) {
    const exposures = normal.map((sets) => sets.map((set) => ({ ...set })));
    exposures.at(-1)[0].reps += direction === "below" ? -deviation : deviation;
    const result = replayCSV(simpleCSV(exposures)).bounds;
    const expected = JSON.parse(JSON.stringify(baseline.deviationHistogram));
    expected.vs_last.above["<=1"] -= 1;
    expected.vs_last[direction][bucket] += 1;
    assert.deepEqual(result.deviationHistogram, expected, direction + " " + bucket);
  }
});

test("eight-exposure target inference does not trim retained bounds samples or admit future exposures", () => {
  const makePrior = (count) => Array.from({ length: count }, (_, index) => ({
    ...priorFixture(1)[0], exposureId: "bounds-prior-" + index,
    date: new Date(Date.UTC(2026, 0, index + 1, 10)).toISOString()
  }));
  const minimum = coach.COACH_PARAMETERS_V1.boundsMinimumSamples;
  for (const count of [minimum - 1, minimum, minimum + 3]) {
    const prior = makePrior(count);
    const metadata = { sessionId: "bounds-current", key: "synthetic-key", at: "2026-02-01T10:00:00.000Z" };
    const plan = planSession(prior, metadata);
    const baseline = plan.prescription.exercises[0].bounds.baselines.find((entry) => entry.metric === "set_drop" && entry.position === 1);
    if (count < minimum) assert.equal(baseline, undefined);
    else assert.equal(baseline.sampleSize, Math.min(count, coach.COACH_PARAMETERS_V1.boundsWindow));
    assert.equal(plan.input.exercises[0].history.length, count);
    const changed = [...prior, { ...prior[0], date: metadata.at, exposureId: "current-forbidden" },
      { ...prior[0], date: "2026-03-01T10:00:00Z", exposureId: "future-forbidden",
        sets: prior[0].sets.map((set) => ({ ...set, reps: 999 })) }];
    assert.deepEqual(planSession(changed, metadata), plan);
  }
});

test("preview agreement excludes changed inferred targets and injury or layoff reentry starts", () => {
  const normal = simpleCSV(Array.from({ length: 4 }, () => [{ reps: 10 }, { reps: 10 }]));
  const baseline = replayCSV(normal).bounds.previewAgreement;
  assert.equal(baseline.compared, 2);
  assert.equal(baseline.matched, 2);
  const changedTargets = parseCSV(normal).map((row) => row.session_id === "synthetic-session-2" ? { ...row, load: "200" } : row);
  assert.equal(replayCSV(serialize(changedTargets)).bounds.previewAgreement.compared, 1);
  assert.equal(replayCSV(normal, { injuryDates: ["2026-01-03"] }).bounds.previewAgreement.compared, 1);
  const layoff = parseCSV(normal).map((row) => {
    const shifted = { "synthetic-session-2": "2026-02-15", "synthetic-session-3": "2026-02-16" }[row.session_id];
    return shifted ? { ...row, workout_date: shifted, workout_local_datetime: shifted + "T10:00:00" } : row;
  });
  assert.equal(replayCSV(serialize(layoff)).bounds.previewAgreement.compared, 1);
});

test("preview mismatch diagnostics partition first differences and count overlapping modelling facts without rows", () => {
  const normal = (rpe = 8) => [{ reps: 10, rpe }, { reps: 10, rpe }];
  const backoff = (load = 100) => Array.from({ length: 3 }, () => ({ reps: 10, rpe: 8, type: "back_off_set", load }));
  const diagnosticCSV = (exposures) => serialize(parseCSV(simpleCSV(exposures)).map((row) => {
    const index = Number(row.session_id.split("-").at(-1));
    const set = exposures[index][Number(row.set_sequence_in_exercise) - 1];
    return { ...row, set_type: set.type || "straight_working_set", load: String(set.load ?? 100), rpe: set.rpe === null ? "" : row.rpe };
  }));
  const cases = [
    { exposures: [...Array.from({ length: 3 }, () => normal()), backoff(), normal()],
      reasons: { set_count: 1, load: 0, reps: 0 }, outside: 1, unknown: 0 },
    { exposures: [backoff(80), ...Array.from({ length: 4 }, () => normal()), backoff(80), normal()],
      reasons: { set_count: 0, load: 1, reps: 0 }, outside: 0, unknown: 0 },
    { exposures: [...Array.from({ length: 3 }, () => normal(null)), [...normal(null), { reps: 10, rpe: null }], normal(null)],
      reasons: { set_count: 0, load: 0, reps: 2 }, outside: 1, unknown: 2 }
  ];
  for (const scenario of cases) {
    const result = replayCSV(diagnosticCSV(scenario.exposures));
    const agreement = result.bounds.previewAgreement;
    assert.deepEqual(agreement.mismatchReasons, scenario.reasons);
    assert.equal(Object.values(agreement.mismatchReasons).reduce((sum, count) => sum + count, 0), agreement.compared - agreement.matched,
      "Each mismatch belongs to exactly its first differing plan aspect");
    assert.equal(agreement.mismatchesWithRowsOutsidePlan, scenario.outside);
    assert.equal(agreement.mismatchesWithoutTypedRpe, scenario.unknown);
    assert.equal(result.leakage.passed, true);
    const encoded = JSON.stringify(result);
    assert(!encoded.includes("synthetic-session") && !encoded.includes("synthetic-0-0") && !encoded.includes("Synthetic Press"));
    function counters(value) {
      if (!value || typeof value !== "object") { assert(value === null || typeof value === "number"); return; }
      assert(!Array.isArray(value)); Object.values(value).forEach(counters);
    }
    counters(agreement);
  }
  const matched = replayCSV(simpleCSV(Array.from({ length: 4 }, () => normal()))).bounds.previewAgreement;
  assert.deepEqual(matched.mismatchReasons, { set_count: 0, load: 0, reps: 0 });
  assert.equal(matched.mismatchesWithRowsOutsidePlan, 0);
  assert.equal(matched.mismatchesWithoutTypedRpe, 0);
});

test("subprocess reporting distinguishes unavailable spawning from a child failure", () => {
  const messages = [];
  const denied = Object.assign(new Error("synthetic sandbox denial"), { code: "EACCES" });
  assert.throws(() => runNode([], {}, () => ({ status: null, error: denied }),
    (message) => messages.push(message)), (error) => error.skip === true);
  assert.match(messages[0], /SPAWN ERROR EACCES.*synthetic sandbox denial/);
  const child = runNode([], {}, () => ({ status: 2, pid: 123, stderr: "child assertion failed" }));
  assert.equal(child.status, 2);
  assert.throws(() => runNode([], {}, () => ({ status: null, pid: 123, signal: "SIGTERM" })),
    (error) => !error.skip && /SIGTERM/.test(error.message));
});

console.log((failures.length ? "FAIL" : "PASS") + " coach-replay: " + count + " tests"
  + (skipped ? ", " + skipped + " skipped" : "") + (failures.length ? ", " + failures.length + " failed" : ""));
if (failures.length) process.exitCode = 1;
