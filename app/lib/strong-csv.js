// Strong CSV import for the Strong + Coach app (APP_BUILD_SPEC §3.2).
//
// Pure: no DOM, no storage, no network. Node tests load it with import().
//
//   parseStrongCsv(text, {unit, newId}) -> {workouts, exercises, warnings, unit}
//   planImport(state, parsed, {now})     -> preview (plan §3 reconciliation)
//   applyImport(state, preview, decisions, {now}) -> new state (atomic)
//   inferTemplates(state, {days, today, newId}) -> template[]
//
// Reconciliation rules are ported from the root `strong-reconciliation.js`
// (rehearsed in scripts/test-strong-reconciliation.js) onto the nested
// `strong-coach-state` shape. Matching is on Strong's start date-time as
// written in the file; the stored workout's externalId is
// "strong:<start>|<workout name>".
//
//   identical                      -> skipped
//   different, stored unedited     -> updated in place, stored ids kept, the
//                                     superseded copy kept in importAudit
//   different, stored edited here  -> incoming copy skipped and listed
//   same start, different name     -> asked
//   any other uncertain match      -> asked
//   stored but not in the file     -> kept and listed, never deleted
//   new                            -> added
//
// Stored loads are numbers in the workout's own unit; nothing is converted.

export const RECONCILIATION_VERSION = "strong-coach-reconciliation/1.0.0";

// Local id helper. Core's model.newId(prefix) is the app-wide generator; this
// stays local only because model.js is written in parallel. Unify at
// integration (pass `newId` in options to use Core's).
function localNewId(prefix) {
  const uuid = globalThis.crypto && typeof globalThis.crypto.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = Math.floor(Math.random() * 16);
      return (c === "x" ? r : (r % 4) + 8).toString(16);
    });
  return `${prefix}_${uuid}`;
}

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

// ---------------------------------------------------------------------------
// CSV reading

function detectDelimiter(text) {
  const firstLine = text.slice(0, Math.max(0, text.indexOf("\n")) || text.length);
  let commas = 0; let semicolons = 0; let quoted = false;
  for (const char of firstLine) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === ",") commas += 1;
    else if (!quoted && char === ";") semicolons += 1;
  }
  return semicolons > commas ? ";" : ",";
}

export function parseCsvRows(text, delimiter = ",") {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (quoted) {
      if (char === '"' && next === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell); cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && next === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value !== "")) rows.push(row);
      row = []; cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell);
  if (row.some((value) => value !== "")) rows.push(row);
  return rows;
}

function headerKey(header) {
  return String(header || "").replace(/^﻿/, "").trim().toLowerCase();
}

// Finds Strong's columns across export variants:
// "Weight" / "Weight (kg)" / "Weight (lbs)", "Duration" / "Duration (sec)",
// "Distance" / "Distance (meters)" and so on.
function columnMap(headers) {
  const keys = headers.map(headerKey);
  const find = (test) => keys.findIndex(test);
  const weight = find((key) => key === "weight" || key.startsWith("weight ("));
  const weightHeader = weight >= 0 ? keys[weight] : "";
  const duration = find((key) => key === "duration" || key.startsWith("duration ("));
  return {
    date: find((key) => key === "date"),
    workout: find((key) => key === "workout name"),
    duration,
    exercise: find((key) => key === "exercise name"),
    setOrder: find((key) => key === "set order"),
    weight,
    weightUnit: /\((?:kg|kgs)\)/.test(weightHeader) ? "kg" : /\((?:lb|lbs)\)/.test(weightHeader) ? "lb" : null,
    reps: find((key) => key === "reps"),
    distance: find((key) => key === "distance" || key.startsWith("distance (")),
    seconds: find((key) => key === "seconds" || key === "time" || key.startsWith("seconds (")),
    notes: find((key) => key === "notes" || key === "exercise notes"),
    workoutNotes: find((key) => key === "workout notes"),
    rpe: find((key) => key === "rpe")
  };
}

