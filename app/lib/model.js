// Strong + Coach state model (APP_BUILD_SPEC.md §2, §3.1 "model.js").
// Pure: no DOM, no storage, never mutates its inputs.

export const SCHEMA = "strong-coach-state";
export const VERSION = 1;

export const EQUIPMENT = Object.freeze(["barbell", "dumbbell", "cable", "machine", "bodyweight", "assisted", "other"]);
export const SET_TYPES = Object.freeze(["W", "N", "D", "F"]);
export const PROVENANCE = Object.freeze(["typed", "accepted", "imported"]);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------- ids ----------

let idCounter = 0;
export function newId(prefix = "id") {
  idCounter = (idCounter + 1) % 0x100000;
  let rand = "";
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") rand = globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  } catch (_) { rand = ""; }
  if (!rand) rand = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return `${prefix}_${rand}${idCounter.toString(36)}`;
}

// ---------- dates (plan §4.5, handoff §3.1: local calendar dates, never UTC midnight) ----------

function pad(n) { return String(n).padStart(2, "0"); }

/**
 * Local calendar date (YYYY-MM-DD) of an instant.
 * A value that is already a date-only string is returned unchanged (it is a local date, not an instant).
 * offsetMinutes (minutes east of UTC) makes the result independent of the process zone, for tests and replay.
 */
