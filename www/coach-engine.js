/**
 * Pure deterministic UMD coach. No DOM, storage, app globals or clock reads.
 *
 * prescribeSession({
 *   sessionId,evaluationId,createdAt,date,isDeload?,
 *   readiness?:"usual"|"meaningfully_poor"|"unusually_good",
 *   resolverAction?:null|{code,overridden?},
 *   injurySkippedDates?:["YYYY-MM-DD"],
 *   recoveryContext?:{measurementDate,observations:[{date,sleepMinutes,hrvRmssd,restingHeartRate}]},
 *   exercises:[{
 *     exerciseId,variantIdentity,resistanceType,targetVersion,isDeload?,
 *     roles:[{
 *       role,S,rMin,rMax,eMin,eMax,restSeconds,
 *       increment:null|{value,unit:"lb"|"kg"},
 *       defaultLoad:null|{value,unit:"lb"|"kg"},defaultReps:null|integer
 *     }],
 *     sets?:[{setId,role,position,sequenceIndex}],
 *     history:[{
 *       exposureId,variantIdentity,targetVersion,date,completed,
 *       isDeload?,sessionIsDeload?,
 *       sets:[{setId,role,position,sequenceIndex?,load,unit,reps,rpe,rpeSource,
 *         targetReps?,resistanceType,completed,skipped?,isWarmup?}]
 *     }],
 *     state?:{deteriorationEpisode,addedSetExperiment}
 *   }]
 * })
 *
 * Dates are supplied ISO values. History must precede createdAt and retain at
 * least four comparable exposures plus needed predecessors. Identity, target
 * version and resistance must match. Positions are zero-based. Deload exposures
 * are excluded; injury reentry is derived from skipped dates. Carry the previous
 * output's episode/experiment state only across compatible target versions.
 *
 * reviseAfterSet(prescription,{
 *   at,revisionEnabled?,undoLocks?:[{setId,target,downwardIssueOrder?}],
 *   sets:[{setId,completed,skipped?,edited?,load,unit,reps,rpe,rpeSource,
 *     loadSource?,repsSource?,completionOrder?,freezeOrder?,downwardIssueOrder?,prescribedTarget?,editedTarget?}]
 * },completedSetId)
 *
 * Supply all current facts. Captured completionOrder and freezeOrder share one
 * immutable event sequence. Supplied ordinals are relative hints among new events
 * in that call, never absolute values. Unhinted freeze-only events precede the
 * completions; hinted events sort by hint, then freeze before completion, then
 * array order. Unhinted completions follow in array order. New ordinals always
 * exceed every stored ordinal; captured ordinals never change while retained.
 * Carry captured ordinals for a fresh replay. downwardIssueOrder captures the source
 * completion that issued a standing frozen reduction (also stored on downward undo
 * locks); no-reversal begins at that event, preserving legitimate earlier increases.
 * A skip before a completion is excluded from its destinations; a skip
 * after a revision retains that revision without redirecting it. prescribedTarget
 * is the target shown at completion or skip; editedTarget freezes an edited row.
 * These snapshots and the first freeze ordinal persist across frozen status changes,
 * including skip-to-completed transitions. Snapshots are captured when first
 * observed if omitted, then retained through corrections. Actual app observations
 * are never modified. Changing session-start conditions requires prescribeSession.
 *
 * Section 7 representation:
 * stableTargets[] freezes exercise identity, resistance, targetVersion and roles.
 * exercises[] holds exerciseId,variantIdentity,plannedSetCount,optionalSetIds,
 * codes,reasonText,comparisonExposureIds,increaseBlockedReasons,
 * deteriorationEpisode,addedSetExperiment,sessionStart,revisionReplay,bounds,nextAction.
 * sets[] holds setId,exerciseId,role,position,sequenceIndex,anchor,targetRpe,
 * target,revisions. Targets are {load,unit,reps}; null means no prescription.
 * Revisions are {revisionId,at,afterSetId,from,to,code,undone,locked,superseded}.
 *
 * sessionStart={codes,reasonText} is immutable. Every evaluation rebuilds active
 * decisions from anchors in completion order. Superseded records remain audit-only.
 * revisionReplay={generation,factsDigest,facts,undoLocks,enabled,at} retains minimal
 * evaluation facts so undoRevision(prescription,setId,optionalAt) can also replay.
 * Generation namespaces audit IDs and never influences decisions.
 *
 * bounds={status,baselines,reference,flags} freezes per-role vs-last and per-position
 * set-drop median/MAD baselines; replay chooses one metric per completed working row.
 * Flags use raw strict comparisons; stored deviations/bands round to two decimals.
 * Current-version validation recomputes flags and this-session advice exactly from
 * stored facts; next-session previews remain structurally validated.
 * nextAction={thisSession,nextSession} is advisory only and never changes targets.
 * A changed replay clears nextSession. previewNextSession(prescription,input,
 * {at,final,exposures:[{exerciseId,exposureId,date,isDeload,sessionIsDeload,sets?}]}) builds
 * current exposures from captured facts, or validated caller-supplied history sets
 * (including actual extra positions and the original targetReps provenance), then
 * runs ordinary start rules once with
 * usual readiness and carried state, retaining historical injury skips through the
 * current exposure day; only nextAction.nextSession is changed.
 * Replay, undo and preview require the current contract/engine/parameter triple.
 * recoveryShadow is null or marker statuses with applied:false. Invalid
 * recoveryContext yields null; context is excluded from the input digest and every
 * decision, flag and suggestion. Only the measurement day and prior 28 calendar
 * dates contribute. At most 1000 raw observations are accepted as an input-safety
 * bound; valid older/future records are ignored. No raw wearable values are stored.
 *
 * deteriorationEpisode={active,reduced,badStreak,stableExposures,
 *   detectedExposureId,lastExposureId,holdIssuedAfterExposureId}.
 * addedSetExperiment[]={role,active,remainingExposures,startedAfterExposureId,
 *   lastExposureId,endedReason,excludedThroughExposureId}.
 *
 * Returned objects have recursive canonical key order. Array order is preserved.
 * Stable targets and sessionStart snapshots are deeply frozen. Inputs are untouched.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ComprehensiveFitnessCoach = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const COACH_CONTRACT_VERSION = "comprehensive-fitness-coach/1.1.0";
  const ENGINE_VERSION = "comprehensive-fitness-coach-engine/1.1.0";
  const PARAMETER_VERSION = "comprehensive-fitness-coach-parameters/1.1.0";
  const REPLAY_FACT_KEYS = ["setId", "completed", "skipped", "edited", "load", "unit",
    "reps", "rpe", "rpeSource", "completionOrder", "prescribedTarget", "editedTarget"];
  const eventOrdinal = (value) => Number.isSafeInteger(value) && value >= 0;
  const ENGINE_VERSION_PROFILES = Object.freeze({
    "comprehensive-fitness-coach-engine/1.0.3": Object.freeze({
      contractVersion: "comprehensive-fitness-coach/1.0.0",
      parameterVersion: "comprehensive-fitness-coach-parameters/1.0.0",
      factKeys: Object.freeze(REPLAY_FACT_KEYS.slice()),
      validFactOrders: (fact) => fact.completionOrder === null || Number.isFinite(fact.completionOrder)
    }),
    "comprehensive-fitness-coach-engine/1.0.4": Object.freeze({
      contractVersion: "comprehensive-fitness-coach/1.0.0",
      parameterVersion: "comprehensive-fitness-coach-parameters/1.0.0",
      factKeys: Object.freeze([...REPLAY_FACT_KEYS, "freezeOrder"]),
      validFactOrders: (fact) => (fact.completionOrder === null || eventOrdinal(fact.completionOrder))
        && (fact.freezeOrder === null || eventOrdinal(fact.freezeOrder))
        && ((fact.completed || fact.skipped || fact.edited) === (fact.freezeOrder !== null))
        && (fact.completed === (fact.completionOrder !== null))
        && (!fact.completed || fact.freezeOrder <= fact.completionOrder)
    })
  });
  const CURRENT_PROFILE = Object.freeze({
    contractVersion: COACH_CONTRACT_VERSION,
    parameterVersion: PARAMETER_VERSION,
    factKeys: Object.freeze([...REPLAY_FACT_KEYS, "freezeOrder", "downwardIssueOrder"]),
    validFactOrders: (fact) => ENGINE_VERSION_PROFILES["comprehensive-fitness-coach-engine/1.0.4"].validFactOrders(fact)
      && (fact.downwardIssueOrder === null || (eventOrdinal(fact.downwardIssueOrder)
        && fact.freezeOrder !== null && fact.downwardIssueOrder <= fact.freezeOrder))
  });
  const VERSION_PROFILES = Object.freeze({ ...ENGINE_VERSION_PROFILES, [ENGINE_VERSION]: CURRENT_PROFILE });
  const SUPPORTED_ENGINE_VERSIONS = Object.freeze(Object.keys(VERSION_PROFILES));
  const COACH_PARAMETERS_V1 = Object.freeze({
    historyExposures: 4, // Section 3: uncalibrated assumption.
    minimumExposures: 2, // Section 3: uncalibrated assumption.
    layoffDays: 28, // Section 3: uncalibrated assumption.
    injuryReturnExposures: 1, // Section 3: uncalibrated assumption.
    deteriorationRepLoss: 2, // Section 4.2: uncalibrated assumption.
    deteriorationRpeRise: 1, // Section 4.2: uncalibrated assumption.
    deteriorationExposures: 2, // Section 4.2: uncalibrated assumption.
    stableResetExposures: 2, // Section 4.2: uncalibrated assumption.
    reductionFraction: 0.05, // Sections 4.2/5: uncalibrated assumption.
    progressionExposures: 2, // Section 4.3: uncalibrated assumption.
    increaseFraction: 0.10, // Sections 4.3/5: uncalibrated assumption.
    midpointDivisor: 2, // Section 4.3: uncalibrated assumption.
    repStep: 1, // Sections 4.3/5: uncalibrated assumption.
    plateauExposures: 4, // Section 4.4: uncalibrated assumption.
    experimentExposures: 3, // Section 4.4: uncalibrated assumption.
    setAdjustment: 1, // Section 4.4: uncalibrated assumption.
    minimumSets: 1, // Section 4.4: uncalibrated assumption.
    revisionRepBound: 1, // Section 5: uncalibrated assumption.
    revisionIncrementBound: 1, // Section 5: uncalibrated assumption.
    revisionRepSurplus: 2, // Section 5: uncalibrated assumption.
    revisionRepDeficit: 2, // Section 5: uncalibrated assumption.
    revisionEasyMargin: 1, // Section 5: uncalibrated assumption.
    revisionHardMargin: 1, // Section 5: uncalibrated assumption.
    optionalRepDeficit: 2, // Section 5: uncalibrated assumption.
    optionalRpe: 9.5, // Section 5: uncalibrated assumption.
    boundsWindow: 30, // Section 5A: uncalibrated assumption.
    boundsMinimumSamples: 8, // Section 5A: uncalibrated assumption.
    boundsSpreadFloor: 1, // Section 5A: uncalibrated assumption.
    boundsRelativeFloor: 0.15, // Section 5A: uncalibrated assumption.
    boundsWidth: 3, // Section 5A: uncalibrated assumption.
    boundsLoadTolerance: 0.10, // Section 5A: uncalibrated assumption.
    backoffFraction: 0.15, // Section 5B: uncalibrated assumption.
    recoveryBaselineDays: 28, // Section 8: uncalibrated assumption.
    recoveryMinimumDays: 14, // Section 8: uncalibrated assumption.
    recoveryMarkerCount: 2, // Section 8 shadow example: uncalibrated assumption.
    recoveryMarkerTotal: 3, // Section 8 shadow example: uncalibrated assumption.
    recoveryLowPercentile: 10, // Section 8 shadow example: uncalibrated assumption.
    recoveryHighPercentile: 90, // Section 8 shadow example: uncalibrated assumption.
    recoveryEvaluationMinimumWeeks: 6, // Section 8: uncalibrated assumption.
    recoveryEvaluationMaximumWeeks: 8, // Section 8: uncalibrated assumption.
    shadowMinimumWeeks: 2, // Section 10: uncalibrated assumption.
    shadowMaximumWeeks: 3 // Section 10: uncalibrated assumption.
  });
  const P = COACH_PARAMETERS_V1;
  const LB_PER_KG = 2.2046226218;
  const DAY_MS = 86400000;
  const EPSILON = 1e-8;
  const ROLES = ["warmup", "top", "backoff", "straight", "drop", "failure",
    "amrap", "technique", "deload", "unknown"];
  const CODES = ["seed", "add_reps", "add_load", "hold", "deteriorating_hold",
    "reduce_load", "increment_too_coarse", "add_set", "remove_set",
    "readiness_hold", "exception_suppressed", "layoff_reentry",
    "injury_reentry", "deload_marked", "factual_only"];
  const REVISION_CODES = ["event_evaluated", "add_reps", "add_load",
    "reduce_reps", "reduce_load", "increment_too_coarse", "optional_last_set",
    "completed_target", "skipped_target", "edit_lock", "undo_lock"];
  const EXTERNAL = ["external", "bodyweight_plus_load"];
  const REPS_ONLY = ["bodyweight", "assisted_bodyweight"];

  function clone(value, depth = 0) {
    if (depth > 30) throw new TypeError("Coach JSON nesting is too deep.");
    if (value === null || typeof value === "string" || typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (Array.isArray(value)) return value.map((item) => clone(item, depth + 1));
    if (!value || typeof value !== "object"
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
      throw new TypeError("Coach values must be finite JSON.");
    }
    const result = {};
    Object.keys(value).sort().forEach((key) => {
      if (["__proto__", "prototype", "constructor"].includes(key)) {
        throw new TypeError("Forbidden coach key.");
      }
      if (value[key] !== undefined) result[key] = clone(value[key], depth + 1);
    });
    return result;
  }

  // Validation needs the same finite-JSON guard as clone, without allocating a
  // canonical copy of every stored row, fact and audit record on each render.
  function checkJson(value, depth = 0) {
    if (depth > 30) throw new TypeError("Coach JSON nesting is too deep.");
    if (value === null || typeof value === "string" || typeof value === "boolean"
      || typeof value === "number" && Number.isFinite(value)) return;
    if (Array.isArray(value)) { value.forEach((item) => checkJson(item, depth + 1)); return; }
    if (!value || typeof value !== "object") throw new TypeError("Coach values must be finite JSON.");
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError("Coach values must be finite JSON.");
    for (const key of Object.keys(value)) {
      if (key === "__proto__" || key === "prototype" || key === "constructor") throw new TypeError("Forbidden coach key.");
      if (value[key] !== undefined) checkJson(value[key], depth + 1);
    }
  }

  function stableDigest(value) {
    const text = JSON.stringify(clone(value));
    let first = 0x811c9dc5;
    let second = 0x9e3779b9;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      first = Math.imul(first ^ code, 0x01000193) >>> 0;
      second = Math.imul(second ^ code, 0x85ebca6b) >>> 0;
      second = ((second << 13) | (second >>> 19)) >>> 0;
    }
    return "fnv1a64:" + first.toString(16).padStart(8, "0")
      + second.toString(16).padStart(8, "0");
  }

  function freeze(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }

  function canonicalPrescription(value) {
    const output = clone(value);
    freeze(output.stableTargets);
    output.exercises.forEach((exercise) => {
      freeze(exercise.sessionStart);
      if (exercise.bounds) { freeze(exercise.bounds.baselines); freeze(exercise.bounds.reference); }
    });
    return output;
  }

  function time(value) {
    if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
      throw new TypeError("A supplied ISO date or timestamp is required.");
    }
    return Date.parse(value);
  }

  // Chronology (plan §4.5, handoff §3.1). A date-only string is a local
  // calendar date, never an instant: `Date.parse("2026-11-20")` is UTC
  // midnight, which east of UTC falls after a same-day morning workout.
  const LOCAL_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
  const FLOATING_DATETIME_PATTERN = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

  function calendarDate(text) {
    const match = LOCAL_DATE_PATTERN.exec(text);
    if (!match) return false;
    const month = Number(match[2]);
    const day = Number(match[3]);
    const probe = new Date(Date.UTC(Number(match[1]), month - 1, day));
    return probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
  }

  function localDateKey(value) {
    if (typeof value === "string" && calendarDate(value)) return value;
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value) && !calendarDate(value.slice(0, 10))) {
      throw new TypeError("A real calendar date is required.");
    }
    const floating = typeof value === "string" ? FLOATING_DATETIME_PATTERN.exec(value) : null;
    if (floating && calendarDate(floating[1]) && Number.isFinite(Date.parse(value))) return floating[1];
    const instantValue = new Date(time(value));
    return instantValue.getFullYear() + "-" + String(instantValue.getMonth() + 1).padStart(2, "0")
      + "-" + String(instantValue.getDate()).padStart(2, "0");
  }

  // An instant only when the value carries a time; a date-only value has none.
  function completionInstant(value) {
    if (typeof value !== "string" || calendarDate(value)) return null;
    if (/^\d{4}-\d{2}-\d{2}T/.test(value) && !calendarDate(value.slice(0, 10))) return null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  // Order by local calendar date, then completion time, then id. A same-day
  // item with no known completion time sorts before every timed one.
  // Precompute once per item when sorting many: { day, at, id }.
  function chronologyKey(item) {
    return { day: localDateKey(item.date),
      at: completionInstant(item.completedAt) ?? completionInstant(item.date), id: String(item.id ?? "") };
  }

  function compareChronologyKeys(a, b) {
    if (a.day !== b.day) return a.day < b.day ? -1 : 1;
    if (a.at !== b.at) {
      if (a.at === null) return -1;
      if (b.at === null) return 1;
      return a.at - b.at;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }

  function compareChronological(a, b) {
    return compareChronologyKeys(chronologyKey(a), chronologyKey(b));
  }

  // True only when the item is proven to precede the reference session: an
  // earlier local date, or the same local date with a completion instant
  // before the reference's creation instant. Unproven same-day items are out.
  function occursBefore(item, reference) {
    const day = localDateKey(item.date);
    const referenceDay = localDateKey(reference.date);
    if (day !== referenceDay) return day < referenceDay;
    const at = completionInstant(item.completedAt) ?? completionInstant(item.date);
    const referenceAt = completionInstant(reference.createdAt);
    return at !== null && referenceAt !== null && at < referenceAt;
  }

  function physicalLoad(load, unit) {
    if (!Number.isFinite(load) || !["lb", "kg"].includes(unit)) return null;
    return unit === "kg" ? load * LB_PER_KG : load;
  }

  function sameLoad(a, b) {
    const first = physicalLoad(a.load, a.unit);
    const second = physicalLoad(b.load, b.unit);
    return first !== null && second !== null
      && Math.abs(first - second) <= EPSILON * Math.max(1, first, second);
  }

  function clamp(value, role) {
    return Math.max(role.rMin, Math.min(role.rMax, Math.round(value)));
  }

  function typed(set) {
    return set && set.rpeSource === "typed" && Number.isFinite(set.rpe)
      && set.rpe >= 0 && set.rpe <= 10;
  }

  function working(role) {
    return !["warmup", "drop", "deload", "unknown"].includes(role);
  }

  function usable(set) {
    return set.completed === true && !set.skipped && !set.isWarmup
      && working(set.role) && Number.isInteger(set.reps) && set.reps > 0;
  }

  function atPosition(exposure, role, position) {
    return exposure && exposure.sets.find((set) => usable(set)
      && set.role === role && set.position === position);
  }

  function isDeload(exposure) {
    return Boolean(exposure.isDeload || exposure.sessionIsDeload
      || exposure.sets.some((set) => set.role === "deload" || set.setType === "deload"));
  }

  function loadTarget(set) {
    return set && Number.isFinite(set.load) && ["lb", "kg"].includes(set.unit)
      ? { load: set.load, unit: set.unit } : { load: null, unit: null };
  }

  function targetsEqual(a, b) {
    if (a === null || b === null) return a === b;
    return a.reps === b.reps && ((a.load === null && b.load === null
      && a.unit === null && b.unit === null) || sameLoad(a, b));
  }

  function decideLoadStep(anchor, role, direction) {
    const blocked = (reason) => ({ target: null, reason });
    if (!role.increment || anchor.load === null) {
      return blocked("no available load is defined within one increment");
    }
    const base = physicalLoad(anchor.load, anchor.unit);
    const delta = physicalLoad(role.increment.value, role.increment.unit);
    const cap = direction > 0 ? P.increaseFraction : P.reductionFraction;
    const capName = direction > 0 ? "10% increase" : "5% reduction";
    const capReason = "the " + role.increment.value + " " + role.increment.unit
      + " increment exceeds the " + capName + " cap";
    if (!(base > 0) || !(delta > 0)) {
      return blocked("no available load is defined within one increment");
    }
    // Caps use the unrounded physical load; a coarse configured step still holds.
    if (delta / base > cap + EPSILON) return blocked(capReason);
    const factor = role.increment.unit === "kg" ? LB_PER_KG : 1;
    const edge = base / factor + direction * role.increment.value;
    // Choose the farthest grid load inside the authorized one-increment interval.
    const gridIndex = direction > 0
      ? Math.floor(edge / role.increment.value + EPSILON)
      : Math.ceil(edge / role.increment.value - EPSILON);
    const candidate = Number((gridIndex * role.increment.value).toFixed(10));
    const change = physicalLoad(candidate, role.increment.unit) - base;
    if (!Number.isFinite(candidate) || candidate < 0 || change * direction <= EPSILON) {
      return blocked("no available load exists within one increment");
    }
    if (Math.abs(change) > delta * P.revisionIncrementBound + EPSILON) {
      return blocked("the available load exceeds the one-increment anchor bound");
    }
    if (Math.abs(change) / base > cap + EPSILON) return blocked(capReason);
    return { target: { load: candidate, unit: role.increment.unit }, reason: null };
  }

  function emptyEpisode() {
    return { active: false, reduced: false, badStreak: 0, stableExposures: 0,
      detectedExposureId: null, lastExposureId: null, holdIssuedAfterExposureId: null };
  }

  function comparison(previous, current, roles) {
    if (!previous || previous.injuryReentry || current.injuryReentry
      || current.layoffReentry) return null;
    const losses = [];
    const efforts = [];
    let matched = 0;
    roles.filter((role) => working(role.role)).forEach((role) => {
      for (let position = 0; position < role.S; position += 1) {
        const a = atPosition(previous, role.role, position);
        const b = atPosition(current, role.role, position);
        if (!a || !b || !sameLoad(a, b)) continue;
        matched += 1;
        if (a.reps - b.reps >= P.deteriorationRepLoss) losses.push(role.role + ":" + position);
        if (typed(a) && typed(b)) efforts.push(b.rpe - a.rpe);
      }
    });
    return matched ? { losses, effortRise: efforts.length > 0
      && efforts.reduce((sum, value) => sum + value, 0) / efforts.length >= P.deteriorationRpeRise } : null;
  }

  function repeatedDeterioration(comparisons, index) {
    const a = comparisons[index - 1];
    const b = comparisons[index];
    return Boolean(a && b && ((a.effortRise && b.effortRise)
      || b.losses.some((position) => a.losses.includes(position))));
  }

  function advanceEpisode(history, comparisons, prior) {
    let episode = prior ? { ...emptyEpisode(), ...clone(prior) } : emptyEpisode();
    let start = 0;
    if (episode.lastExposureId !== null) {
      start = history.findIndex((item) => item.exposureId === episode.lastExposureId) + 1;
      if (!start) throw new TypeError("Episode predecessor is missing.");
    }
    for (let index = start; index < history.length; index += 1) {
      episode.lastExposureId = history[index].exposureId;
      const entry = comparisons[index];
      if (!entry) {
        episode.badStreak = 0;
        continue;
      }
      const bad = entry.losses.length > 0 || entry.effortRise;
      episode.badStreak = bad ? episode.badStreak + 1 : 0;
      if (bad) episode.stableExposures = 0;
      if (!episode.active && repeatedDeterioration(comparisons, index)) {
        episode.active = true;
        episode.detectedExposureId = history[index].exposureId;
      } else if (episode.active && !bad) {
        episode.stableExposures += 1;
        if (episode.stableExposures >= P.stableResetExposures) {
          episode = { ...emptyEpisode(), lastExposureId: history[index].exposureId };
        }
      }
    }
    return episode;
  }

  function describeEffort(sets) {
    const values = sets.filter(typed).map((set) => set.rpe);
    return values.length ? "typed RPE was " + Math.max(...values) + " or lower"
      : "RPE was unrecorded";
  }

  function sessionReason(exercise, context) {
    const { history, rows, roles, action, gapDays, resistanceType } = context;
    const codes = exercise.codes;
    const changedRole = roles.find((item) => working(item.role)
      && rows.filter((set) => set.role === item.role).length !== item.S)
      || roles.find((item) => rows.some((set) => {
        const previous = atPosition(history.at(-1), item.role, set.position);
        return set.role === item.role && previous && set.target
          && (!sameLoad(previous, set.target) || previous.reps !== set.target.reps);
      }));
    const role = changedRole || roles.find((item) => working(item.role)) || roles[0];
    const last = history.at(-1);
    const previous = last ? last.sets.filter((set) => usable(set) && set.role === role.role
      && set.position < role.S) : [];
    const row = rows.find((set) => set.role === role.role);
    const load = row?.anchor.load === null ? "the load"
      : (row?.anchor.load + " " + row?.anchor.unit);
    const facts = previous.length ? previous.map((set) => set.reps).join(", ") + " reps; "
      + describeEffort(previous) : "no comparable result is recorded";
    if (codes.includes("exception_suppressed")) return "Targets hidden: exception "
      + action.code + " is unresolved.";
    if (codes.includes("readiness_hold")) return "Holding " + load
      + " and removing one working set where possible: readiness is Worse than usual.";
    if (codes.includes("injury_reentry")) return "Repeating " + load
      + ": this is the first session after an injury skip.";
    if (codes.includes("layoff_reentry")) return "Repeating " + load
      + ": the training gap was " + Math.floor(gapDays) + " days.";
    if (codes.includes("deload_marked")) return "Repeating " + load
      + ": this session is marked as a deload.";
    if (codes.includes("increment_too_coarse")) {
      const hold = context.loadHolds[0];
      return "Holding " + (hold.anchor.load === null ? "the load"
        : hold.anchor.load + " " + hold.anchor.unit) + ": " + hold.reason + ".";
    }
    if (codes.includes("reduce_load") || codes.includes("deteriorating_hold")) {
      const recent = context.comparisons.slice(-2);
      let evidence = recent.length === 2 && recent.every((item) => item?.effortRise)
        ? "typed RPE rose in each of the last 2 comparisons"
        : "the episode has " + exercise.deteriorationEpisode.stableExposures
          + " of the required 2 stable comparable exposures";
      const old = history.at(-3);
      for (const item of role ? previous : []) {
        const before = atPosition(old, item.role, item.position);
        const position = item.role + ":" + item.position;
        if (before && recent.length === 2
          && recent.every((entry) => entry?.losses.includes(position))) {
          evidence = "set " + (item.position + 1) + " fell from " + before.reps
            + " to " + item.reps + " reps over the last 2 comparisons";
          break;
        }
      }
      const target = rows.find((set) => set.role === role.role)?.target;
      const first = previous[0];
      const delta = target && first ? (physicalLoad(target.load, target.unit)
        - physicalLoad(first.load, first.unit)) / (target.unit === "kg" ? LB_PER_KG : 1) : 0;
      return (codes.includes("reduce_load")
        ? Number(delta.toFixed(4)) + " " + target?.unit : "Holding " + load)
        + ": " + evidence + ".";
    }
    if (action?.overridden) return "Holding " + load + ": exception " + action.code
      + " was overridden.";
    if (codes.includes("remove_set")) return "Last working set removed: deterioration is active.";
    if (codes.includes("add_set")) {
      const experiment = exercise.addedSetExperiment.find((item) => item.role === role.role);
      const ordinal = (role.S + 1) + ((role.S + 1) === 2 ? "nd" : (role.S + 1) === 3 ? "rd" : "th");
      return experiment.remainingExposures < P.experimentExposures
        ? ordinal + " set retained: " + experiment.remainingExposures
          + " exposures remain in the 3-exposure experiment."
        : ordinal + " set added: the best set has not improved in 4 sessions.";
    }
    if (codes.includes("add_load")) {
      const target = rows.find((set) => set.role === role.role)?.target;
      const before = previous[0];
      const delta = target && before ? physicalLoad(target.load, target.unit)
        - physicalLoad(before.load, before.unit) : 0;
      const factor = target?.unit === "kg" ? LB_PER_KG : 1;
      return "+" + Number((delta / factor).toFixed(4)) + " " + target?.unit
        + ": all " + role.S + " sets hit " + role.rMax
        + " reps in each of the last 2 sessions; "
        + describeEffort(history.slice(-2).flatMap((item) => item.sets.filter(usable))) + ".";
    }
    if (codes.includes("add_reps")) return "+1 rep: last time " + facts + ".";
    if (codes.includes("factual_only") && roles.some((item) => item.role === "unknown")) {
      return "Factual Previous values only: the set role is ambiguous.";
    }
    if (codes.includes("factual_only")) return "Factual targets only: "
      + (EXTERNAL.includes(resistanceType) ? "the load increment has no explicit unit"
        : resistanceType + " has no supported load prescription") + ".";
    if (codes.includes("seed")) return previous.length ? "Repeating " + load + ": last time "
      + facts + "." : "Routine seed: no comparable exposure is recorded.";
    return "Holding " + load + ": last time " + facts + ".";
  }

  function validateRole(role) {
    if (!ROLES.includes(role.role) || !Number.isInteger(role.S) || role.S < 1
      || !Number.isInteger(role.rMin) || role.rMin < 1
      || !Number.isInteger(role.rMax) || role.rMax < role.rMin
      || !Number.isFinite(role.eMin) || !Number.isFinite(role.eMax)
      || role.eMin < 0 || role.eMax > 10 || role.eMax < role.eMin
      || !Number.isFinite(role.restSeconds) || role.restSeconds < 0) {
      throw new TypeError("Invalid stable role.");
    }
    for (const key of ["increment", "defaultLoad"]) {
      const value = role[key];
      if (value !== null && (!value || !Number.isFinite(value.value)
        || value.value < 0 || (key === "increment" && value.value === 0)
        || !["lb", "kg"].includes(value.unit))) {
        throw new TypeError("Stable loads require explicit units.");
      }
    }
    if (role.defaultReps !== null && (!Number.isInteger(role.defaultReps)
      || role.defaultReps < 1)) throw new TypeError("Invalid default reps.");
  }

  function rounded(value, digits) {
    const number = Number(value.toFixed(digits));
    return Object.is(number, -0) ? 0 : number;
  }

  function median(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function equalPhysicalLoads(first, second, resistanceType) {
    return (REPS_ONLY.includes(resistanceType) && first.load === null && second.load === null) || sameLoad(first, second);
  }

  function expectedReps(earlier, later, resistanceType, tolerance) {
    if (REPS_ONLY.includes(resistanceType)) return equalPhysicalLoads(earlier, later, resistanceType) ? earlier.reps : null;
    const a = physicalLoad(earlier.load, earlier.unit);
    const b = physicalLoad(later.load, later.unit);
    if (!(a > 0) || !(b > 0) || (tolerance !== undefined && Math.abs(b - a) / a > tolerance + EPSILON)) return null;
    return sameLoad(earlier, later) ? earlier.reps : 30 * (a * (1 + earlier.reps / 30) / b - 1);
  }

  function buildBounds(history, roles, resistanceType, blocked) {
    const bounds = { status: "not_evaluated", baselines: [], reference: [], flags: [] };
    if (blocked) return bounds;
    const addBaseline = (role, metric, position, sample) => {
      const values = sample.slice(-P.boundsWindow);
      if (values.length < P.boundsMinimumSamples) return;
      const center = median(values);
      bounds.baselines.push({ role, metric, position, sampleSize: values.length,
        center: rounded(center, 4), spread: rounded(1.4826 * median(values.map((value) => Math.abs(value - center))), 4) });
    };
    roles.filter((role) => working(role.role)).forEach((role) => {
      const comparable = history.filter((exposure) => exposure.sets.some((set) =>
        usable(set) && set.role === role.role && set.position < role.S));
      const differences = [];
      comparable.forEach((later, index) => {
        if (!index || later.injuryReentry || later.layoffReentry) return;
        for (let position = 0; position < role.S; position += 1) {
          const a = atPosition(comparable[index - 1], role.role, position);
          const b = atPosition(later, role.role, position);
          if (!a || !b) continue;
          const expected = expectedReps(a, b, resistanceType, P.boundsLoadTolerance);
          if (expected !== null) differences.push(b.reps - expected);
        }
      });
      addBaseline(role.role, "vs_last", null, differences);
      for (let position = 1; position < role.S; position += 1) {
        const drops = [];
        comparable.forEach((exposure) => {
          const a = atPosition(exposure, role.role, position - 1);
          const b = atPosition(exposure, role.role, position);
          if (a && b && equalPhysicalLoads(a, b, resistanceType)) drops.push(b.reps - a.reps);
        });
        addBaseline(role.role, "set_drop", position, drops);
      }
      const last = comparable.at(-1);
      for (let position = 0; position < role.S; position += 1) {
        const set = atPosition(last, role.role, position);
        if (set) bounds.reference.push({ role: role.role, position, exposureId: last.exposureId,
          ...loadTarget(set), reps: set.reps });
      }
    });
    bounds.status = bounds.baselines.length ? "ready" : "insufficient_history";
    return bounds;
  }

  function integerRange(low, high) {
    const first = Math.ceil(low), last = Math.floor(high);
    return first <= last ? first + " to " + last : String(Math.round((low + high) / 2));
  }

  function evaluateFlags(exercise, stable, rows, facts) {
    if (exercise.bounds.status !== "ready") return [];
    const flags = [];
    const byId = new Map(facts.map((fact) => [fact.setId, fact]));
    rows.slice().sort((a, b) => a.sequenceIndex - b.sequenceIndex).forEach((row) => {
      const fact = byId.get(row.setId);
      if (!fact?.completed || fact.skipped || !working(row.role) || !Number.isInteger(fact.reps) || fact.reps <= 0) return;
      const role = stable.roles.find((item) => item.role === row.role);
      let baseline = exercise.bounds.baselines.find((item) => item.role === row.role && item.metric === "vs_last");
      const reference = exercise.bounds.reference.find((item) => item.role === row.role && item.position === row.position);
      let expected = baseline && reference ? expectedReps(reference, fact, stable.resistanceType, P.boundsLoadTolerance) : null;
      let comparedSetId = null, comparedExposureId = expected === null ? null : reference.exposureId;
      if (expected === null) {
        baseline = exercise.bounds.baselines.find((item) => item.role === row.role && item.metric === "set_drop" && item.position === row.position);
        const previous = rows.find((item) => item.role === row.role && item.position === row.position - 1);
        const before = previous && byId.get(previous.setId);
        if (!baseline || !before?.completed || before.skipped || !Number.isInteger(before.reps) || before.reps <= 0
          || !equalPhysicalLoads(before, fact, stable.resistanceType)) return;
        expected = before.reps;
        comparedSetId = before.setId;
        comparedExposureId = null;
      }
      const value = fact.reps - expected;
      const width = P.boundsWidth * Math.max(baseline.spread, P.boundsSpreadFloor, P.boundsRelativeFloor * expected);
      const low = baseline.center - width, high = baseline.center + width;
      const direction = value < low ? "below" : value > high ? "above" : null;
      if (!direction || (direction === "below" && typed(fact) && fact.rpe < role.eMin)) return;
      const range = baseline.metric === "vs_last"
        ? integerRange(Math.max(0, expected + low), Math.max(0, expected + high)) : integerRange(low, high);
      const text = baseline.metric === "vs_last"
        ? "Set " + (row.position + 1) + ": " + fact.reps + " reps is " + direction
          + " your usual range against last time (" + range + " expected)."
        : "Set " + (row.position + 1) + ": " + rounded(value, 2) + " reps from set " + row.position + " is " + direction
          + " your usual set-to-set change (" + range + ").";
      flags.push({ setId: row.setId, metric: baseline.metric, direction, value: rounded(value, 2), expected: rounded(expected, 2),
        center: baseline.center, low: rounded(low, 2), high: rounded(high, 2), comparedSetId, comparedExposureId, text });
    });
    return flags;
  }

  // Reconstruct replay order from captured source events, without audit-ID parsing.
  // Each completion issues at most one target change, followed by an optional mark.
  function visibleRevisions(rows, facts, locks, enabled) {
    if (!enabled) return [];
    const byId = new Map(facts.map((fact, index) => [fact.setId, { fact, index }]));
    const lockIds = new Set(locks.map((lock) => lock.setId));
    const visible = [];
    rows.forEach((row) => {
      const fact = byId.get(row.setId)?.fact;
      if (!row.target || fact?.completed || fact?.skipped || fact?.edited || lockIds.has(row.setId)) return;
      row.revisions.forEach((revision) => {
        const source = byId.get(revision.afterSetId);
        const sourceRow = rows.find((item) => item.setId === revision.afterSetId);
        if (activeRevision(revision) && source?.fact.completed && !source.fact.skipped
          && source.fact.reps !== null && sourceRow?.target && working(sourceRow.role)
          && ["add_reps", "add_load", "reduce_reps", "reduce_load", "increment_too_coarse", "optional_last_set"].includes(revision.code)
          && targetsEqual(row.target, revision.to)) visible.push({ row, revision, source });
      });
    });
    return visible.sort((a, b) => a.source.fact.completionOrder - b.source.fact.completionOrder
      || a.source.index - b.source.index
      || Number(a.revision.code === "optional_last_set") - Number(b.revision.code === "optional_last_set"));
  }

  function visibleRevisionReason(current, stable, rows) {
    const { row, revision } = current;
    const source = rows.find((item) => item.setId === revision.afterSetId);
    const fact = current.source.fact;
    if (revision.code === "optional_last_set") {
      return "Set " + (row.position + 1) + " is optional: set "
        + (source.position + 1) + " reached " + fact.reps + " reps at RPE " + fact.rpe + ".";
    } else if (revision.code === "increment_too_coarse") {
      const role = stable.roles.find((item) => item.role === source.role);
      const decrease = fact.reps <= source.target.reps - P.revisionRepDeficit
        || (typed(fact) && fact.rpe >= role.eMax + P.revisionHardMargin);
      const decision = decideLoadStep(row.anchor, role, decrease ? -1 : 1);
      return "Holding " + (row.target.load === null ? "the load"
        : row.target.load + " " + row.target.unit) + ": " + decision.reason + ".";
    } else {
      return "Set " + (row.position + 1) + ": "
        + displayedDelta(revision.from, revision.to) + " because set "
        + (source.position + 1) + " " + (typed(fact) ? "was RPE " + fact.rpe
          : "reached " + fact.reps + " reps") + ".";
    }
  }

  function sameJson(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) =>
      Object.prototype.hasOwnProperty.call(b, key) && sameJson(a[key], b[key]));
  }

  function sessionSuggestion(exercise, stable, rows, facts, locks) {
    const byId = new Map(facts.map((fact) => [fact.setId, fact]));
    const lockIds = new Set(locks.map((lock) => lock.setId));
    const untouched = rows.filter((row) => {
      const fact = byId.get(row.setId);
      return working(row.role) && row.target !== null && !fact?.completed && !fact?.skipped && !fact?.edited && !lockIds.has(row.setId);
    });
    const result = { code: "continue_as_planned", flagSetId: null, setIds: [], proposal: null, text: null };
    const eligible = facts.filter((fact) => fact.completed && !fact.skipped
      && rows.some((row) => row.setId === fact.setId && working(row.role)))
      .sort((a, b) => b.completionOrder - a.completionOrder);
    const latest = eligible[0];
    const latestRow = latest && rows.find((row) => row.setId === latest.setId);
    const flag = latest && exercise.bounds.flags.find((item) => item.setId === latest.setId);
    result.flagSetId = flag?.setId || null;
    if (!untouched.length || rows.every((row) => row.target === null) || exercise.codes.includes("factual_only")) {
      return { ...result, code: "none" };
    }
    const later = latest ? untouched.filter((row) => row.role === latestRow.role && row.sequenceIndex > latestRow.sequenceIndex)
      .sort((a, b) => a.sequenceIndex - b.sequenceIndex) : [];
    const next = later[0];
    if (flag?.direction === "below" && next) {
      let predicted;
      if (REPS_ONLY.includes(stable.resistanceType) || sameLoad(latest, next.target)) predicted = latest.reps;
      else predicted = expectedReps(latest, next.target, stable.resistanceType);
      // Missing load evidence cannot justify a concrete reduction or optional recommendation.
      const attained = predicted === null || predicted >= next.target.reps;
      if (!attained) {
        const role = stable.roles.find((item) => item.role === latestRow.role);
        const a = physicalLoad(latest.load, latest.unit), b = physicalLoad(next.target.load, next.target.unit);
        if (EXTERNAL.includes(stable.resistanceType) && role.increment && a > 0 && b > 0) {
          const factor = role.increment.unit === "kg" ? LB_PER_KG : 1;
          const step = role.increment.value;
          const limit = a * (1 + latest.reps / 30) / (1 + next.target.reps / 30);
          let index = Math.floor(limit / factor / step + EPSILON);
          if (index * step * factor >= b - EPSILON) index = Math.ceil(b / factor / step - EPSILON) - 1;
          const load = rounded(index * step, 10), physical = load * factor;
          if (load > 0 && physical <= limit + EPSILON && physical < b - EPSILON
            && (b - physical) / b <= P.backoffFraction + EPSILON) {
            result.code = "back_off_load";
            result.setIds = [next.setId];
            result.proposal = { load, unit: role.increment.unit, reps: next.target.reps };
            result.text = "Suggest " + load + " " + role.increment.unit + " for set " + (next.position + 1)
              + " (-" + rounded((b - physical) / factor, 4) + " " + role.increment.unit + ") to keep " + next.target.reps + " reps.";
            return result;
          }
        }
        result.code = "remaining_optional";
        result.setIds = later.map((row) => row.setId);
        const positions = later.map((row) => row.position + 1);
        const contiguous = positions.every((position, index) => !index || position === positions[index - 1] + 1);
        result.text = "Suggest treating " + (later.length === 1 ? "set " + positions[0]
          : "sets " + (contiguous ? positions[0] + "-" + positions.at(-1) : positions.join(", "))) + " as optional today.";
        if (result.text.length > 300) result.text = "Suggest treating the " + later.length + " listed remaining sets as optional today.";
        return result;
      }
    }
    if (flag?.direction === "above") {
      return { ...result, code: "confirm_or_continue", setIds: later.map((row) => row.setId),
        text: "Keep today's plan; the next session will reflect this. If the entry was mistyped, correct it." };
    }
    const current = visibleRevisions(rows, facts, locks, exercise.revisionReplay.enabled).at(-1);
    if (current) return { ...result, code: "follow_revision", setIds: [current.row.setId], text: visibleRevisionReason(current, stable, rows) };
    return result;
  }

  function localDate(value) {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && Number.isFinite(Date.parse(value + "T00:00:00Z"))
      && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
  }

  function recoveryShadow(context) {
    try {
      const exact = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
        && Object.keys(value).length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
      if (!exact(context, ["measurementDate", "observations"]) || !localDate(context.measurementDate)
        || !Array.isArray(context.observations) || context.observations.length > 1000) return null;
      const seen = new Set();
      const retained = [];
      const now = time(context.measurementDate);
      for (const observation of context.observations) {
        if (!exact(observation, ["date", "sleepMinutes", "hrvRmssd", "restingHeartRate"]) || !localDate(observation.date)
          || [observation.sleepMinutes, observation.hrvRmssd, observation.restingHeartRate]
            .some((value) => value !== null && (!Number.isFinite(value) || value < 0))) return null;
        const age = (now - time(observation.date)) / DAY_MS;
        if (age < 0 || age > P.recoveryBaselineDays) continue;
        if (seen.has(observation.date)) return null;
        seen.add(observation.date);
        retained.push(observation);
      }
      const current = retained.find((item) => item.date === context.measurementDate);
      const prior = retained.filter((item) => {
        const age = (now - time(item.date)) / DAY_MS;
        return age >= 1 && age <= P.recoveryBaselineDays;
      });
      const percentile = (sorted, fraction) => {
        const index = (sorted.length - 1) * fraction, lower = Math.floor(index);
        return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
      };
      const markers = [["sleep", "sleepMinutes"], ["hrv", "hrvRmssd"], ["resting_heart_rate", "restingHeartRate"]]
        .map(([metric, key]) => {
          const values = prior.map((item) => item[key]).filter((value) => value !== null).sort((a, b) => a - b);
          const value = current?.[key];
          const status = value === null || value === undefined ? "no_observation" : values.length < P.recoveryMinimumDays ? "no_baseline"
            : value < percentile(values, P.recoveryLowPercentile / 100) ? "below"
              : value > percentile(values, P.recoveryHighPercentile / 100) ? "above" : "usual";
          return { metric, status, baselineDays: values.length };
        });
      const adverseCount = markers.filter((marker) => marker.status === (marker.metric === "resting_heart_rate" ? "above" : "below")).length;
      return { measurementDate: context.measurementDate, markers, adverseCount,
        candidateHold: adverseCount >= P.recoveryMarkerCount, applied: false };
    } catch (_error) { return null; }
  }

  function prescribeSession(rawInput) {
    if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(rawInput))) throw new TypeError("A finite JSON coach input is required.");
    const { recoveryContext, ...source } = rawInput;
    const input = clone(source);
    time(input.createdAt);
    const now = time(input.date);
    if (!input.sessionId || !input.evaluationId || !Array.isArray(input.exercises)) {
      throw new TypeError("Session identity and exercises are required.");
    }
    const injuryDates = input.injurySkippedDates || [];
    injuryDates.forEach(time);
    const output = {
      contractVersion: COACH_CONTRACT_VERSION,
      engineVersion: ENGINE_VERSION,
      parameterVersion: PARAMETER_VERSION,
      evaluationId: input.evaluationId,
      createdAt: input.createdAt,
      inputDigest: stableDigest(input),
      recoveryShadow: recoveryShadow(recoveryContext),
      stableTargets: [],
      exercises: [],
      sets: []
    };
    const seenExerciseIds = new Set();
    input.exercises.forEach((exercise) => {
      if (!exercise.exerciseId || !exercise.variantIdentity || !exercise.targetVersion
        || seenExerciseIds.has(exercise.exerciseId) || !exercise.roles.length) {
        throw new TypeError("Unique exercise identities and stable targets are required.");
      }
      seenExerciseIds.add(exercise.exerciseId);
      const roles = exercise.roles.map((role) => ({
        role: role.role, S: role.S, rMin: role.rMin, rMax: role.rMax,
        eMin: role.eMin, eMax: role.eMax, restSeconds: role.restSeconds,
        increment: role.increment || null, defaultLoad: role.defaultLoad || null,
        defaultReps: role.defaultReps === undefined ? null : role.defaultReps
      }));
      roles.forEach(validateRole);
      if (new Set(roles.map((role) => role.role)).size !== roles.length) {
        throw new TypeError("Stable roles must be unique.");
      }
      const arithmetic = EXTERNAL.includes(exercise.resistanceType);
      const supported = arithmetic || REPS_ONLY.includes(exercise.resistanceType);
      const all = [];
      for (const exposure of exercise.history || []) {
        if (exposure.completed !== true || exposure.variantIdentity !== exercise.variantIdentity
          || exposure.targetVersion !== exercise.targetVersion
          || !exposure.sets.every((set) => !set.resistanceType
            || set.resistanceType === exercise.resistanceType)) continue;
        exposure._time = time(exposure.date);
        if (exposure.completedAt !== undefined) time(exposure.completedAt);
        if (occursBefore(exposure, input)) all.push(exposure);
      }
      const keys = new Map(all.map((item) => [item, chronologyKey({ date: item.date, completedAt: item.completedAt, id: item.exposureId })]));
      const ordered = all.every((item, index) => !index || compareChronologyKeys(keys.get(all[index - 1]), keys.get(item)) <= 0);
      if (!ordered) all.sort((a, b) => compareChronologyKeys(keys.get(a), keys.get(b)));
      const history = [];
      const skipped = injuryDates.slice().sort();
      let injuryCursor = 0;
      let latestSkip = null;
      let previousNormal = null;
      let previousActivity = null;
      for (const exposure of all) {
        const day = exposure.date.slice(0, 10);
        while (injuryCursor < skipped.length && skipped[injuryCursor].slice(0, 10) <= day) {
          latestSkip = skipped[injuryCursor++].slice(0, 10);
        }
        if (!isDeload(exposure) && exposure.sets.some(usable)) {
          exposure.injuryReentry = Boolean(previousNormal && latestSkip
            && latestSkip > previousNormal.date.slice(0, 10));
          exposure.layoffReentry = Boolean(previousActivity
            && (exposure._time - previousActivity._time) / DAY_MS > P.layoffDays);
          history.push(exposure);
          previousNormal = exposure;
        }
        previousActivity = exposure;
      }
      const last = history.at(-1);
      const latestActivity = all.at(-1);
      const injury = Boolean(last && injuryDates.some((date) =>
        date.slice(0, 10) > last.date.slice(0, 10)
        && date.slice(0, 10) <= input.date.slice(0, 10)));
      const layoff = Boolean(latestActivity
        && ((now - time(latestActivity.date)) / DAY_MS > P.layoffDays
          || (injury && (now - time(last.date)) / DAY_MS > P.layoffDays)));
      const deload = Boolean(input.isDeload || exercise.isDeload
        || roles.some((role) => role.role === "deload"));
      const worse = input.readiness === "meaningfully_poor";
      const action = input.resolverAction;
      const hasAction = Boolean(action && action.code && action.code !== "no_action");
      const suppressed = hasAction && !action.overridden;
      const noIncreases = worse || hasAction || injury || layoff || deload;
      const prior = exercise.state || {};
      const comparisons = history.map((exposure, index) =>
        comparison(history[index - 1], exposure, roles));
      const episode = advanceEpisode(history, comparisons, prior.deteriorationEpisode);
      const heldAt = prior.deteriorationEpisode?.holdIssuedAfterExposureId;
      const heldIndex = heldAt ? history.findIndex((item) => item.exposureId === heldAt) : -1;
      const reduce = episode.active && !episode.reduced && heldIndex >= 0
        && heldIndex < history.length - 1 && repeatedDeterioration(comparisons, history.length - 1)
        && !injury && !layoff && !deload && !suppressed;
      if (episode.active && !episode.holdIssuedAfterExposureId && !deload && !suppressed) {
        episode.holdIssuedAfterExposureId = last?.exposureId || null;
      }
      const result = {
        exerciseId: exercise.exerciseId,
        variantIdentity: exercise.variantIdentity,
        plannedSetCount: 0,
        increaseBlockedReasons: [],
        optionalSetIds: [],
        codes: [],
        reasonText: "",
        comparisonExposureIds: history.map((item) => item.exposureId),
        deteriorationEpisode: episode,
        addedSetExperiment: []
      };
      const code = (value) => {
        if (!result.codes.includes(value)) result.codes.push(value);
      };
      if (history.length < P.minimumExposures) code("seed");
      if (!supported || roles.some((role) => role.role === "unknown")) code("factual_only");
      if (episode.active && !deload && !injury && !layoff) code("deteriorating_hold");
      if (worse) code("readiness_hold");
      if (injury) code("injury_reentry");
      if (layoff) code("layoff_reentry");
      if (deload) code("deload_marked");
      if (suppressed) code("exception_suppressed");
      if (episode.active) result.increaseBlockedReasons.push("deterioration");
      if (worse) result.increaseBlockedReasons.push("readiness");
      if (hasAction) result.increaseBlockedReasons.push(action.overridden
        ? "exception_overridden" : "exception_pending");
      if (injury) result.increaseBlockedReasons.push("injury_reentry");
      if (layoff) result.increaseBlockedReasons.push("layoff_reentry");
      if (deload) result.increaseBlockedReasons.push("deload_marked");
      if (!supported) result.increaseBlockedReasons.push("unsupported_resistance");
      const rowStart = output.sets.length;
      const loadHolds = [];
      let sequence = 0;
      roles.forEach((role) => {
        const roleHistory = history.filter((exposure) =>
          exposure.sets.some((set) => usable(set) && set.role === role.role));
        const roleLast = roleHistory.at(-1);
        const pair = roleHistory.slice(-P.progressionExposures);
        const completePositions = (exposure) => Array.from({ length: role.S },
          (_, position) => atPosition(exposure, role.role, position));
        const latestSets = roleLast ? completePositions(roleLast) : [];
        const previousSets = pair.length === P.progressionExposures
          ? completePositions(pair[0]) : [];
        const allCeiling = pair.length === P.progressionExposures
          && latestSets.length === role.S && latestSets.every(Boolean)
          && previousSets.every(Boolean)
          && [...latestSets, ...previousSets].every((set) =>
            set.reps >= role.rMax && (!typed(set) || set.rpe <= role.eMax)
            && sameLoad(set, latestSets[0]));
        const targets = [];
        for (let position = 0; position < role.S; position += 1) {
          const previous = atPosition(roleLast, role.role, position);
          const defaultSet = role.defaultLoad
            ? { load: role.defaultLoad.value, unit: role.defaultLoad.unit } : null;
          const seed = {
            ...loadTarget(previous || defaultSet),
            reps: clamp(previous ? previous.reps : role.defaultReps || role.rMin, role)
          };
          let target = { ...seed };
          if (working(role.role) && supported) {
            if (arithmetic && !role.increment) code("factual_only");
            if (reduce && arithmetic && role.increment) {
              const decision = decideLoadStep(seed, role, -1);
              if (decision.target) {
                target = { ...target, ...decision.target };
                episode.reduced = true;
                code("reduce_load");
              } else {
                code("increment_too_coarse");
                loadHolds.push({ anchor: seed, reason: decision.reason });
              }
            } else if (!noIncreases && !episode.active
              && roleHistory.length >= P.minimumExposures && previous) {
              if (allCeiling && arithmetic && role.increment) {
                const decision = decideLoadStep(seed, role, 1);
                const next = decision.target;
                if (next) {
                  const oldPhysical = physicalLoad(previous.load, previous.unit);
                  const newPhysical = physicalLoad(next.load, next.unit);
                  target = { ...next, reps: clamp(
                    30 * (oldPhysical * (1 + previous.reps / 30) / newPhysical - 1),
                    role
                  ) };
                  code("add_load");
                } else {
                  code("increment_too_coarse");
                  loadHolds.push({ anchor: seed, reason: decision.reason });
                }
              } else if (previous.reps < role.rMax
                && ((typed(previous) && previous.rpe <= (role.eMin + role.eMax) / P.midpointDivisor)
                  || (!typed(previous) && Number.isFinite(previous.targetReps)
                    && previous.reps >= previous.targetReps))) {
                target.reps = clamp(previous.reps + P.repStep, role);
                if (target.reps > seed.reps) code("add_reps");
              }
            }
          }
          targets.push(target);
        }
        const savedExperiment = (prior.addedSetExperiment || []).find((item) =>
          item.role === role.role);
        const experiment = {
          role: role.role, active: false, remainingExposures: 0,
          startedAfterExposureId: null, lastExposureId: null,
          endedReason: null, excludedThroughExposureId: null,
          ...(savedExperiment ? clone(savedExperiment) : {})
        };
        if (experiment.active && !deload && experiment.lastExposureId !== null) {
          const marker = roleHistory.findIndex((item) => item.exposureId === experiment.lastExposureId);
          if (marker < 0) throw new TypeError("Experiment predecessor is missing.");
          experiment.remainingExposures = Math.max(0,
            experiment.remainingExposures - (roleHistory.length - marker - 1));
          if (!experiment.remainingExposures) {
            experiment.active = false;
            experiment.endedReason = "completed";
            experiment.excludedThroughExposureId = roleLast?.exposureId || null;
          }
        }
        if (!deload) experiment.lastExposureId = roleLast?.exposureId || null;
        let count = role.S;
        if (working(role.role) && supported && (worse
          || (episode.active && !deload && !injury && !layoff))) {
          count = Math.max(P.minimumSets, role.S - P.setAdjustment);
          if (count < role.S) code("remove_set");
          if (experiment.active) {
            experiment.active = false;
            experiment.remainingExposures = 0;
            experiment.endedReason = worse ? "readiness" : "deterioration";
            experiment.excludedThroughExposureId = roleLast?.exposureId || null;
          }
        } else if (["straight", "backoff"].includes(role.role) && supported
          && !episode.active && !noIncreases) {
          let fresh = roleHistory;
          if (experiment.excludedThroughExposureId) {
            const cutoff = roleHistory.findIndex((item) =>
              item.exposureId === experiment.excludedThroughExposureId);
            if (cutoff < 0) throw new TypeError("Experiment cutoff is missing.");
            fresh = roleHistory.slice(cutoff + 1);
          }
          const window = fresh.slice(-P.plateauExposures);
          const metrics = window.map((exposure) => {
            const sets = completePositions(exposure);
            if (sets.some((set) => !set)) return null;
            const values = sets.map((set) => arithmetic
              ? physicalLoad(set.load, set.unit) * (1 + set.reps / 30) : set.reps);
            return values.every(Number.isFinite) ? Math.max(...values) : null;
          });
          const plateau = window.length === P.plateauExposures
            && metrics.every((value) => value !== null)
            && metrics.slice(1).every((value) => value <= metrics[0] + EPSILON);
          const effortOkay = latestSets.length === role.S
            && latestSets.every((set) => typed(set) && set.rpe <= role.eMax);
          if (!experiment.active && plateau && effortOkay) {
            experiment.active = true;
            experiment.remainingExposures = P.experimentExposures;
            experiment.startedAfterExposureId = roleLast.exposureId;
            experiment.endedReason = null;
          }
          if (experiment.active) {
            count = role.S + P.setAdjustment;
            code("add_set");
          }
        }
        result.addedSetExperiment.push(experiment);
        if (working(role.role)) result.plannedSetCount += count;
        for (let position = 0; position < count; position += 1) {
          const supplied = (exercise.sets || []).find((set) =>
            set.role === role.role && set.position === position);
          const anchor = clone(targets[Math.min(position, targets.length - 1)]);
          output.sets.push({
            setId: supplied?.setId
              || [input.sessionId, exercise.exerciseId, role.role, position].join(":"),
            exerciseId: exercise.exerciseId,
            role: role.role,
            position,
            sequenceIndex: supplied?.sequenceIndex === undefined ? sequence : supplied.sequenceIndex,
            anchor,
            targetRpe: [role.eMin, role.eMax],
            target: suppressed || !supported || ["unknown", "deload"].includes(role.role)
              ? null : clone(anchor),
            revisions: []
          });
          sequence += 1;
        }
      });
      if (!result.codes.length) code("hold");
      result.reasonText = sessionReason(result, {
        history, comparisons, roles, rows: output.sets.slice(rowStart), action,
        gapDays: latestActivity ? (now - latestActivity._time) / DAY_MS : 0,
        resistanceType: exercise.resistanceType, loadHolds
      });
      result.sessionStart = { codes: clone(result.codes), reasonText: result.reasonText };
      result.revisionReplay = {
        generation: 0, factsDigest: null, facts: [], undoLocks: [], enabled: true, at: input.createdAt
      };
      result.bounds = buildBounds(history, roles, exercise.resistanceType,
        deload || injury || layoff || suppressed || !supported || result.codes.includes("factual_only"));
      result.nextAction = { thisSession: sessionSuggestion(result, { roles, resistanceType: exercise.resistanceType },
        output.sets.slice(rowStart), [], []), nextSession: null };
      output.exercises.push(result);
      output.stableTargets.push({
        exerciseId: exercise.exerciseId,
        variantIdentity: exercise.variantIdentity,
        resistanceType: exercise.resistanceType,
        targetVersion: exercise.targetVersion,
        roles
      });
    });
    const validation = validatePrescription(output);
    if (!validation.ok) throw new TypeError("Generated coach prescription is invalid: "
      + validation.errors.join("; "));
    return canonicalPrescription(output);
  }

  function activeRevision(revision) {
    return !revision.undone && !revision.superseded;
  }

  function displayedDelta(from, to) {
    if (from.reps !== to.reps) {
      const delta = to.reps - from.reps;
      return (delta > 0 ? "+" : "") + delta + (Math.abs(delta) === 1 ? " rep" : " reps");
    }
    const delta = (physicalLoad(to.load, to.unit) - physicalLoad(from.load, from.unit))
      / (to.unit === "kg" ? LB_PER_KG : 1);
    const value = Number(delta.toFixed(8));
    return (value > 0 ? "+" : "") + value + " " + to.unit;
  }

  function isCurrentPrescription(value) {
    return value?.contractVersion === COACH_CONTRACT_VERSION && value?.engineVersion === ENGINE_VERSION
      && value?.parameterVersion === PARAMETER_VERSION;
  }

  function downwardTarget(target, anchor) {
    return Boolean(target && (target.reps < anchor.reps
      || (physicalLoad(target.load, target.unit) !== null && physicalLoad(anchor.load, anchor.unit) !== null
        && physicalLoad(target.load, target.unit) < physicalLoad(anchor.load, anchor.unit) - EPSILON)));
  }

  function revisionIssueOrder(row, target, facts) {
    const saved = facts.find((fact) => fact.setId === row.setId);
    if (saved?.downwardIssueOrder !== null && saved?.downwardIssueOrder !== undefined) return saved.downwardIssueOrder;
    const revision = row.revisions.find((item) => activeRevision(item)
      && ["reduce_reps", "reduce_load"].includes(item.code)
      && !targetsEqual(item.from, item.to) && targetsEqual(item.to, target));
    const source = revision && facts.find((fact) => fact.setId === revision.afterSetId);
    return source?.completionOrder ?? null;
  }

  function captureFacts(rows, supplied, previous, locks, previousLocks) {
    const byId = new Map(supplied.map((fact, index) => [fact.setId, { fact, index }]));
    const oldById = new Map(previous.map((fact) => [fact.setId, fact]));
    const ordinal = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
    const previousMaximum = previous.reduce((maximum, fact) =>
      Math.max(maximum, fact.freezeOrder ?? -1, fact.completionOrder ?? -1, fact.downwardIssueOrder ?? -1),
      previousLocks.reduce((maximum, lock) => Math.max(maximum, lock.downwardIssueOrder ?? -1), -1));
    const events = [];
    const facts = rows.map((row, index) => {
      const entry = byId.get(row.setId);
      const fact = entry?.fact || {};
      const old = oldById.get(row.setId);
      const completed = fact.completed === true;
      const edited = fact.edited === true;
      const skipped = fact.skipped === true;
      const isFrozen = completed || skipped || edited;
      const wasFrozen = Boolean(old && (old.completed || old.skipped || old.edited));
      const oldFrozenTarget = old?.completed || old?.skipped ? old.prescribedTarget
        : old?.edited ? old.editedTarget : null;
      const finite = (value) => Number.isFinite(value) ? value : null;
      const result = {
        setId: row.setId, completed, skipped, edited,
        load: finite(fact.load), unit: ["lb", "kg"].includes(fact.unit) ? fact.unit : null,
        reps: finite(fact.reps), rpe: finite(fact.rpe),
        rpeSource: fact.rpeSource === "typed" ? "typed" : "unknown",
        completionOrder: completed && old?.completed ? old.completionOrder : null,
        freezeOrder: isFrozen && wasFrozen ? old.freezeOrder : null,
        prescribedTarget: completed || skipped ? clone(oldFrozenTarget
          ?? fact.prescribedTarget ?? row.target) : null,
        editedTarget: edited ? clone(oldFrozenTarget
          ?? fact.editedTarget ?? row.target) : null,
        downwardIssueOrder: null
      };
      const needsFreeze = isFrozen && result.freezeOrder === null;
      const needsCompletion = completed && result.completionOrder === null;
      const requestedFreeze = ordinal(fact.freezeOrder);
      const requestedCompletion = ordinal(fact.completionOrder);
      const add = (fields, requested, priority) => {
        events.push({ result, fields, requested, priority, index: entry?.index ?? index });
      };
      if (needsFreeze && needsCompletion && requestedFreeze === null && requestedCompletion === null) {
        add(["freezeOrder", "completionOrder"], null, 1);
      } else {
        if (needsFreeze) add(["freezeOrder"], requestedFreeze ?? (needsCompletion ? requestedCompletion : null), 0);
        if (needsCompletion) add(["completionOrder"], requestedCompletion, 1);
      }
      const target = completed || skipped ? result.prescribedTarget : result.editedTarget;
      if (isFrozen && downwardTarget(target, row.anchor)) {
        const captured = (wasFrozen ? old.downwardIssueOrder : revisionIssueOrder(row, target, previous))
          ?? previousLocks.find((lock) => lock.setId === row.setId)?.downwardIssueOrder;
        const hint = ordinal(fact.downwardIssueOrder);
        if (captured !== null && captured !== undefined) result.downwardIssueOrder = captured;
        else if (hint !== null) {
          events.push({ result, fields: ["downwardIssueOrder"], requested: hint, priority: -1, index: entry?.index ?? index });
        } else result.downwardIssueOrder = -1; // Resolve an owner-supplied downward snapshot at its freeze event.
      }
      return result;
    });
    locks.forEach((lock, index) => {
      const row = rows.find((item) => item.setId === lock.setId);
      const old = previousLocks.find((item) => item.setId === lock.setId);
      const hint = ordinal(lock.downwardIssueOrder);
      lock.downwardIssueOrder = null;
      if (!row || !downwardTarget(lock.target, row.anchor)) return;
      const captured = old?.downwardIssueOrder ?? revisionIssueOrder(row, lock.target, previous);
      if (captured !== null && captured !== undefined) lock.downwardIssueOrder = captured;
      else events.push({ result: lock, fields: ["downwardIssueOrder"], requested: hint, priority: -1, index });
    });
    events.sort((a, b) => {
      const category = (event) => event.requested !== null ? 1 : event.priority <= 0 ? 0 : 2;
      return category(a) - category(b) || (a.requested ?? 0) - (b.requested ?? 0)
        || a.priority - b.priority || a.index - b.index;
    });
    let next = previousMaximum + 1;
    events.forEach((event) => {
      const order = next;
      event.fields.forEach((field) => { event.result[field] = order; });
      next = order + 1;
    });
    facts.forEach((fact) => {
      if (fact.downwardIssueOrder === -1) fact.downwardIssueOrder = fact.freezeOrder;
    });
    return facts;
  }

  function replayPrescription(prescription, sessionState) {
    const validation = validatePrescription(prescription);
    if (!validation.ok || !isCurrentPrescription(prescription)) throw new TypeError("Only a valid current prescription can be replayed.");
    const output = clone(prescription);
    const enabled = sessionState.revisionEnabled !== false;
    time(sessionState.at);
    const supplied = sessionState.sets || [];
    const undoLocks = sessionState.undoLocks === undefined
      ? clone(output.exercises.flatMap((exercise) => exercise.revisionReplay.undoLocks))
      : clone(sessionState.undoLocks);
    output.exercises.forEach((exercise, exerciseIndex) => {
      const rows = output.sets.filter((row) => row.exerciseId === exercise.exerciseId);
      const rowIds = new Set(rows.map((row) => row.setId));
      const locks = undoLocks.filter((lock) => rowIds.has(lock.setId))
        .sort((a, b) => a.setId < b.setId ? -1 : a.setId > b.setId ? 1 : 0);
      const facts = captureFacts(rows, supplied, exercise.revisionReplay.facts, locks, exercise.revisionReplay.undoLocks);
      const digest = stableDigest({ facts, undoLocks: locks, enabled });
      if (exercise.revisionReplay.factsDigest === digest) return;
      const generation = exercise.revisionReplay.generation + 1;
      exercise.revisionReplay = {
        generation, factsDigest: digest, facts, undoLocks: locks, enabled, at: sessionState.at
      };
      exercise.optionalSetIds = [];
      const stable = output.stableTargets.find((item) => item.exerciseId === exercise.exerciseId);
      const supported = EXTERNAL.includes(stable.resistanceType)
        || REPS_ONLY.includes(stable.resistanceType);
      const suppressed = exercise.sessionStart.codes.includes("exception_suppressed");
      rows.forEach((row) => {
        row.revisions.forEach((revision) => { revision.superseded = true; });
        row.target = suppressed || !supported || ["unknown", "deload"].includes(row.role)
          ? null : clone(row.anchor);
      });
      let serial = 0;
      const record = (row, target, code, afterSetId, locked = false) => {
        const revision = {
          revisionId: "revision-" + exerciseIndex + "-" + generation + "-" + serial++
            + "-" + stableDigest({ evaluationId: output.evaluationId, exerciseId: exercise.exerciseId }),
          at: sessionState.at, afterSetId,
          from: clone(row.target), to: clone(target), code,
          undone: false, locked, superseded: false
        };
        row.revisions.push(revision);
        row.target = clone(target);
        return revision;
      };
      const frozen = new Set();
      const lockById = new Map(locks.map((lock) => [lock.setId, lock]));
      const factsById = new Map(facts.map((fact) => [fact.setId, fact]));
      const frozenTarget = (fact) => fact.completed || fact.skipped
        ? fact.prescribedTarget : fact.editedTarget;
      const isDownward = (target, anchor) => target && (target.reps < anchor.reps
        || (physicalLoad(target.load, target.unit) !== null
          && physicalLoad(anchor.load, anchor.unit) !== null
          && physicalLoad(target.load, target.unit) < physicalLoad(anchor.load, anchor.unit) - EPSILON));
      let wentDown = false;
      rows.forEach((row) => {
        const lock = lockById.get(row.setId);
        if (lock && row.target) {
          record(row, lock.target, "undo_lock", row.setId, true);
          frozen.add(row.setId);
          // The lock freezes immediately; its no-reversal restriction starts at its captured issue event.
        }
      });
      const events = facts.flatMap((fact, index) => {
        const result = [];
        if (fact.freezeOrder !== null) {
          result.push({ fact, index, order: fact.freezeOrder, freeze: true });
        }
        if (fact.completed && !fact.skipped) {
          result.push({ fact, index, order: fact.completionOrder, freeze: false });
        }
        return result;
      }).concat([...facts, ...locks].filter((item) => item.downwardIssueOrder !== null)
        .map((item, index) => ({ order: item.downwardIssueOrder, restriction: true, freeze: true, index })))
        .sort((a, b) => a.order - b.order || Number(Boolean(b.restriction)) - Number(Boolean(a.restriction))
        || Number(b.freeze) - Number(a.freeze)
        || a.index - b.index);
      events.forEach((event) => {
        if (event.restriction) { wentDown = true; return; }
        const fact = event.fact;
        const source = rows.find((row) => row.setId === fact.setId);
        if (event.freeze) {
          if (!lockById.has(source.setId) && source.target) {
            const target = frozenTarget(fact);
            const code = fact.skipped ? "skipped_target"
              : fact.edited ? "edit_lock" : "completed_target";
            if (!targetsEqual(source.target, target)) {
              record(source, target, code, source.setId, fact.skipped || fact.edited);
            }
            // A downward target that remains frozen is still a standing reduction.
            if (isDownward(target, source.anchor)) wentDown = true;
          }
          source.revisions.forEach((revision) => {
            if (activeRevision(revision) && revision.code === "optional_last_set") {
              revision.superseded = true;
            }
          });
          frozen.add(source.setId);
          return;
        }
        // Legacy completion stubs freeze their row but supply no evidence.
        if (!enabled || fact.reps === null || !source.target || !working(source.role)) return;
        const role = stable.roles.find((item) => item.role === source.role);
        const later = rows.filter((row) => row.role === source.role
          && row.sequenceIndex > source.sequenceIndex && row.target
          && !frozen.has(row.setId))
          .sort((a, b) => a.sequenceIndex - b.sequenceIndex);
        const decrease = (Number.isFinite(fact.reps)
          && fact.reps <= source.target.reps - P.revisionRepDeficit)
          || (typed(fact) && fact.rpe >= role.eMax + P.revisionHardMargin);
        const matches = sameLoad(fact, source.target)
          || (REPS_ONLY.includes(stable.resistanceType)
            && fact.load === null && source.target.load === null);
        const increase = !wentDown && !exercise.increaseBlockedReasons.length
          && !exercise.deteriorationEpisode.active && typed(fact) && matches
          && fact.reps >= source.target.reps + P.revisionRepSurplus
          && fact.rpe <= role.eMax - P.revisionEasyMargin;
        const next = later[0];
        if (next && (decrease || increase)) {
          const target = clone(next.anchor);
          let code = null;
          if (decrease && target.reps > role.rMin) {
            target.reps = Math.max(role.rMin, target.reps - P.repStep);
            code = "reduce_reps";
          } else if (increase && target.reps < role.rMax) {
            target.reps = Math.min(role.rMax, target.reps + P.repStep);
            code = "add_reps";
          } else if (EXTERNAL.includes(stable.resistanceType) && role.increment) {
            const decision = decideLoadStep(next.anchor, role, decrease ? -1 : 1);
            if (decision.target) {
              Object.assign(target, decision.target);
              code = decrease ? "reduce_load" : "add_load";
            } else {
              record(next, next.target, "increment_too_coarse", source.setId);
            }
          }
          const destination = factsById.get(next.setId);
          // Corrections cannot issue a hypothetical change to a later-frozen row
          // whose captured target differs; that decision is not redirected either.
          const stands = destination.freezeOrder === null
            || targetsEqual(target, frozenTarget(destination));
          if (code && stands && !targetsEqual(next.target, target)) {
            record(next, target, code, source.setId);
            if (decrease) wentDown = true;
          }
        }
        const last = later.at(-1);
        if (last && typed(fact) && fact.rpe >= P.optionalRpe
          && fact.reps < role.rMin - P.optionalRepDeficit) {
          record(last, last.target, "optional_last_set", source.setId);
        }
        record(source, source.target, "event_evaluated", source.setId);
      });
      exercise.optionalSetIds = rows.filter((row) => row.revisions.some((revision) =>
        activeRevision(revision) && revision.code === "optional_last_set")).map((row) => row.setId);
      const visible = visibleRevisions(rows, facts, locks, enabled);
      exercise.codes = clone(exercise.sessionStart.codes);
      visible.forEach(({ revision }) => {
        const code = ["reduce_reps", "optional_last_set"].includes(revision.code)
          ? "hold" : revision.code;
        if (!exercise.codes.includes(code)) exercise.codes.push(code);
      });
      const current = visible.at(-1);
      exercise.reasonText = exercise.sessionStart.reasonText;
      if (current) {
        exercise.reasonText = visibleRevisionReason(current, stable, rows);
      } else if (locks.length) {
        const lock = locks.at(-1);
        const row = rows.find((item) => item.setId === lock.setId);
        exercise.reasonText = "Set " + (row.position + 1) + ": undo restored "
          + (lock.target.load === null ? "" : lock.target.load + " " + lock.target.unit + " x ")
          + lock.target.reps + " reps and locked the row.";
      }
      exercise.bounds.flags = evaluateFlags(exercise, stable, rows, facts);
      exercise.nextAction = { thisSession: sessionSuggestion(exercise, stable, rows, facts, locks), nextSession: null };
    });
    const checked = validatePrescription(output);
    if (!checked.ok) throw new TypeError("Invalid replayed prescription: " + checked.errors.join("; "));
    return canonicalPrescription(output);
  }

  function reviseAfterSet(prescription, sessionState, completedSetId) {
    // The event ID is a compatibility hint; every supplied current fact is replayed.
    return replayPrescription(prescription, sessionState);
  }

  function undoRevision(prescription, setId, at) {
    const validation = validatePrescription(prescription);
    if (!validation.ok || !isCurrentPrescription(prescription)) throw new TypeError("Only a valid current prescription can be revised.");
    const row = prescription.sets.find((set) => set.setId === setId);
    if (!row) return canonicalPrescription(prescription);
    const exercise = prescription.exercises.find((item) => item.exerciseId === row.exerciseId);
    const fact = exercise.revisionReplay.facts.find((item) => item.setId === setId);
    if (fact?.completed || fact?.skipped || fact?.edited
      || exercise.revisionReplay.undoLocks.some((lock) => lock.setId === setId)) {
      return canonicalPrescription(prescription);
    }
    const revision = row.revisions.findLast((item) => activeRevision(item)
      && !["event_evaluated", "completed_target", "skipped_target", "edit_lock", "undo_lock"].includes(item.code));
    if (!revision) return canonicalPrescription(prescription);
    const output = replayPrescription(prescription, {
      at: at || exercise.revisionReplay.at,
      revisionEnabled: exercise.revisionReplay.enabled,
      sets: prescription.exercises.flatMap((item) => item.revisionReplay.facts),
      undoLocks: [...prescription.exercises.flatMap((item) => item.revisionReplay.undoLocks),
        { setId, target: clone(revision.from), downwardIssueOrder: downwardTarget(revision.from, row.anchor)
          ? revisionIssueOrder(row, revision.from, exercise.revisionReplay.facts) : null }]
    });
    output.sets.find((set) => set.setId === setId).revisions.find((item) =>
      item.revisionId === revision.revisionId).undone = true;
    return canonicalPrescription(output);
  }

  function previewExposureSets(value) {
    if (!Array.isArray(value)) throw new TypeError("Preview exposure sets must be an array.");
    const required = ["setId", "role", "position", "load", "unit", "reps", "rpe", "rpeSource", "resistanceType", "completed"];
    const allowed = [...required, "skipped", "isWarmup", "targetReps", "sequenceIndex"];
    const ids = new Set(), positions = new Set();
    for (const set of value) {
      if (!set || typeof set !== "object" || Array.isArray(set)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(set))
        || Object.keys(set).some((key) => !allowed.includes(key))
        || required.some((key) => !Object.prototype.hasOwnProperty.call(set, key))) {
        throw new TypeError("Invalid preview history set shape.");
      }
      const key = JSON.stringify([set.role, set.position]);
      if (typeof set.setId !== "string" || !set.setId || ids.has(set.setId) || positions.has(key)
        || !ROLES.includes(set.role) || !eventOrdinal(set.position)
        || (set.load !== null && (!Number.isFinite(set.load) || set.load < 0))
        || ![null, "lb", "kg"].includes(set.unit)
        || (set.reps !== null && (!Number.isSafeInteger(set.reps) || set.reps < 0))
        || (set.rpe !== null && (!Number.isFinite(set.rpe) || set.rpe < 0 || set.rpe > 10))
        || !["typed", "unknown"].includes(set.rpeSource)
        || typeof set.resistanceType !== "string" || !set.resistanceType
        || typeof set.completed !== "boolean"
        || (Object.prototype.hasOwnProperty.call(set, "skipped") && typeof set.skipped !== "boolean")
        || (Object.prototype.hasOwnProperty.call(set, "isWarmup") && typeof set.isWarmup !== "boolean")
        || (Object.prototype.hasOwnProperty.call(set, "sequenceIndex") && !eventOrdinal(set.sequenceIndex))
        || (Object.prototype.hasOwnProperty.call(set, "targetReps") && set.targetReps !== null
          && (!Number.isFinite(set.targetReps) || set.targetReps < 0))) {
        throw new TypeError("Invalid preview history set values.");
      }
      ids.add(set.setId); positions.add(key);
    }
    return clone(value);
  }

  function previewNextSession(prescription, input, options) {
    const validation = validatePrescription(prescription);
    if (!validation.ok || !isCurrentPrescription(prescription)) throw new TypeError("Only a valid current prescription can be previewed.");
    time(options?.at);
    if (typeof options.final !== "boolean" || !Array.isArray(options.exposures)) throw new TypeError("Preview options are required.");
    const output = clone(prescription);
    output.exercises.forEach((exercise) => {
      exercise.nextAction.nextSession = null;
      try {
        const stable = prescription.stableTargets.find((item) => item.exerciseId === exercise.exerciseId);
        const candidate = input?.exercises?.find((item) => item.exerciseId === stable.exerciseId
          && item.variantIdentity === stable.variantIdentity && item.targetVersion === stable.targetVersion
          && item.resistanceType === stable.resistanceType);
        const metadata = options.exposures.find((item) => item.exerciseId === exercise.exerciseId);
        if (!candidate || !metadata || typeof metadata.exposureId !== "string" || !metadata.exposureId
          || metadata.isDeload || metadata.sessionIsDeload || exercise.codes.includes("deload_marked")
          || exercise.codes.some((code) => ["exception_suppressed", "factual_only"].includes(code))) return;
        const rows = prescription.sets.filter((row) => row.exerciseId === exercise.exerciseId && working(row.role));
        const facts = new Map(exercise.revisionReplay.facts.map((fact) => [fact.setId, fact]));
        if (!options.final && !rows.every((row) => facts.get(row.setId)?.completed || facts.get(row.setId)?.skipped)) return;
        const suppliedSets = Object.prototype.hasOwnProperty.call(metadata, "sets") ? previewExposureSets(metadata.sets) : null;
        if (suppliedSets?.some((set) => set.role === "deload")) return;
        const sets = suppliedSets ? suppliedSets.filter(usable) : rows.flatMap((row) => {
          const fact = facts.get(row.setId);
          if (!fact?.completed || fact.skipped || !Number.isInteger(fact.reps) || fact.reps <= 0) return [];
          return [{ setId: row.setId, role: row.role, position: row.position, sequenceIndex: row.sequenceIndex,
            load: fact.load, unit: fact.unit, reps: fact.reps, rpe: fact.rpe, rpeSource: fact.rpeSource,
            targetReps: fact.prescribedTarget?.reps ?? null, resistanceType: stable.resistanceType,
            completed: true, skipped: false, isWarmup: false }];
        });
        if (!sets.length) return;
        // The previewed next session shares this exposure's local date, so the
        // exposure carries a completion instant just before it (occursBefore).
        const nextCreatedAt = Math.max(time(options.at), time(metadata.date) + 1);
        const exposure = { exposureId: metadata.exposureId, variantIdentity: stable.variantIdentity,
          targetVersion: stable.targetVersion, date: metadata.date, completedAt: new Date(nextCreatedAt - 1).toISOString(),
          completed: true, isDeload: false, sessionIsDeload: false, sets };
        const { recoveryContext: ignoredRecovery, ...source } = input;
        const next = prescribeSession({ ...source, date: metadata.date,
          createdAt: new Date(nextCreatedAt).toISOString(),
          readiness: "usual", resolverAction: null, isDeload: false,
          injurySkippedDates: (input.injurySkippedDates || []).filter((date) => {
            time(date);
            return date.slice(0, 10) <= metadata.date.slice(0, 10);
          }),
          exercises: [{ ...candidate, isDeload: false, history: [...(candidate.history || []), exposure],
            state: { deteriorationEpisode: exercise.deteriorationEpisode, addedSetExperiment: exercise.addedSetExperiment } }] });
        const result = next.exercises[0];
        const targets = next.sets.filter((row) => working(row.role) && row.target !== null)
          .sort((a, b) => a.sequenceIndex - b.sequenceIndex)
          .map((row) => ({ role: row.role, position: row.position, ...row.target }));
        const directions = new Set(exercise.bounds.flags.map((flag) => flag.direction));
        const flagged = directions.size === 2 ? "mixed" : directions.values().next().value || null;
        const considerDeload = result.deteriorationEpisode.active && (flagged === "below" || flagged === "mixed"
          || (exercise.deteriorationEpisode.reduced && result.deteriorationEpisode.badStreak >= 1));
        let plan;
        if (REPS_ONLY.includes(stable.resistanceType)) plan = targets.map((target) => target.reps).join(", ") + " reps";
        else {
          const groups = [];
          targets.forEach((target) => {
            let group = groups.at(-1);
            if (!group || group.load !== target.load || group.unit !== target.unit) {
              group = { load: target.load, unit: target.unit, reps: [] }; groups.push(group);
            }
            group.reps.push(target.reps);
          });
          plan = groups.map((group) => (group.load === null ? "" : group.load + " " + group.unit + " x ")
            + group.reps.join(", ") + (group.load === null ? " reps" : "")).join("; ");
        }
        const flagText = flagged === "mixed"
          ? " Today had sets both below and above your usual range; one session does not change the plan."
          : flagged === "below" ? " Today was below your usual range; one session does not change the plan."
            : flagged === "above" ? " Today was above your usual range." : "";
        const suffix = flagText + (considerDeload ? " This lift keeps slipping: consider marking the next session a deload." : "");
        let lead = "Next session: " + plan + ". ";
        let reason = result.reasonText;
        // Keep the full structured plan and safety wording when a long summary needs compact copy.
        if ((lead + reason + suffix).length > 300) reason = "Provisional plan; usual readiness assumed.";
        if ((lead + reason + suffix).length > 300) lead = "Next session: " + result.plannedSetCount + " working sets (see targets). ";
        const suggestion = { codes: clone(result.codes), plannedSetCount: result.plannedSetCount, targets,
          flagged, considerDeload, text: lead + reason + suffix, at: options.at };
        exercise.nextAction.nextSession = suggestion;
        if (!validatePrescription(output).ok) exercise.nextAction.nextSession = null;
      } catch (_error) { exercise.nextAction.nextSession = null; }
    });
    const checked = validatePrescription(output);
    if (!checked.ok) throw new TypeError("Invalid previewed prescription: " + checked.errors.join("; "));
    return canonicalPrescription(output);
  }

  function validateAdvisoryFields(value, fail) {
    const object = (item, keys, path) => {
      if (!item || typeof item !== "object" || Array.isArray(item)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(item))) {
        fail(path, "object required");
        return false;
      }
      if (Object.keys(item).some((key) => !keys.includes(key))
        || keys.some((key) => !Object.prototype.hasOwnProperty.call(item, key))) {
        fail(path, "unknown or missing key");
      }
      return true;
    };
    const array = (item, path) => {
      if (!Array.isArray(item)) { fail(path, "array required"); return []; }
      return item;
    };
    const integer = (item, minimum = 0) => Number.isSafeInteger(item) && item >= minimum;
    const identity = (item) => typeof item === "string" && item.length > 0;
    const text = (item, path) => {
      if (item !== null && (!identity(item) || item.length > 300)) fail(path, "invalid text");
    };
    const load = (item, path, positive = false) => {
      if (item.load === null) {
        if (positive || item.unit !== null) fail(path, "invalid null load");
      } else if (!Number.isFinite(item.load) || item.load < 0 || (positive && item.load === 0)
        || !["lb", "kg"].includes(item.unit)) fail(path, "invalid load");
    };
    const localDate = (item) => {
      if (typeof item !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item)) return false;
      const parsed = Date.parse(item + "T00:00:00.000Z");
      return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === item;
    };
    const stableById = new Map(value.stableTargets.map((stable) => [stable?.exerciseId, stable]));
    value.exercises.forEach((exercise, index) => {
      const path = "$.exercises[" + index + "]";
      const stable = stableById.get(exercise?.exerciseId);
      const roles = new Map((Array.isArray(stable?.roles) ? stable.roles : [])
        .filter((role) => role && working(role.role)).map((role) => [role.role, role]));
      const rows = value.sets.filter((row) => row?.exerciseId === exercise?.exerciseId);
      const byId = new Map(rows.map((row) => [row.setId, row]));
      const ownsWorking = (setId) => identity(setId) && roles.has(byId.get(setId)?.role);
      const ids = (items, itemPath) => {
        const values = array(items, itemPath);
        if (values.some((setId) => !ownsWorking(setId)) || new Set(values).size !== values.length) {
          fail(itemPath, "invalid or duplicate set ownership");
        }
        return values;
      };
      const bounds = exercise?.bounds;
      const baselines = new Map();
      const references = new Map();
      const flags = new Map();
      if (object(bounds, ["status", "baselines", "reference", "flags"], path + ".bounds")) {
        if (!["ready", "insufficient_history", "not_evaluated"].includes(bounds.status)) {
          fail(path + ".bounds", "invalid status");
        }
        const samples = array(bounds.baselines, path + ".bounds.baselines");
        const reference = array(bounds.reference, path + ".bounds.reference");
        const marked = array(bounds.flags, path + ".bounds.flags");
        if ((bounds.status === "ready" && !samples.length)
          || (bounds.status !== "ready" && (samples.length || marked.length))
          || (bounds.status === "not_evaluated" && reference.length)) fail(path + ".bounds", "status mismatch");
        const excluded = exercise.codes.some((code) => ["deload_marked", "injury_reentry", "layoff_reentry",
          "exception_suppressed", "factual_only"].includes(code))
          || stable?.roles.some((role) => role.role === "deload")
          || ![...EXTERNAL, ...REPS_ONLY].includes(stable?.resistanceType);
        if (excluded && bounds.status !== "not_evaluated") fail(path + ".bounds", "excluded exercise was evaluated");
        samples.forEach((sample, sampleIndex) => {
          const samplePath = path + ".bounds.baselines[" + sampleIndex + "]";
          if (!object(sample, ["role", "metric", "position", "sampleSize", "center", "spread"], samplePath)) return;
          const role = roles.get(sample.role);
          const addedPosition = role && rows.some((row) => row.role === role.role && row.position === role.S);
          const key = JSON.stringify([sample.role, sample.metric, sample.position]);
          if (!role || !["vs_last", "set_drop"].includes(sample.metric)
            || (sample.metric === "vs_last" ? sample.position !== null
              : !integer(sample.position, 1) || sample.position >= role.S + Number(addedPosition))
            || !integer(sample.sampleSize, P.boundsMinimumSamples) || sample.sampleSize > P.boundsWindow
            || !Number.isFinite(sample.center) || !Number.isFinite(sample.spread) || sample.spread < 0
            || baselines.has(key)) fail(samplePath, "invalid or duplicate baseline");
          baselines.set(key, sample);
        });
        reference.forEach((entry, referenceIndex) => {
          const referencePath = path + ".bounds.reference[" + referenceIndex + "]";
          if (!object(entry, ["role", "position", "exposureId", "load", "unit", "reps"], referencePath)) return;
          const role = roles.get(entry.role);
          const key = JSON.stringify([entry.role, entry.position]);
          if (!role || !integer(entry.position) || entry.position >= role.S || !identity(entry.exposureId)
            || !integer(entry.reps, 1) || references.has(key)) {
            fail(referencePath, "invalid or duplicate reference");
          }
          load(entry, referencePath);
          references.set(key, entry);
        });
        let lastSequence = -1;
        marked.forEach((flag, flagIndex) => {
          const flagPath = path + ".bounds.flags[" + flagIndex + "]";
          if (!object(flag, ["setId", "metric", "direction", "value", "expected", "center", "low", "high",
            "comparedSetId", "comparedExposureId", "text"], flagPath)) return;
          const row = byId.get(flag.setId);
          const metricPosition = flag.metric === "vs_last" ? null : row?.position;
          const sample = baselines.get(JSON.stringify([row?.role, flag.metric, metricPosition]));
          // Serialized bounds can share their rounded edge with a genuinely outside value.
          if (!ownsWorking(flag.setId) || flags.has(flag.setId) || !["vs_last", "set_drop"].includes(flag.metric)
            || !["below", "above"].includes(flag.direction)
            || ![flag.value, flag.expected, flag.center, flag.low, flag.high].every(Number.isFinite)
            || flag.low > flag.high || flag.low > flag.center + 0.005 || flag.center > flag.high + 0.005
            || (flag.direction === "below" ? flag.value > flag.low : flag.value < flag.high)
            || !sample || flag.center !== sample.center || row?.sequenceIndex < lastSequence) {
            fail(flagPath, "invalid flag or band");
          }
          if (flag.metric === "vs_last") {
            const previous = references.get(JSON.stringify([row?.role, row?.position]));
            if (flag.comparedSetId !== null || !previous || flag.comparedExposureId !== previous.exposureId) {
              fail(flagPath, "invalid comparison exposure");
            }
          } else if (flag.metric === "set_drop") {
            const previous = byId.get(flag.comparedSetId);
            if (!ownsWorking(flag.comparedSetId) || previous?.role !== row?.role
              || previous?.position !== row?.position - 1 || flag.comparedExposureId !== null) {
              fail(flagPath, "invalid comparison set");
            }
          }
          text(flag.text, flagPath + ".text");
          flags.set(flag.setId, flag);
          lastSequence = row?.sequenceIndex ?? lastSequence;
        });
      }
      const nextAction = exercise?.nextAction;
      if (!object(nextAction, ["thisSession", "nextSession"], path + ".nextAction")) return;
      const current = nextAction.thisSession;
      if (object(current, ["code", "flagSetId", "setIds", "proposal", "text"], path + ".nextAction.thisSession")) {
        if (!["none", "continue_as_planned", "back_off_load", "remaining_optional", "confirm_or_continue",
          "follow_revision"].includes(current.code)) fail(path + ".nextAction.thisSession", "invalid code");
        if (current.flagSetId !== null && (!ownsWorking(current.flagSetId) || !flags.has(current.flagSetId))) {
          fail(path + ".nextAction.thisSession", "invalid flag ownership");
        }
        const requiredDirection = ["back_off_load", "remaining_optional"].includes(current.code) ? "below"
          : current.code === "confirm_or_continue" ? "above" : null;
        if (requiredDirection && flags.get(current.flagSetId)?.direction !== requiredDirection) {
          fail(path + ".nextAction.thisSession", "suggestion requires its matching flag");
        }
        const setIds = ids(current.setIds, path + ".nextAction.thisSession.setIds");
        text(current.text, path + ".nextAction.thisSession.text");
        if ((["none", "continue_as_planned"].includes(current.code) && setIds.length)
          || (current.code === "follow_revision" && setIds.length !== 1)
          || (current.code === "remaining_optional" && !setIds.length)) fail(path + ".nextAction.thisSession", "invalid suggested rows");
        if (current.code === "back_off_load") {
          if (setIds.length !== 1 || !object(current.proposal, ["load", "unit", "reps"], path + ".nextAction.thisSession.proposal")) {
            fail(path + ".nextAction.thisSession", "backoff requires one row and a proposal");
          } else {
            const role = roles.get(byId.get(setIds[0])?.role);
            const proposal = current.proposal;
            load(proposal, path + ".nextAction.thisSession.proposal", true);
            if (!role || !integer(proposal.reps, 1) || proposal.reps < role.rMin || proposal.reps > role.rMax) {
              fail(path + ".nextAction.thisSession", "invalid proposal target");
            }
          }
        } else if (current.proposal !== null) fail(path + ".nextAction.thisSession", "unexpected proposal");
      }
      const preview = nextAction.nextSession;
      if (preview === null) return;
      if (!object(preview, ["codes", "plannedSetCount", "targets", "flagged", "considerDeload", "text", "at"], path + ".nextAction.nextSession")) return;
      const codes = array(preview.codes, path + ".nextAction.nextSession.codes");
      const targets = array(preview.targets, path + ".nextAction.nextSession.targets");
      if (!codes.length || codes.some((code) => !CODES.includes(code)) || new Set(codes).size !== codes.length
        || !integer(preview.plannedSetCount) || preview.plannedSetCount !== targets.length
        || ![null, "below", "above", "mixed"].includes(preview.flagged)
        || typeof preview.considerDeload !== "boolean"
        || typeof preview.at !== "string" || !Number.isFinite(Date.parse(preview.at))) {
        fail(path + ".nextAction.nextSession", "invalid preview metadata");
      }
      text(preview.text, path + ".nextAction.nextSession.text");
      const positions = new Set();
      targets.forEach((target, targetIndex) => {
        const targetPath = path + ".nextAction.nextSession.targets[" + targetIndex + "]";
        if (!object(target, ["role", "position", "load", "unit", "reps"], targetPath)) return;
        const role = roles.get(target.role);
        const key = JSON.stringify([target.role, target.position]);
        const extra = ["straight", "backoff"].includes(target.role) ? 1 : 0;
        if (!role || !integer(target.position) || target.position >= role.S + extra
          || !integer(target.reps, 1) || target.reps < role.rMin || target.reps > role.rMax
          || positions.has(key)) fail(targetPath, "invalid preview target");
        load(target, targetPath);
        positions.add(key);
      });
    });
    const shadow = value.recoveryShadow;
    if (shadow === null) return;
    if (!object(shadow, ["measurementDate", "markers", "adverseCount", "candidateHold", "applied"], "$.recoveryShadow")) return;
    if (!localDate(shadow.measurementDate) || !integer(shadow.adverseCount)
      || shadow.adverseCount > P.recoveryMarkerTotal || typeof shadow.candidateHold !== "boolean"
      || shadow.applied !== false) fail("$.recoveryShadow", "invalid shadow metadata");
    const markers = array(shadow.markers, "$.recoveryShadow.markers");
    const metrics = new Set();
    let adverseCount = 0;
    markers.forEach((marker, markerIndex) => {
      const markerPath = "$.recoveryShadow.markers[" + markerIndex + "]";
      if (!object(marker, ["metric", "status", "baselineDays"], markerPath)) return;
      if (!["sleep", "hrv", "resting_heart_rate"].includes(marker.metric) || metrics.has(marker.metric)
        || !["no_observation", "no_baseline", "below", "above", "usual"].includes(marker.status)
        || !integer(marker.baselineDays) || marker.baselineDays > P.recoveryBaselineDays
        || (marker.status === "no_baseline" && marker.baselineDays >= P.recoveryMinimumDays)
        || (["below", "above", "usual"].includes(marker.status) && marker.baselineDays < P.recoveryMinimumDays)) {
        fail(markerPath, "invalid or duplicate marker");
      }
      metrics.add(marker.metric);
      if ((marker.metric === "resting_heart_rate" && marker.status === "above")
        || (["sleep", "hrv"].includes(marker.metric) && marker.status === "below")) adverseCount += 1;
    });
    if (markers.length !== P.recoveryMarkerTotal || metrics.size !== P.recoveryMarkerTotal
      || shadow.adverseCount !== adverseCount
      || shadow.candidateHold !== (adverseCount >= P.recoveryMarkerCount)) fail("$.recoveryShadow", "inconsistent shadow result");
  }

  function validatePrescription(value) {
    const errors = [];
    let archived = false;
    const fail = (path, message) => errors.push(path + ": " + message);
    const object = (item, keys, path) => {
      if (!item || typeof item !== "object" || Array.isArray(item)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(item))) {
        fail(path, "object required");
        return false;
      }
      Object.keys(item).forEach((key) => {
        if (!keys.includes(key)) fail(path, "unknown key " + key);
      });
      keys.forEach((key) => {
        if (!Object.prototype.hasOwnProperty.call(item, key)) fail(path, "missing " + key);
      });
      return true;
    };
    const text = (item) => typeof item === "string" && item.length > 0;
    const integer = (item, minimum = 0) => Number.isSafeInteger(item) && item >= minimum;
    const strings = (item) => Array.isArray(item) && item.every(text)
      && new Set(item).size === item.length;
    const nullableText = (item) => item === null || text(item);
    const numericLoad = (item, path, positive) => {
      if (item === null) return;
      if (object(item, ["value", "unit"], path)
        && (!Number.isFinite(item.value) || item.value < 0
          || (positive && item.value === 0) || !["lb", "kg"].includes(item.unit))) {
        fail(path, "invalid unit-explicit load");
      }
    };
    const target = (item, role, path, nullable) => {
      if (item === null && nullable) return;
      if (!object(item, ["load", "unit", "reps"], path)) return;
      if (!integer(item.reps, 1) || (role
        && (item.reps < role.rMin || item.reps > role.rMax))) fail(path, "reps outside frozen range");
      if (item.load === null) {
        if (item.unit !== null) fail(path, "null load requires null unit");
      } else if (!Number.isFinite(item.load) || item.load < 0
        || !["lb", "kg"].includes(item.unit)) fail(path, "invalid load");
    };
    try {
      checkJson(value);
      if (!object(value, ["contractVersion", "engineVersion", "parameterVersion",
        "evaluationId", "createdAt", "inputDigest", "stableTargets", "exercises", "sets",
        ...(value?.engineVersion === ENGINE_VERSION ? ["recoveryShadow"] : [])], "$")) {
        return { ok: false, errors, archived };
      }
      const supported = typeof value.engineVersion === "string"
        && Object.prototype.hasOwnProperty.call(VERSION_PROFILES, value.engineVersion);
      const profile = VERSION_PROFILES[supported ? value.engineVersion : ENGINE_VERSION];
      archived = supported && value.engineVersion !== ENGINE_VERSION;
      if (value.contractVersion !== profile.contractVersion) fail("$", "wrong contract version");
      if (!supported) fail("$", "wrong engine version");
      if (value.parameterVersion !== profile.parameterVersion) fail("$", "wrong parameter version");
      if (!text(value.evaluationId) || !text(value.inputDigest)
        || !/^fnv1a64:[a-f0-9]{16}$/.test(value.inputDigest)) fail("$", "invalid evaluation metadata");
      time(value.createdAt);
      if (![value.stableTargets, value.exercises, value.sets].every(Array.isArray)) {
        fail("$", "arrays required");
        return { ok: false, errors, archived };
      }
      const stableById = new Map();
      value.stableTargets.forEach((stable, index) => {
        const path = "$.stableTargets[" + index + "]";
        if (!object(stable, ["exerciseId", "variantIdentity", "resistanceType",
          "targetVersion", "roles"], path)) return;
        if (![stable.exerciseId, stable.variantIdentity, stable.resistanceType,
          stable.targetVersion].every(text) || stableById.has(stable.exerciseId)) {
          fail(path, "invalid or duplicate identity");
        }
        stableById.set(stable.exerciseId, stable);
        if (!Array.isArray(stable.roles) || !stable.roles.length) {
          fail(path, "roles required");
          return;
        }
        const roles = new Set();
        stable.roles.forEach((role, roleIndex) => {
          const rolePath = path + ".roles[" + roleIndex + "]";
          if (!object(role, ["role", "S", "rMin", "rMax", "eMin", "eMax",
            "restSeconds", "increment", "defaultLoad", "defaultReps"], rolePath)) return;
          try { validateRole(role); } catch (_error) { fail(rolePath, "invalid role"); }
          numericLoad(role.increment, rolePath + ".increment", true);
          numericLoad(role.defaultLoad, rolePath + ".defaultLoad", false);
          if (roles.has(role.role)) fail(rolePath, "duplicate role");
          roles.add(role.role);
        });
      });
      const exercises = new Map();
      value.exercises.forEach((exercise, index) => {
        const path = "$.exercises[" + index + "]";
        if (!object(exercise, ["exerciseId", "variantIdentity", "plannedSetCount", "increaseBlockedReasons",
          "optionalSetIds", "codes", "reasonText", "comparisonExposureIds",
          "deteriorationEpisode", "addedSetExperiment", "sessionStart", "revisionReplay",
          ...(profile === CURRENT_PROFILE ? ["bounds", "nextAction"] : [])], path)) return;
        const stable = stableById.get(exercise.exerciseId);
        if (!stable || stable.variantIdentity !== exercise.variantIdentity
          || exercises.has(exercise.exerciseId)) fail(path, "identity mismatch");
        exercises.set(exercise.exerciseId, exercise);
        if (!strings(exercise.increaseBlockedReasons)
          || exercise.increaseBlockedReasons.some((value) => !["deterioration", "readiness",
            "exception_overridden", "exception_pending", "injury_reentry", "layoff_reentry",
            "deload_marked", "unsupported_resistance"].includes(value))) fail(path, "invalid increase blocks");
        if (!integer(exercise.plannedSetCount) || !strings(exercise.optionalSetIds)
          || !strings(exercise.codes) || !exercise.codes.length
          || exercise.codes.some((code) => !CODES.includes(code))
          || !text(exercise.reasonText) || !strings(exercise.comparisonExposureIds)) {
          fail(path, "invalid exercise fields");
        }
        if (object(exercise.sessionStart, ["codes", "reasonText"], path + ".sessionStart")) {
          if (!strings(exercise.sessionStart.codes) || !exercise.sessionStart.codes.length
            || exercise.sessionStart.codes.some((code) => !CODES.includes(code))
            || !text(exercise.sessionStart.reasonText)) fail(path, "invalid session-start snapshot");
        }
        const replay = exercise.revisionReplay;
        if (object(replay, ["generation", "factsDigest", "facts", "undoLocks", "enabled", "at"],
          path + ".revisionReplay")) {
          if (!integer(replay.generation) || typeof replay.enabled !== "boolean" || !nullableText(replay.factsDigest)
            || !Array.isArray(replay.facts) || !Array.isArray(replay.undoLocks)) fail(path, "invalid replay state");
          time(replay.at);
          if (replay.factsDigest !== null && replay.factsDigest !== stableDigest({
            facts: replay.facts, undoLocks: replay.undoLocks, enabled: replay.enabled
          })) fail(path, "replay facts digest mismatch");
          const factIds = new Set();
          (replay.facts || []).forEach((fact) => {
            if (!object(fact, profile.factKeys,
              path + ".revisionReplay.facts")) return;
            const row = value.sets.find((set) => set.setId === fact.setId
              && set.exerciseId === exercise.exerciseId);
            const role = stable?.roles.find((item) => item.role === row?.role);
            if (!row || factIds.has(fact.setId) || ![fact.completed, fact.skipped, fact.edited]
              .every((item) => typeof item === "boolean")
              || (fact.load !== null && (!Number.isFinite(fact.load) || fact.load < 0))
              || ![null, "lb", "kg"].includes(fact.unit)
              || (fact.reps !== null && !integer(fact.reps))
              || (fact.rpe !== null && (!Number.isFinite(fact.rpe) || fact.rpe < 0 || fact.rpe > 10))
              || !["typed", "unknown"].includes(fact.rpeSource)
              || !profile.validFactOrders(fact)) {
              fail(path, "invalid replay fact");
            }
            if (profile === CURRENT_PROFILE && row) {
              const frozenTarget = fact.completed || fact.skipped ? fact.prescribedTarget : fact.editedTarget;
              if (Boolean((fact.completed || fact.skipped || fact.edited) && downwardTarget(frozenTarget, row.anchor))
                !== (fact.downwardIssueOrder !== null)) fail(path, "invalid standing downward restriction");
            }
            factIds.add(fact.setId);
            target(fact.prescribedTarget, role, path + ".prescribedTarget", true);
            target(fact.editedTarget, role, path + ".editedTarget", true);
          });
          const lockIds = new Set();
          (replay.undoLocks || []).forEach((lock) => {
            if (!object(lock, profile === CURRENT_PROFILE ? ["setId", "target", "downwardIssueOrder"]
              : ["setId", "target"], path + ".undoLocks")) return;
            const row = value.sets.find((set) => set.setId === lock.setId
              && set.exerciseId === exercise.exerciseId);
            if (!row || lockIds.has(lock.setId)) fail(path, "invalid undo lock");
            lockIds.add(lock.setId);
            if (profile === CURRENT_PROFILE && (lock.downwardIssueOrder !== null && !eventOrdinal(lock.downwardIssueOrder)
              || (Boolean(row && downwardTarget(lock.target, row.anchor)) !== (lock.downwardIssueOrder !== null)))) {
              fail(path, "invalid undo restriction order");
            }
            target(lock.target, stable?.roles.find((role) => role.role === row?.role),
              path + ".undoLock.target", false);
          });
        }
        const episode = exercise.deteriorationEpisode;
        if (object(episode, ["active", "reduced", "badStreak", "stableExposures",
          "detectedExposureId", "lastExposureId", "holdIssuedAfterExposureId"], path + ".deteriorationEpisode")) {
          if (typeof episode.active !== "boolean" || typeof episode.reduced !== "boolean"
            || !integer(episode.badStreak) || !integer(episode.stableExposures)
            || !nullableText(episode.detectedExposureId)
            || !nullableText(episode.lastExposureId)
            || !nullableText(episode.holdIssuedAfterExposureId)) fail(path, "invalid episode");
        }
        if (!Array.isArray(exercise.addedSetExperiment)) fail(path, "experiments required");
        else {
          const seen = new Set();
          exercise.addedSetExperiment.forEach((experiment) => {
            if (!object(experiment, ["role", "active", "remainingExposures",
              "startedAfterExposureId", "lastExposureId", "endedReason", "excludedThroughExposureId"],
              path + ".addedSetExperiment")) return;
            if (!stable?.roles.some((role) => role.role === experiment.role)
              || seen.has(experiment.role) || typeof experiment.active !== "boolean"
              || !integer(experiment.remainingExposures)
              || experiment.remainingExposures > P.experimentExposures
              || !nullableText(experiment.startedAfterExposureId)
              || !nullableText(experiment.lastExposureId)
              || ![null, "completed", "deterioration", "readiness"].includes(experiment.endedReason)
              || !nullableText(experiment.excludedThroughExposureId)) fail(path, "invalid experiment");
            seen.add(experiment.role);
          });
        }
      });
      if (stableById.size !== exercises.size) fail("$", "stable/exercise mismatch");
      const setIds = new Set();
      const positions = new Set();
      const revisionIds = new Set();
      value.sets.forEach((set, index) => {
        const path = "$.sets[" + index + "]";
        if (!object(set, ["setId", "exerciseId", "role", "position", "sequenceIndex",
          "anchor", "targetRpe", "target", "revisions"], path)) return;
        const stable = stableById.get(set.exerciseId);
        const role = stable?.roles.find((item) => item.role === set.role);
        const positionKey = JSON.stringify([set.exerciseId, set.role, set.position]);
        if (!text(set.setId) || setIds.has(set.setId) || !role
          || !exercises.has(set.exerciseId) || positions.has(positionKey)
          || !integer(set.position) || !integer(set.sequenceIndex)) fail(path, "invalid set identity");
        setIds.add(set.setId);
        positions.add(positionKey);
        target(set.anchor, role, path + ".anchor", false);
        target(set.target, role, path + ".target", true);
        if (!Array.isArray(set.targetRpe) || set.targetRpe.length !== 2
          || set.targetRpe[0] !== role?.eMin || set.targetRpe[1] !== role?.eMax) {
          fail(path, "RPE band differs from frozen target");
        }
        if (!Array.isArray(set.revisions)) fail(path, "revisions required");
        else set.revisions.forEach((revision, revisionIndex) => {
          const revisionPath = path + ".revisions[" + revisionIndex + "]";
          if (!object(revision, ["revisionId", "at", "afterSetId", "from", "to",
            "code", "undone", "locked", "superseded"], revisionPath)) return;
          if (!text(revision.revisionId) || revisionIds.has(revision.revisionId)
            || !text(revision.afterSetId) || !REVISION_CODES.includes(revision.code)
            || typeof revision.undone !== "boolean" || typeof revision.locked !== "boolean"
            || typeof revision.superseded !== "boolean") {
            fail(revisionPath, "invalid revision");
          }
          revisionIds.add(revision.revisionId);
          time(revision.at);
          target(revision.from, role, revisionPath + ".from", true);
          target(revision.to, role, revisionPath + ".to", true);
        });
      });
      value.sets.forEach((set) => {
        const stable = stableById.get(set.exerciseId);
        const role = stable?.roles.find((item) => item.role === set.role);
        if (!role) return;
        const bounded = (candidate) => {
          if (!candidate) return false;
          const reps = Math.abs(candidate.reps - set.anchor.reps);
          const a = physicalLoad(set.anchor.load, set.anchor.unit);
          const b = physicalLoad(candidate.load, candidate.unit);
          if (a === null || b === null) {
            return a === b && candidate.unit === set.anchor.unit && reps <= P.revisionRepBound;
          }
          const change = b - a;
          if (Math.abs(change) <= EPSILON) return reps <= P.revisionRepBound;
          const increment = role.increment
            ? physicalLoad(role.increment.value, role.increment.unit) : 0;
          return EXTERNAL.includes(stable.resistanceType) && reps === 0
            && candidate.unit === role.increment?.unit
            && Math.abs(change) <= increment * P.revisionIncrementBound + EPSILON
            && a > 0 && Math.abs(change) / a <= (change > 0
              ? P.increaseFraction : P.reductionFraction) + EPSILON;
        };
        if (profile === CURRENT_PROFILE) {
          const replay = exercises.get(set.exerciseId)?.revisionReplay;
          const fact = replay?.facts.find((item) => item.setId === set.setId);
          const snapshotMatches = (snapshot) => snapshot === null ? set.target === null
            : bounded(snapshot) && targetsEqual(snapshot, set.target);
          if (fact && ((fact.completed || fact.skipped) && !snapshotMatches(fact.prescribedTarget)
            || fact.edited && !snapshotMatches(fact.editedTarget))) {
            fail("$", "frozen snapshot differs from its bounded row target");
          }
          const lock = replay?.undoLocks.find((item) => item.setId === set.setId);
          if (lock && !bounded(lock.target)) fail("$", "undo target exceeds the anchor bound");
        }
        let expected = set.anchor;
        for (const revision of set.revisions || []) {
          if (!activeRevision(revision) || revision.code === "event_evaluated") continue;
          if (!targetsEqual(revision.from, expected) || !bounded(revision.to)) {
            fail("$", "broken revision chain or anchor bound");
          }
          expected = revision.to;
        }
        if (set.target !== null && (!bounded(set.target) || !targetsEqual(set.target, expected))) {
          fail("$", "target lacks a matching bounded revision chain");
        }
        if (set.target === null) {
          const exercise = exercises.get(set.exerciseId);
          if (!exercise?.codes.some((code) => ["exception_suppressed", "factual_only",
            "deload_marked"].includes(code))) fail("$", "unexplained target suppression");
        }
      });
      value.sets.forEach((set) => {
        (set.revisions || []).forEach((revision) => {
          const source = value.sets.find((item) => item.setId === revision.afterSetId);
          if (!source || source.exerciseId !== set.exerciseId) fail("$", "revision source mismatch");
        });
      });
      value.exercises.forEach((exercise) => {
        const rows = value.sets.filter((set) => set.exerciseId === exercise.exerciseId);
        if (exercise.plannedSetCount !== rows.filter((set) => working(set.role)).length) {
          fail("$", "planned set count mismatch");
        }
        if ((exercise.optionalSetIds || []).some((id) =>
          !rows.some((set) => set.setId === id && working(set.role)))) fail("$", "invalid optional set");
        const activeOptionalIds = rows.filter((set) => set.revisions.some((revision) =>
          revision.code === "optional_last_set" && activeRevision(revision))).map((set) => set.setId).sort();
        if (JSON.stringify(activeOptionalIds) !== JSON.stringify(exercise.optionalSetIds.slice().sort())) {
          fail("$", "stale optional set IDs");
        }
        const stable = stableById.get(exercise.exerciseId);
        (stable?.roles || []).forEach((role) => {
          const count = rows.filter((set) => set.role === role.role).length;
          const minimum = working(role.role) ? Math.max(1, role.S - P.setAdjustment) : role.S;
          const maximum = ["straight", "backoff"].includes(role.role)
            ? role.S + P.setAdjustment : role.S;
          if (count < minimum || count > maximum) fail("$", "set count outside permitted bounds");
        });
      });
      if (profile === CURRENT_PROFILE) {
        validateAdvisoryFields(value, fail);
        if (!errors.length) value.exercises.forEach((exercise, index) => {
          const stable = stableById.get(exercise.exerciseId);
          const rows = value.sets.filter((row) => row.exerciseId === exercise.exerciseId);
          const { facts, undoLocks } = exercise.revisionReplay;
          const flags = evaluateFlags(exercise, stable, rows, facts);
          if (!sameJson(exercise.bounds.flags, flags)) fail("$.exercises[" + index + "].bounds.flags", "flags differ from stored-facts evaluation");
          const expected = sessionSuggestion({ ...exercise, bounds: { ...exercise.bounds, flags } }, stable, rows, facts, undoLocks);
          if (!sameJson(exercise.nextAction.thisSession, expected)) fail("$.exercises[" + index + "].nextAction.thisSession", "suggestion differs from stored-facts evaluation");
        });
      }
    } catch (_error) {
      fail("$", "invalid finite JSON or date");
    }
    return { ok: errors.length === 0, errors, archived };
  }

  return Object.freeze({
    COACH_CONTRACT_VERSION,
    ENGINE_VERSION,
    SUPPORTED_ENGINE_VERSIONS,
    PARAMETER_VERSION,
    COACH_PARAMETERS_V1,
    prescribeSession,
    reviseAfterSet,
    undoRevision,
    previewNextSession,
    validatePrescription,
    stableDigest,
    physicalLoad,
    localDateKey,
    completionInstant,
    chronologyKey,
    compareChronologyKeys,
    compareChronological,
    occursBefore
  });
});