function numberValue(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  // A decimal comma ("62,5") appears in some locales' exports.
  const normalized = /^-?\d+,\d+$/.test(text) ? text.replace(",", ".") : text;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

// "1h 5m", "45m", "1h", "30s", "1:05:00", "65:00", or plain seconds.
export function parseDuration(raw, plainIsSeconds = true) {
  const text = String(raw ?? "").trim().toLowerCase();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) return plainIsSeconds ? Math.round(Number(text)) : Math.round(Number(text) * 60);
  const clock = text.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (clock) {
    return clock[3] !== undefined
      ? Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])
      : Number(clock[1]) * 60 + Number(clock[2]);
  }
  let total = 0; let matched = false;
  for (const part of text.matchAll(/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds)\b/g)) {
    matched = true;
    const value = Number(part[1]);
    const unit = part[2][0];
    total += unit === "h" ? value * 3600 : unit === "m" ? value * 60 : value;
  }
  return matched ? Math.round(total) : null;
}

// Strong writes "YYYY-MM-DD HH:MM:SS" (older builds "M/D/YYYY H:MM").
// The written wall-clock time is local; the local calendar date is taken
// from the text itself, never from a UTC conversion.
export function parseStrongStart(raw) {
  const text = String(raw ?? "").trim();
  let parts = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  let year; let month; let day; let hour; let minute; let second;
  if (parts) {
    [year, month, day, hour, minute, second] = [parts[1], parts[2], parts[3], parts[4] || 0, parts[5] || 0, parts[6] || 0].map(Number);
  } else {
    parts = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/i);
    if (!parts) return null;
    [month, day, year, hour, minute, second] = [parts[1], parts[2], parts[3], parts[4] || 0, parts[5] || 0, parts[6] || 0].map(Number);
    const meridiem = String(parts[7] || "").toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
  }
  const instant = new Date(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(instant.getTime()) || instant.getMonth() !== month - 1 || instant.getDate() !== day) return null;
  const pad = (value) => String(value).padStart(2, "0");
  return { date: `${year}-${pad(month)}-${pad(day)}`, startedAt: instant.toISOString() };
}

const EQUIPMENT_SUFFIXES = Object.freeze([
  [/^barbell$|^ez ?bar$|^trap ?bar$|^olympic bar$/, "barbell"],
  [/^dumbbells?$/, "dumbbell"],
  [/^cable$|^cables$/, "cable"],
  [/^machine$|^smith machine$|^plate loaded$|^lever$|^leverage machine$/, "machine"],
  [/^bodyweight$|^weighted$|^body ?weight$/, "bodyweight"],
  [/^assisted$|^assisted bodyweight$|^machine assisted$/, "assisted"]
]);

// Strong puts the equipment in a trailing parenthesis: "Bench Press (Barbell)".
// Strong leaves the equipment suffix off some bodyweight movements ("Chin Up", "Pull Up").
const BODYWEIGHT_NAMES = /^(chin[ -]?ups?|pull[ -]?ups?|push[ -]?ups?|dips?|muscle[ -]?ups?|inverted rows?|sit[ -]?ups?|crunch(es)?|hanging (leg|knee) raises?|plank|burpees?|pistol squats?|back extensions?|nordic (hamstring )?curls?)$/i;

export function equipmentFromName(name) {
  const match = String(name || "").trim().match(/\(([^()]+)\)\s*$/);
  if (!match) return BODYWEIGHT_NAMES.test(String(name || "").trim()) ? "bodyweight" : "other";
  const suffix = match[1].trim().toLowerCase();
  for (const [pattern, equipment] of EQUIPMENT_SUFFIXES) if (pattern.test(suffix)) return equipment;
  return "other";
}

function setTypeFromOrder(raw) {
  const text = String(raw ?? "").trim().toUpperCase();
  if (text === "W" || text === "WARMUP" || text === "WARM-UP" || text === "WARM UP") return "W";
  if (text === "D" || text === "DROP" || text === "DROPSET") return "D";
  if (text === "F" || text === "FAILURE") return "F";
  if (/^\d+$/.test(text)) return "N";
  return null;
}

function addWarning(warnings, code, message) {
  const existing = warnings.find((warning) => warning.code === code);
  if (existing) existing.count += 1;
  else warnings.push({ code, count: 1, message });
}

/**
 * Parses a Strong CSV export.
 * @param {string} text
 * @param {{unit?: "lb"|"kg", newId?: (prefix: string) => string}} options
 * @returns {{workouts: object[], exercises: object[], warnings: {code:string,count:number,message:string}[], unit: "lb"|"kg"}}
 * Throws an Error with a user-readable message when the file is unusable.
 */