export function localDate(instant, offsetMinutes) {
  if (typeof instant === "string" && DATE_RE.test(instant)) return instant;
  const t = instant instanceof Date ? instant.getTime() : typeof instant === "number" ? instant : Date.parse(instant);
  if (!Number.isFinite(t)) return null;
  if (typeof offsetMinutes === "number") {
    const d = new Date(t + offsetMinutes * 60000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Day number of a local date string, zone-free (UTC arithmetic on the written date). */
export function dayNumber(date) {
  if (typeof date !== "string" || !DATE_RE.test(date)) return NaN;
  const [y, m, d] = date.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 864e5);
}

export function dateFromDayNumber(n) {
  const d = new Date(n * 864e5);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Whole days from a to b (b - a), both local dates. */
export function daysBetween(a, b) { return dayNumber(b) - dayNumber(a); }

export function addDays(date, n) { return dateFromDayNumber(dayNumber(date) + n); }

/** 0 = Monday ... 6 = Sunday, from the written date. */
export function weekday(date) { return (((dayNumber(date) + 3) % 7) + 7) % 7; }

/** Monday of the local calendar week containing date. */
export function weekStart(date) { return addDays(date, -weekday(date)); }

function instantOf(v) {
  if (typeof v !== "string" || DATE_RE.test(v)) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/** Order by local date, then start instant, then id (spec §2). */
export function compareWorkouts(a, b) {
  const da = a && a.date || "", db = b && b.date || "";
  if (da !== db) return da < db ? -1 : 1;
  const ta = instantOf(a && a.startedAt), tb = instantOf(b && b.startedAt);
  if (ta !== tb) {
    if (ta === null) return -1;
    if (tb === null) return 1;
    return ta - tb;
  }
  const ia = String(a && a.id || ""), ib = String(b && b.id || "");
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

export function sortWorkouts(list) { return list.slice().sort(compareWorkouts); }

// ---------- state ----------

export function emptyState() {
  return {
    schema: SCHEMA, version: VERSION,
    settings: {
      units: "lb", defaultRest: 120, theme: "system", coach: false,
      plates: {
        lb: { bar: 45, have: { "45": true, "35": true, "25": true, "10": true, "5": true, "2.5": true, "1.25": false } },
        kg: { bar: 20, have: { "25": true, "20": true, "15": true, "10": true, "5": true, "2.5": true, "1.25": true } }
      },
      restAlerts: false, reminderDays: 0
    },
    exercises: [], templates: [], workouts: [], rests: {},
    coach: { notices: [], deloadNext: {}, deloadWeekUntil: null },
    importAudit: []
  };
}

export function isWorkingType(type) { return type === "N" || type === "F"; }

export function exerciseById(s, id) {
  if (!s || !Array.isArray(s.exercises)) return null;
  for (const e of s.exercises) if (e.id === id) return e;
  return null;
}

export function normalizeName(name) { return String(name || "").trim().replace(/\s+/g, " ").toLowerCase(); }

/** Adds a custom exercise. Rejects an empty or duplicate name (case-insensitive). */
export function addExercise(s, { name, equipment = "other", movement = null, step = null, band = null, source = "app" } = {}) {
  const clean = String(name || "").trim().replace(/\s+/g, " ");
  if (!clean) return { state: s, exercise: null, error: "Give the exercise a name" };
  const key = normalizeName(clean);
  if (s.exercises.some((e) => normalizeName(e.name) === key)) return { state: s, exercise: null, error: `“${clean}” already exists` };
  if (!EQUIPMENT.includes(equipment)) return { state: s, exercise: null, error: "Unknown equipment" };
  const exercise = { id: newId("ex"), name: clean, equipment, movement: movement === "compound" || movement === "isolation" ? movement : null,
    step: step > 0 ? step : null, band: Array.isArray(band) ? band.slice(0, 2) : null, custom: source === "app", source, archived: false };
  return { state: { ...s, exercises: [...s.exercises, exercise] }, exercise };
}

// ---------- validation ----------

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNumOrNull = (v) => v === null || (typeof v === "number" && Number.isFinite(v));
const isBand = (b) => b === null || b === undefined || (Array.isArray(b) && b.length === 2 && b.every(Number.isInteger) && b[0] >= 1 && b[0] <= b[1]);

export function validateState(s) {
  const errors = [];
  const err = (path, msg) => errors.push(`${path}: ${msg}`);
  if (!isObj(s)) return { ok: false, errors: ["state: not an object"] };
  if (s.schema !== SCHEMA) err("schema", `expected ${SCHEMA}`);
  if (s.version !== VERSION) err("version", `expected ${VERSION}`);
  const st = s.settings;
  if (!isObj(st)) err("settings", "missing");
  else {
    if (st.units !== "lb" && st.units !== "kg") err("settings.units", "lb or kg");
    if (!(Number.isFinite(st.defaultRest) && st.defaultRest >= 0)) err("settings.defaultRest", "seconds >= 0");
    if (!["system", "light", "dark"].includes(st.theme)) err("settings.theme", "system, light or dark");
    if (typeof st.coach !== "boolean") err("settings.coach", "boolean");
    if (!(st.reminderDays === 0 || (Number.isInteger(st.reminderDays) && st.reminderDays >= 3 && st.reminderDays <= 7))) err("settings.reminderDays", "0 or 3..7");
  }
  const exIds = new Set();
  if (!Array.isArray(s.exercises)) err("exercises", "array");
  else s.exercises.forEach((e, i) => {
    const p = `exercises[${i}]`;
    if (!isObj(e)) return err(p, "object");
    if (typeof e.id !== "string" || !e.id) err(`${p}.id`, "string");
    else if (exIds.has(e.id)) err(`${p}.id`, "duplicate");
    else exIds.add(e.id);
    if (typeof e.name !== "string" || !e.name.trim()) err(`${p}.name`, "required");
    if (!EQUIPMENT.includes(e.equipment)) err(`${p}.equipment`, "unknown");
    if (!(e.movement === null || e.movement === undefined || e.movement === "compound" || e.movement === "isolation")) err(`${p}.movement`, "compound, isolation or null");
    if (!(e.step === null || e.step === undefined || (typeof e.step === "number" && e.step > 0))) err(`${p}.step`, "> 0 or null");
    if (!isBand(e.band)) err(`${p}.band`, "[lo, hi] whole numbers");
  });
  if (!Array.isArray(s.templates)) err("templates", "array");
  else s.templates.forEach((t, i) => {
    const p = `templates[${i}]`;
    if (!isObj(t)) return err(p, "object");
    if (typeof t.id !== "string" || !t.id) err(`${p}.id`, "string");
    if (typeof t.name !== "string" || !t.name.trim()) err(`${p}.name`, "required");
    if (!Array.isArray(t.exercises)) return err(`${p}.exercises`, "array");
    t.exercises.forEach((x, j) => {
      const q = `${p}.exercises[${j}]`;
      if (!exIds.has(x.exerciseId)) err(`${q}.exerciseId`, "unknown exercise");
      if (!(Number.isInteger(x.sets) && x.sets >= 1)) err(`${q}.sets`, "at least 1 working set");
      if (!(Number.isInteger(x.warmups) && x.warmups >= 0)) err(`${q}.warmups`, "whole number");
      if (!isBand(x.band)) err(`${q}.band`, "[lo, hi] whole numbers");
      if (!(x.step === null || x.step === undefined || (typeof x.step === "number" && x.step > 0))) err(`${q}.step`, "> 0 or null");
    });
  });
  const wIds = new Set();
  if (!Array.isArray(s.workouts)) err("workouts", "array");
  else s.workouts.forEach((w, i) => {
    const p = `workouts[${i}]`;
    if (!isObj(w)) return err(p, "object");
    if (typeof w.id !== "string" || !w.id) err(`${p}.id`, "string");
    else if (wIds.has(w.id)) err(`${p}.id`, "duplicate");
    else wIds.add(w.id);
    if (typeof w.date !== "string" || !DATE_RE.test(w.date)) err(`${p}.date`, "YYYY-MM-DD");
    if (w.unit !== "lb" && w.unit !== "kg") err(`${p}.unit`, "lb or kg");
    if (!Array.isArray(w.exercises)) return err(`${p}.exercises`, "array");
    w.exercises.forEach((x, j) => {
      const q = `${p}.exercises[${j}]`;
      if (typeof x.exerciseId !== "string" || !x.exerciseId) err(`${q}.exerciseId`, "string");
      if (!Array.isArray(x.sets)) return err(`${q}.sets`, "array");
      x.sets.forEach((st2, k) => {
        const r = `${q}.sets[${k}]`;
        if (!SET_TYPES.includes(st2.type)) err(`${r}.type`, "W, N, D or F");
        if (!isNumOrNull(st2.load) || (st2.load !== null && st2.load < 0)) err(`${r}.load`, "number >= 0 or null");
        if (!(st2.reps === null || (Number.isInteger(st2.reps) && st2.reps >= 0 && st2.reps <= 999))) err(`${r}.reps`, "whole number 0..999 or null");
        if (!(st2.rpe === null || st2.rpe === undefined || (typeof st2.rpe === "number" && st2.rpe >= 1 && st2.rpe <= 10))) err(`${r}.rpe`, "1..10 or null");
        if (st2.provenance !== undefined && !PROVENANCE.includes(st2.provenance)) err(`${r}.provenance`, "typed, accepted or imported");
      });
    });
  });
  if (!isObj(s.rests)) err("rests", "object");
  if (!isObj(s.coach)) err("coach", "object");
  else {
    if (!Array.isArray(s.coach.notices)) err("coach.notices", "array");
    if (!isObj(s.coach.deloadNext)) err("coach.deloadNext", "object");
    if (!(s.coach.deloadWeekUntil === null || (typeof s.coach.deloadWeekUntil === "string" && DATE_RE.test(s.coach.deloadWeekUntil)))) err("coach.deloadWeekUntil", "null or YYYY-MM-DD");
  }
  if (!Array.isArray(s.importAudit)) err("importAudit", "array");
  return { ok: errors.length === 0, errors };
}
