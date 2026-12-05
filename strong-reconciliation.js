/*
 * Strong re-import as a reconciliation, never a replacement (plan §3 and
 * §4.6, handoff M0 step 5).
 *
 * NOT WIRED: no page loads this file and the service worker does not cache
 * it. The current app still imports Strong files by `date|name` and skips
 * matches. This module is rehearsed on synthetic data and, before it is wired,
 * on a copy of the owner's data.
 *
 * Input workouts are parsed by the running build's own Strong parser into
 * app-shaped sessions, exercises and sets; this module only decides and
 * applies. Matching is on Strong's start date-time as written in the file
 * (the stored session's externalId is "strong:<start>|<workout name>").
 *
 *   identical                      -> skipped
 *   different, stored unedited     -> updated in place, stored ids kept, the
 *                                     superseded version kept in the import audit
 *   different, stored edited here  -> incoming copy skipped and listed
 *   same start, different name     -> asked
 *   any other uncertain match      -> asked
 *   stored but not in the file     -> kept and listed, never deleted
 *   new                            -> added
 * Apply is all-or-nothing and returns a new model; the input is not mutated.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.FitnessStrongReconciliation = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const RECONCILIATION_VERSION = "strong-reconciliation/1.0.0";
  // Set fields that come from the Strong file (or from classifying it).
  const SET_SOURCE_FIELDS = Object.freeze(["setNumber", "sourceSetOrder", "reps", "weight", "weightUnit", "resistanceType", "isBodyweight",
    "addedLoad", "assistanceLoad", "rpe", "rpeSource", "originalImportedValue", "setType", "isWarmup", "countsTowardProgression",
    "classificationSource", "classificationConfidence", "classifierVersion", "reviewRequired", "classifiedAt", "distance", "durationSeconds"]);
  const ORIGINAL_SET_KEYS = Object.freeze(["setOrder", "weight", "weightUnit", "reps", "rpe", "distance", "seconds"]);

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function canonical(value) {
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    return "{" + Object.keys(value).filter((key) => value[key] !== undefined).sort()
      .map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  }

  function strongKey(session) {
    const externalId = typeof session?.externalId === "string" ? session.externalId : "";
    if (!externalId.startsWith("strong:")) return null;
    const body = externalId.slice("strong:".length);
    const split = body.indexOf("|");
    if (split < 0) return null;
    return { start: body.slice(0, split).trim(), name: body.slice(split + 1) };
  }

  function indexWorkouts(model) {
    const exercisesBySession = new Map();
    (model.exercises || []).forEach((exercise) => {
      if (!exercisesBySession.has(exercise.sessionId)) exercisesBySession.set(exercise.sessionId, []);
      exercisesBySession.get(exercise.sessionId).push(exercise);
    });
    const setsByExercise = new Map();
    (model.sets || []).forEach((set) => {
      if (!setsByExercise.has(set.exerciseId)) setsByExercise.set(set.exerciseId, []);
      setsByExercise.get(set.exerciseId).push(set);
    });
    const order = (a, b) => (Number(a.order ?? 0) - Number(b.order ?? 0)) || String(a.id).localeCompare(String(b.id));
    const setOrder = (a, b) => (Number(a.sequenceIndex ?? a.sequence ?? 0) - Number(b.sequenceIndex ?? b.sequence ?? 0)) || String(a.id).localeCompare(String(b.id));
    return (session) => (exercisesBySession.get(session.id) || []).slice().sort(order)
      .map((exercise) => ({ exercise, sets: (setsByExercise.get(exercise.id) || []).slice().sort(setOrder) }));
  }

  // What the file says about one workout: names, notes and each set's
  // original values. Stored ids and app-side fields are excluded.
  function fileSignature(session, workout) {
    return canonical({
      title: session.title || "", notes: session.notes || "",
      exercises: workout.map(({ exercise, sets }) => ({ name: exercise.name, notes: exercise.notes || "",
        sets: sets.map((set) => Object.fromEntries(ORIGINAL_SET_KEYS.map((key) => [key, set.originalImportedValue?.[key] ?? null]))) }))
    });
  }

  // The latest import that wrote this workout: the one that added it, or a
  // later reconciliation that updated it in place.
  function importTimeFor(session, model) {
    let latest = null;
    (model.rawImports || []).forEach((item) => {
      if (item?.source !== "strong") return;
      const wrote = (Array.isArray(item.sessionExternalIds) && item.sessionExternalIds.includes(session.externalId))
        || (Array.isArray(item.reconciliation?.updated) && item.reconciliation.updated.some((entry) => entry.externalId === session.externalId));
      const at = wrote ? Date.parse(item.importedAt) : NaN;
      if (Number.isFinite(at) && (latest === null || at > latest)) latest = at;
    });
    return latest;
  }

  // Conservative: a stored Strong workout counts as unedited only when every
  // test below proves it. Anything unprovable is treated as edited.
  function editedInApp(session, workout, model) {
    const reasons = [];
    const importedAt = importTimeFor(session, model);
    if (importedAt === null) reasons.push("import_time_unknown");
    else if (Number.isFinite(Date.parse(session.updatedAt)) && Date.parse(session.updatedAt) > importedAt) reasons.push("session_updated_after_import");
    const key = strongKey(session);
    if (key && (session.title || "") !== key.name) reasons.push("title_changed");
    workout.forEach(({ exercise, sets }) => {
      if (exercise.source !== "strong") reasons.push("exercise_added_in_app");
      if (typeof exercise.externalId === "string" && exercise.externalId !== session.externalId + "|" + exercise.name) reasons.push("exercise_renamed");
      sets.forEach((set) => {
        if (set.edited === true) reasons.push("set_edited");
        const original = set.originalImportedValue;
        if (!original) { reasons.push("set_added_in_app"); return; }
        if (Number(set.reps) !== Number(original.reps) || Number(set.weight) !== Number(original.weight)
          || (set.weightUnit || "") !== (original.weightUnit || "")) reasons.push("set_values_changed");
      });
    });
    return [...new Set(reasons)];
  }

  // Every id a stored coach record mentions: they must still resolve after.
  function coachReferencedIds(model) {
    const known = new Set([...(model.sessions || []), ...(model.exercises || []), ...(model.sets || [])].map((item) => item.id));
    const found = new Set();
    const walk = (value, depth = 0) => {
      if (depth > 40 || value == null) return;
      if (typeof value === "string") { if (known.has(value)) found.add(value); value.split(":").forEach((part) => { if (known.has(part)) found.add(part); }); return; }
      if (Array.isArray(value)) { value.forEach((item) => walk(item, depth + 1)); return; }
      if (typeof value === "object") Object.values(value).forEach((item) => walk(item, depth + 1));
    };
    (model.sessions || []).forEach((session) => {
      if (session.coachingPrescription) { found.add(session.id); walk(session.coachingPrescription); }
      if (session.coachingSuspension) walk(session.coachingSuspension);
    });
    if (model.coachState) walk(model.coachState);
    return found;
  }

  function localDay(session) {
    return typeof session?.date === "string" ? session.date.slice(0, 10) : "";
  }

  function plan(stored, incoming, options = {}) {
    const storedWorkout = indexWorkouts(stored);
    const incomingWorkout = indexWorkouts(incoming);
    const protectedIds = coachReferencedIds(stored);
    const storedByStart = new Map();
    (stored.sessions || []).forEach((session) => {
      const key = strongKey(session);
      if (!key) return;
      if (!storedByStart.has(key.start)) storedByStart.set(key.start, []);
      storedByStart.get(key.start).push(session);
    });
    const incomingByStart = new Map();
    (incoming.sessions || []).forEach((session) => {
      const key = strongKey(session);
      if (!key) throw new Error("Every incoming workout needs a Strong start time.");
      if (!incomingByStart.has(key.start)) incomingByStart.set(key.start, []);
      incomingByStart.get(key.start).push(session);
    });
    const appLogged = (stored.sessions || []).filter((session) => !strongKey(session) && (session.submitted === true || session.workoutState === "completed"));
    const result = { version: RECONCILIATION_VERSION, identical: [], update: [], skippedEdited: [], ask: [], add: [], missingFromFile: [] };
    incomingByStart.forEach((incomingSessions, start) => {
      const candidates = storedByStart.get(start) || [];
      if (incomingSessions.length !== 1 || candidates.length > 1) {
        result.ask.push({ start, reason: incomingSessions.length !== 1 ? "several_incoming_workouts_share_a_start" : "several_stored_workouts_share_a_start",
          incomingIds: incomingSessions.map((session) => session.id), storedIds: candidates.map((session) => session.id) });
        return;
      }
      const incomingSession = incomingSessions[0];
      const next = incomingWorkout(incomingSession);
      if (!candidates.length) {
        const names = new Set(next.map(({ exercise }) => exercise.name));
        const overlap = appLogged.filter((session) => localDay(session) === localDay(incomingSession)
          && storedWorkout(session).some(({ exercise }) => names.has(exercise.name)));
        if (overlap.length) result.ask.push({ start, reason: "same_day_workout_logged_in_app", incomingIds: [incomingSession.id], storedIds: overlap.map((session) => session.id) });
        else result.add.push({ start, incomingId: incomingSession.id });
        return;
      }
      const storedSession = candidates[0];
      const current = storedWorkout(storedSession);
      if (strongKey(storedSession).name !== strongKey(incomingSession).name) {
        result.ask.push({ start, reason: "same_start_different_name", incomingIds: [incomingSession.id], storedIds: [storedSession.id] });
        return;
      }
      if (fileSignature(storedSession, current) === fileSignature(incomingSession, next)) {
        result.identical.push({ start, storedId: storedSession.id });
        return;
      }
      const edited = editedInApp(storedSession, current, stored);
      if (edited.length) {
        result.skippedEdited.push({ start, storedId: storedSession.id, incomingId: incomingSession.id, reasons: edited });
        return;
      }
      if (current.length !== next.length || current.some(({ exercise }, index) => exercise.name !== next[index].exercise.name)) {
        result.ask.push({ start, reason: "exercise_list_changed", incomingIds: [incomingSession.id], storedIds: [storedSession.id] });
        return;
      }
      const removed = current.flatMap(({ sets }, index) => sets.slice(next[index].sets.length).map((set) => set.id));
      if (removed.some((id) => protectedIds.has(id))) {
        result.ask.push({ start, reason: "correction_removes_a_coach_referenced_set", incomingIds: [incomingSession.id], storedIds: [storedSession.id] });
        return;
      }
      result.update.push({ start, storedId: storedSession.id, incomingId: incomingSession.id, removedSetIds: removed });
    });
    storedByStart.forEach((sessions, start) => {
      if (!incomingByStart.has(start)) sessions.forEach((session) => result.missingFromFile.push({ start, storedId: session.id }));
    });
    result.counts = Object.fromEntries(["identical", "update", "skippedEdited", "ask", "add", "missingFromFile"].map((key) => [key, result[key].length]));
    result.protectedIdCount = protectedIds.size;
    return result;
  }

  // decisions: { [start]: "keep" | "add_as_new" } for asked items; default keep.
  // `rawImport` is the retained source record for this file (id, text, unit).
  // `validate(model)` is the build's whole-model validator; any failure throws
  // and nothing is returned, so the caller's stored data is untouched.
  function apply(stored, incoming, reconciliation, options) {
    if (typeof options?.at !== "string" || !Number.isFinite(Date.parse(options.at))) throw new TypeError("An apply timestamp is required.");
    if (!options.rawImport || typeof options.rawImport.id !== "string") throw new TypeError("The retained raw import record is required.");
    const decisions = options.decisions || {};
    const model = clone(stored);
    const incomingWorkout = indexWorkouts(incoming);
    const storedWorkout = indexWorkouts(model);
    const incomingById = new Map((incoming.sessions || []).map((session) => [session.id, session]));
    const audit = { updated: [], skippedEdited: reconciliation.skippedEdited.map(({ storedId, reasons }) => ({ storedId, reasons })),
      asked: [], missingFromFile: reconciliation.missingFromFile.map(({ storedId }) => storedId), added: [] };
    const addedSessions = []; const addedExercises = []; const addedSets = [];
    const addWhole = (incomingSession) => {
      addedSessions.push(clone(incomingSession));
      incomingWorkout(incomingSession).forEach(({ exercise, sets }) => { addedExercises.push(clone(exercise)); sets.forEach((set) => addedSets.push(clone(set))); });
      audit.added.push(incomingSession.externalId);
    };
    reconciliation.add.forEach(({ incomingId }) => addWhole(incomingById.get(incomingId)));
    reconciliation.ask.forEach((item) => {
      const decision = decisions[item.start] || "keep";
      if (!["keep", "add_as_new"].includes(decision)) throw new Error("Unknown decision for " + item.start);
      audit.asked.push({ start: item.start, reason: item.reason, decision });
      if (decision === "add_as_new") item.incomingIds.forEach((id) => addWhole(incomingById.get(id)));
    });
    const sessionIndex = new Map(model.sessions.map((session, index) => [session.id, index]));
    const exerciseIndex = new Map(model.exercises.map((exercise, index) => [exercise.id, index]));
    const setIndex = new Map(model.sets.map((set, index) => [set.id, index]));
    const removedSetIds = new Set();
    reconciliation.update.forEach(({ storedId, incomingId }) => {
      const storedSession = model.sessions[sessionIndex.get(storedId)];
      const incomingSession = incomingById.get(incomingId);
      const current = storedWorkout(storedSession);
      const next = incomingWorkout(incomingSession);
      audit.updated.push({ storedId, externalId: storedSession.externalId, superseded: clone({ session: storedSession, workout: current }) });
      model.sessions[sessionIndex.get(storedId)] = { ...storedSession, notes: incomingSession.notes ?? storedSession.notes, updatedAt: options.at };
      current.forEach(({ exercise, sets }, position) => {
        const replacement = next[position];
        model.exercises[exerciseIndex.get(exercise.id)] = { ...exercise, notes: replacement.exercise.notes ?? exercise.notes };
        replacement.sets.forEach((incomingSet, setPosition) => {
          const existing = sets[setPosition];
          if (existing) {
            const updated = { ...existing };
            SET_SOURCE_FIELDS.forEach((key) => { if (incomingSet[key] === undefined) delete updated[key]; else updated[key] = clone(incomingSet[key]); });
            updated.sequenceIndex = existing.sequenceIndex; updated.sequence = existing.sequence;
            model.sets[setIndex.get(existing.id)] = updated;
          } else {
            addedSets.push({ ...clone(incomingSet), exerciseId: exercise.id });
          }
        });
        sets.slice(replacement.sets.length).forEach((set) => removedSetIds.add(set.id));
      });
    });
    model.sets = model.sets.filter((set) => !removedSetIds.has(set.id));
    model.sessions = [...addedSessions, ...model.sessions];
    model.exercises = [...model.exercises, ...addedExercises];
    model.sets = [...model.sets, ...addedSets];
    model.rawImports = [...(model.rawImports || []), { ...clone(options.rawImport), source: "strong", importedAt: options.at,
      sessionExternalIds: addedSessions.map((session) => session.externalId), reconciliation: { version: RECONCILIATION_VERSION, ...audit } }];
    const before = coachReferencedIds(stored);
    const known = new Set([...model.sessions, ...model.exercises, ...model.sets].map((item) => item.id));
    const lost = [...before].filter((id) => !known.has(id));
    if (lost.length) throw new Error("Reconciliation would orphan " + lost.length + " coach-referenced id(s); nothing was changed.");
    const storedIds = new Set([...stored.sessions].map((session) => session.id));
    if ([...storedIds].some((id) => !model.sessions.some((session) => session.id === id))) throw new Error("Reconciliation may not delete a stored workout.");
    if (typeof options.validate === "function") options.validate(model);
    return { model, audit };
  }

  return Object.freeze({ RECONCILIATION_VERSION, SET_SOURCE_FIELDS, strongKey, fileSignature, editedInApp, coachReferencedIds, plan, apply });
});