export function parseStrongCsv(text, options = {}) {
  if (typeof text !== "string") throw new TypeError("A Strong CSV file is required.");
  const newId = typeof options.newId === "function" ? options.newId : localNewId;
  const source = text.replace(/^﻿/, "");
  const delimiter = detectDelimiter(source);
  const rows = parseCsvRows(source, delimiter);
  if (rows.length < 2) throw new Error("This file has no workout rows. Export a CSV from Strong (Settings, Export data) and try again.");
  const columns = columnMap(rows[0]);
  if (columns.date < 0 || columns.exercise < 0 || columns.setOrder < 0 || (columns.reps < 0 && columns.weight < 0)) {
    throw new Error("This does not look like a Strong export: the Date, Exercise Name, Set Order, Weight and Reps columns are needed.");
  }
  const warnings = [];
  const optionUnit = options.unit === "kg" || options.unit === "lb" ? options.unit : null;
  const unit = columns.weightUnit || optionUnit;
  if (!unit) throw new Error("Choose whether the Strong file's weights are in lb or kg.");
  if (columns.weightUnit && optionUnit && columns.weightUnit !== optionUnit) {
    addWarning(warnings, "unit_from_header", `The file's Weight column says ${columns.weightUnit}; it was read as ${columns.weightUnit}.`);
  }

  const cell = (row, index) => (index >= 0 && index < row.length ? String(row[index] ?? "") : "");
  const workoutsByKey = new Map();
  const catalog = new Map(); // lower-case name -> exercise

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const start = cell(row, columns.date).trim();
    const exerciseName = cell(row, columns.exercise).trim();
    const order = cell(row, columns.setOrder).trim();
    if (!start && !exerciseName) continue;
    if (/rest/i.test(order)) continue; // Strong "Rest Timer" rows are not sets.
    const parsedStart = parseStrongStart(start);
    if (!parsedStart) { addWarning(warnings, "bad_date", "Rows with an unreadable date were skipped."); continue; }
    if (!exerciseName) { addWarning(warnings, "no_exercise", "Rows without an exercise name were skipped."); continue; }
    let weight = numberValue(cell(row, columns.weight));
    if (weight !== null && weight < 0) {
      addWarning(warnings, "negative_load", "Negative weights (assistance) were read as positive numbers.");
      weight = Math.abs(weight);
    }
    const reps = numberValue(cell(row, columns.reps));
    const distance = numberValue(cell(row, columns.distance));
    const seconds = numberValue(cell(row, columns.seconds));
    const hasLoadOrReps = (weight !== null && weight !== 0) || (reps !== null && reps !== 0);
    let type = setTypeFromOrder(order);
    if (!hasLoadOrReps) {
      if ((distance || 0) > 0 || (seconds || 0) > 0) addWarning(warnings, "distance_or_time_only", "Distance or time-only sets (cardio, holds) were skipped; this app logs load and reps.");
      else addWarning(warnings, "empty_set", "Sets with no load, reps, distance or time were skipped.");
      continue;
    }
    if (!type) { type = "N"; addWarning(warnings, "unknown_set_order", "Sets with an unrecognised Set Order were read as working sets."); }

    const workoutName = cell(row, columns.workout).trim() || "Strong Workout";
    const key = `strong:${start}|${workoutName}`;
    let workout = workoutsByKey.get(key);
    if (!workout) {
      const durationSec = parseDuration(cell(row, columns.duration), true);
      workout = {
        id: newId("w"),
        name: workoutName,
        templateId: null,
        date: parsedStart.date,
        startedAt: parsedStart.startedAt,
        finishedAt: durationSec === null ? null : new Date(Date.parse(parsedStart.startedAt) + durationSec * 1000).toISOString(),
        durationSec,
        unit,
        source: "strong",
        externalId: key,
        editedAt: null,
        deload: false,
        note: cell(row, columns.workoutNotes).trim(),
        exercises: []
      };
      workoutsByKey.set(key, workout);
    } else if (!workout.note) {
      workout.note = cell(row, columns.workoutNotes).trim();
    }

    const catalogKey = exerciseName.toLowerCase();
    let exercise = catalog.get(catalogKey);
    if (!exercise) {
      exercise = { id: newId("ex"), name: exerciseName, equipment: equipmentFromName(exerciseName), movement: null,
        step: null, band: null, custom: false, source: "strong", archived: false };
      catalog.set(catalogKey, exercise);
    }
    let entry = workout.exercises.find((item) => item.exerciseId === exercise.id);
    if (!entry) {
      entry = { id: newId("we"), exerciseId: exercise.id, name: exerciseName, deload: false, note: "", superset: null, tag: "", sets: [] };
      workout.exercises.push(entry);
    }
    if (!entry.note) entry.note = cell(row, columns.notes).trim();

    let rpe = numberValue(cell(row, columns.rpe));
    if (rpe !== null && (rpe < 1 || rpe > 10)) { addWarning(warnings, "bad_rpe", "RPE values outside 1-10 were dropped."); rpe = null; }
    if (rpe !== null) rpe = Math.round(rpe * 2) / 2;
    entry.sets.push({
      id: newId("s"),
      type,
      load: weight,
      reps: reps === null ? null : Math.max(0, Math.round(reps)),
      rpe,
      slot: null,
      issued: null,
      provenance: "imported"
    });
  }

  const workouts = [...workoutsByKey.values()].filter((workout) => workout.exercises.length);
  if (!workouts.length) throw new Error("No load-and-reps sets were found in this file.");
  workouts.sort(compareWorkouts);
  const used = new Set(workouts.flatMap((workout) => workout.exercises.map((entry) => entry.exerciseId)));
  const exercises = [...catalog.values()].filter((exercise) => used.has(exercise.id));
  return { workouts, exercises, warnings, unit };
}

// Local date, then start instant, then id (spec §2).
export function compareWorkouts(a, b) {
  return String(a.date || "").localeCompare(String(b.date || ""))
    || (Date.parse(a.startedAt || "") || 0) - (Date.parse(b.startedAt || "") || 0)
    || String(a.id || "").localeCompare(String(b.id || ""));
}

// ---------------------------------------------------------------------------
// Reconciliation (plan §3)

export function strongKey(workout) {
  const externalId = typeof workout?.externalId === "string" ? workout.externalId : "";
  if (!externalId.startsWith("strong:")) return null;
  const body = externalId.slice("strong:".length);
  const split = body.indexOf("|");
  if (split < 0) return null;
  return { start: body.slice(0, split).trim(), name: body.slice(split + 1) };
}

function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value === undefined ? null : value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).filter((key) => value[key] !== undefined).sort()
    .map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}

// What the file says about one workout. Ids and app-side fields are excluded.
export function fileSignature(workout) {
  return canonical({
    name: workout.name || "", note: workout.note || "", unit: workout.unit || "",
    exercises: (workout.exercises || []).map((entry) => ({
      name: entry.name, note: entry.note || "",
      sets: (entry.sets || []).map((set) => ({ type: set.type, load: set.load ?? null, reps: set.reps ?? null, rpe: set.rpe ?? null }))
    }))
  });
}

// Conservative: a stored Strong workout counts as unedited only when every
// test below proves it.
export function editedInApp(workout) {
  const reasons = [];
  if (workout.editedAt) reasons.push("edited_in_app");
  const key = strongKey(workout);
  if (key && (workout.name || "") !== key.name) reasons.push("name_changed");
  (workout.exercises || []).forEach((entry) => {
    (entry.sets || []).forEach((set) => {
      if (set.provenance !== "imported") reasons.push("set_added_in_app");
    });
  });
  if (workout.deload) reasons.push("marked_deload");
  return [...new Set(reasons)];
}

function knownIds(state) {
  const ids = new Set();
  (state.workouts || []).forEach((workout) => {
    ids.add(workout.id);
    (workout.exercises || []).forEach((entry) => { ids.add(entry.id); (entry.sets || []).forEach((set) => ids.add(set.id)); });
  });
  return ids;
}

// Every workout, entry or set id a stored coach record mentions; they must
// still resolve after an import.
export function coachReferencedIds(state) {
  const known = knownIds(state);
  const found = new Set();
  const walk = (value, depth = 0) => {
    if (depth > 40 || value == null) return;
    if (typeof value === "string") {
      if (known.has(value)) found.add(value);
      value.split(/[:|]/).forEach((part) => { if (known.has(part)) found.add(part); });
      return;
    }
    if (Array.isArray(value)) { value.forEach((item) => walk(item, depth + 1)); return; }
    if (typeof value === "object") Object.entries(value).forEach(([key, item]) => { if (known.has(key)) found.add(key); walk(item, depth + 1); });
  };
  walk(state.coach);
  return found;
}

function bucketSignature(plan) {
  return canonical(["identical", "update", "skippedEdited", "ask", "add", "missingFromFile"].map((bucket) =>
    plan[bucket].map((item) => [item.start, item.reason || "", item.storedId || "", (item.storedIds || []).join(",")]).sort()));
}

/**
 * Plans a Strong import against the stored state. Nothing is changed.
 * @returns preview: {version, at, unit, identical[], update[], skippedEdited[], ask[], add[],
 *   missingFromFile[], counts, newExercises[], exerciseMap, warnings, parsed}
 */
export function planImport(state, parsed, options = {}) {
  if (!parsed || !Array.isArray(parsed.workouts) || !Array.isArray(parsed.exercises)) throw new TypeError("A parsed Strong file is required.");
  const stored = state?.workouts || [];
  const storedByStart = new Map();
  stored.forEach((workout) => {
    const key = strongKey(workout);
    if (!key) return;
    if (!storedByStart.has(key.start)) storedByStart.set(key.start, []);
    storedByStart.get(key.start).push(workout);
  });
  const incomingByStart = new Map();
  parsed.workouts.forEach((workout) => {
    const key = strongKey(workout);
    if (!key) throw new Error("Every incoming workout needs a Strong start time.");
    if (!incomingByStart.has(key.start)) incomingByStart.set(key.start, []);
    incomingByStart.get(key.start).push(workout);
  });
  const appLogged = stored.filter((workout) => !strongKey(workout));
  const protectedIds = coachReferencedIds(state || {});
  const result = { version: RECONCILIATION_VERSION, identical: [], update: [], skippedEdited: [], ask: [], add: [], missingFromFile: [] };

  incomingByStart.forEach((incoming, start) => {
    const candidates = storedByStart.get(start) || [];
    if (incoming.length !== 1 || candidates.length > 1) {
      result.ask.push({ start, reason: incoming.length !== 1 ? "several_incoming_workouts_share_a_start" : "several_stored_workouts_share_a_start",
        incomingIds: incoming.map((workout) => workout.id), storedIds: candidates.map((workout) => workout.id) });
      return;
    }
    const next = incoming[0];
    if (!candidates.length) {
      const names = new Set(next.exercises.map((entry) => entry.name.toLowerCase()));
      const overlap = appLogged.filter((workout) => workout.date === next.date
        && (workout.exercises || []).some((entry) => names.has(String(entry.name || "").toLowerCase())));
      if (overlap.length) result.ask.push({ start, reason: "same_day_workout_logged_in_app", incomingIds: [next.id], storedIds: overlap.map((workout) => workout.id) });
      else result.add.push({ start, incomingId: next.id, name: next.name, date: next.date });
      return;
    }
    const current = candidates[0];
    if (strongKey(current).name !== strongKey(next).name) {
      result.ask.push({ start, reason: "same_start_different_name", incomingIds: [next.id], storedIds: [current.id],
        storedName: strongKey(current).name, incomingName: strongKey(next).name });
      return;
    }
    if (fileSignature(current) === fileSignature(next)) {
      result.identical.push({ start, storedId: current.id });
      return;
    }
    const edited = editedInApp(current);
    if (edited.length) {
      result.skippedEdited.push({ start, storedId: current.id, incomingId: next.id, reasons: edited });
      return;
    }
    if (current.unit !== next.unit) {
      result.ask.push({ start, reason: "unit_changed", incomingIds: [next.id], storedIds: [current.id] });
      return;
    }
    const currentEntries = current.exercises || [];
    if (currentEntries.length !== next.exercises.length
      || currentEntries.some((entry, index) => entry.name !== next.exercises[index].name)) {
      result.ask.push({ start, reason: "exercise_list_changed", incomingIds: [next.id], storedIds: [current.id] });
      return;
    }
    const removed = currentEntries.flatMap((entry, index) => (entry.sets || []).slice(next.exercises[index].sets.length).map((set) => set.id));
    if (removed.some((id) => protectedIds.has(id))) {
      result.ask.push({ start, reason: "correction_removes_a_coach_referenced_set", incomingIds: [next.id], storedIds: [current.id] });
      return;
    }
    result.update.push({ start, storedId: current.id, incomingId: next.id, removedSetIds: removed });
  });
  storedByStart.forEach((workouts, start) => {
    if (!incomingByStart.has(start)) workouts.forEach((workout) => result.missingFromFile.push({ start, storedId: workout.id, name: workout.name, date: workout.date }));
  });

  // Exercises: reuse a stored catalog entry with the same name (any case).
  const storedByName = new Map((state?.exercises || []).map((exercise) => [String(exercise.name || "").trim().toLowerCase(), exercise]));
  const exerciseMap = {};
  const newExercises = [];
  parsed.exercises.forEach((exercise) => {
    const existing = storedByName.get(exercise.name.trim().toLowerCase());
    if (existing) exerciseMap[exercise.id] = existing.id;
    else { exerciseMap[exercise.id] = exercise.id; newExercises.push(clone(exercise)); }
  });

  result.counts = Object.fromEntries(["identical", "update", "skippedEdited", "ask", "add", "missingFromFile"].map((key) => [key, result[key].length]));
  result.counts.newExercises = newExercises.length;
  result.protectedIdCount = protectedIds.size;
  result.at = typeof options.now === "string" ? options.now : new Date(options.now ?? Date.now()).toISOString();
  result.unit = parsed.unit || null;
  result.warnings = clone(parsed.warnings || []);
  result.newExercises = newExercises;
  result.exerciseMap = exerciseMap;
  result.parsed = { workouts: clone(parsed.workouts), exercises: clone(parsed.exercises), unit: parsed.unit || null, warnings: clone(parsed.warnings || []) };
  result.basis = bucketSignature(result);
  return result;
}

/**
 * Applies a previewed import. All-or-nothing: returns a new state or throws,
 * and never mutates `state`.
 * @param decisions {[start]: "keep" | "add_as_new"} for asked items; default "keep".
 */
export function applyImport(state, preview, decisions = {}, options = {}) {
  if (!state || typeof state !== "object") throw new TypeError("The current state is required.");
  if (!preview?.parsed || !Array.isArray(preview.parsed.workouts)) throw new TypeError("An import preview is required.");
  // The state may have changed since the preview (a workout finished, an
  // edit). Re-plan and refuse rather than apply stale decisions.
  const plan = planImport(state, preview.parsed, { now: preview.at });
  if (plan.basis !== preview.basis) throw new Error("Your data changed since this preview. Preview the import again.");
  const at = typeof options.now === "string" ? options.now : new Date(options.now ?? Date.now()).toISOString();
  const newId = typeof options.newId === "function" ? options.newId : localNewId;

  const next = clone(state);
  next.workouts = next.workouts || [];
  next.exercises = next.exercises || [];
  next.importAudit = next.importAudit || [];
  const incomingById = new Map(plan.parsed.workouts.map((workout) => [workout.id, workout]));
  const mapExercises = (workout) => ({ ...workout, exercises: workout.exercises.map((entry) => ({ ...entry, exerciseId: plan.exerciseMap[entry.exerciseId] || entry.exerciseId })) });

  const added = [];
  const addWhole = (incoming) => { added.push(mapExercises(clone(incoming))); };
  plan.add.forEach(({ incomingId }) => addWhole(incomingById.get(incomingId)));
  const asked = [];
  plan.ask.forEach((item) => {
    const decision = decisions[item.start] || "keep";
    if (!["keep", "add_as_new"].includes(decision)) throw new Error("Unknown decision for " + item.start);
    asked.push({ start: item.start, reason: item.reason, decision });
    if (decision === "add_as_new") item.incomingIds.forEach((id) => addWhole(incomingById.get(id)));
  });

  const superseded = [];
  const index = new Map(next.workouts.map((workout, position) => [workout.id, position]));
  plan.update.forEach(({ storedId, incomingId }) => {
    const position = index.get(storedId);
    const current = next.workouts[position];
    const incoming = incomingById.get(incomingId);
    superseded.push(clone(current));
    const exercises = current.exercises.map((entry, entryIndex) => {
      const replacement = incoming.exercises[entryIndex];
      const sets = replacement.sets.map((incomingSet, setIndex) => {
        const existing = entry.sets[setIndex];
        return { ...clone(incomingSet), id: existing ? existing.id : newId("s") };
      });
      return { ...entry, note: replacement.note, sets };
    });
    next.workouts[position] = { ...current, note: incoming.note, durationSec: incoming.durationSec, finishedAt: incoming.finishedAt, exercises };
  });

  // Ids already in the state are never reused for added workouts.
  const taken = knownIds(next);
  const freshen = (workout) => {
    if (taken.has(workout.id)) workout.id = newId("w");
    workout.exercises.forEach((entry) => {
      if (taken.has(entry.id)) entry.id = newId("we");
      entry.sets.forEach((set) => { if (taken.has(set.id)) set.id = newId("s"); });
    });
    return workout;
  };
  next.workouts = [...next.workouts, ...added.map(freshen)].sort(compareWorkouts);

  const usedNew = new Set(added.flatMap((workout) => workout.exercises.map((entry) => entry.exerciseId)));
  const storedExerciseIds = new Set(next.exercises.map((exercise) => exercise.id));
  plan.newExercises.forEach((exercise) => {
    if (usedNew.has(exercise.id) && !storedExerciseIds.has(exercise.id)) next.exercises.push(clone(exercise));
  });

  next.importAudit.push({
    at,
    version: RECONCILIATION_VERSION,
    added: added.length,
    updated: plan.update.length,
    skipped: plan.identical.length + plan.skippedEdited.length,
    asked: asked.length,
    kept: plan.missingFromFile.length,
    decisions: asked,
    skippedEdited: plan.skippedEdited.map(({ start, storedId, reasons }) => ({ start, storedId, reasons })),
    missingFromFile: plan.missingFromFile.map(({ start, storedId }) => ({ start, storedId })),
    superseded
  });

  // Invariants: nothing stored is deleted, coach references still resolve,
  // and every workout points at a catalog exercise.
  const nextIds = new Set(next.workouts.map((workout) => workout.id));
  if ((state.workouts || []).some((workout) => !nextIds.has(workout.id))) throw new Error("An import may not delete a stored workout; nothing was changed.");
  const before = coachReferencedIds(state);
  const after = knownIds(next);
  const lost = [...before].filter((id) => !after.has(id));
  if (lost.length) throw new Error(`The import would orphan ${lost.length} coach-referenced id(s); nothing was changed.`);
  const catalogIds = new Set(next.exercises.map((exercise) => exercise.id));
  if (next.workouts.some((workout) => (workout.exercises || []).some((entry) => !catalogIds.has(entry.exerciseId)))) {
    throw new Error("An imported workout refers to an unknown exercise; nothing was changed.");
  }
  if (typeof options.validate === "function") {
    const verdict = options.validate(next);
    if (verdict && verdict.ok === false) throw new Error("The imported data did not validate: " + (verdict.errors || []).slice(0, 3).join("; "));
  }
  return next;
}

// ---------------------------------------------------------------------------
// Templates

function addDays(isoDate, days) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function localToday() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * One proposed template per workout name, from the newest workout of that
 * name done within `days` before `today` (a non-deload one when there is
 * one). Names that already have a template are skipped. The user confirms.
 */
export function inferTemplates(state, options = {}) {
  const days = Number.isFinite(Number(options.days)) ? Number(options.days) : 120;
  const today = typeof options.today === "string" ? options.today : localToday();
  const nowIso = typeof options.now === "string" ? options.now : new Date().toISOString();
  const newId = typeof options.newId === "function" ? options.newId : localNewId;
  const from = addDays(today, -days);
  const existing = new Set((state?.templates || []).map((template) => String(template.name || "").trim().toLowerCase()));
  const byName = new Map();
  (state?.workouts || []).slice().sort(compareWorkouts).forEach((workout) => {
    if (!workout.date || workout.date < from || workout.date > today) return;
    const name = String(workout.name || "").trim();
    if (!name || existing.has(name.toLowerCase())) return;
    const key = name.toLowerCase();
    const list = byName.get(key) || [];
    list.push(workout);
    byName.set(key, list);
  });
  const templates = [];
  byName.forEach((workouts) => {
    const newest = workouts[workouts.length - 1];
    const basis = [...workouts].reverse().find((workout) => !workout.deload && !(workout.exercises || []).every((entry) => entry.deload)) || newest;
    const exercises = (basis.exercises || []).map((entry) => {
      const sets = entry.sets || [];
      return {
        exerciseId: entry.exerciseId,
        warmups: sets.filter((set) => set.type === "W").length,
        sets: sets.filter((set) => set.type === "N" || set.type === "F").length,
        band: null, step: null, tag: entry.tag || "", superset: entry.superset || null, note: ""
      };
    }).filter((exercise) => exercise.sets >= 1);
    if (!exercises.length) return;
    templates.push({ template: { id: newId("t"), name: String(basis.name).trim(), createdAt: nowIso, updatedAt: nowIso, exercises }, date: newest.date });
  });
  // Most recently done first.
  return templates.sort((a, b) => b.date.localeCompare(a.date) || a.template.name.localeCompare(b.template.name)).map((item) => item.template);
}
