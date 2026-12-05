// Strong + Coach: coach preview (plan §2.1-2.5, handoff §3.1-3.5, D-033).
// Pure and advisory. Callers (commands.js) wrap every call and fall back to last time's numbers,
// so nothing here can block logging. Never mutates its inputs.
//
// Built here: §2.1 terms, §2.2 plan table, §2.3 add weight, §2.4 re-anchoring with "Check this entry",
// §2.5 statuses (no context check), D-033 deload prescriptions and the two deload suggestions, the
// light-week reminder, "Stalled: push the load", and the coach pick (recommendTemplate).
// Deferred to M3/M4 and not built: set notices, off-day, context check, experiments, volume notices,
// recovery week, ratings and the 4-weekly review.

import { addDays, daysBetween, exerciseById, isWorkingType, localDate, normalizeName, weekStart, weekday } from "./model.js";
import { appearances, exposures, lastTime, sortedWorkouts } from "./history.js";

/** "1 set", "3 sets". */
const pl = (n, w) => n + " " + w + (Number(n) === 1 ? "" : "s");

// ---------- frozen parameter table (handoff §3.5) ----------
// Labels: A = starting value fixed by the replay gates; P = personal parameter computed from his history at
// Start and frozen into the draft; ASSUMPTION = policy value not yet checked against his data (D-033, prototype).

function deepFreeze(o) { Object.values(o).forEach((v) => { if (v && typeof v === "object") deepFreeze(v); }); return Object.freeze(o); }

export const PARAMS = deepFreeze({
  version: "strong-coach-preview/0.1.0",
  regimeLoadPct: 0.20,            // A  regime ends when set-1 load moves more than 20%
  regimeRepsDelta: 5,             // A  ... or set-1 reps move 5 or more
  regimeRepsLoadPct: 0.10,        // A  ... with load moving 10% or more
  breakGapDays: 7,                // A  a gap of 7+ days in all training is a break
  returnLiftDays: 21,             // A  more than 21 days without the lift makes a return exposure
  comparableMaxAgeDays: 14,       // A  last time at most 14 days old
  orderTolerance: 1,              // A  no more than 1 place later than last time
  routineDayMaxAgeDays: 21,       // A  same-routine-day exposure at most 21 days old
  carryBuckets: [0.05, 0.10, 0.20], // P  bucket edges: <=5%, 5-10%, 10-20%; up and down separately
  carryLiftWindow: 20,            // P  last 20 same-bucket load changes on the lift
  carryMinSamples: 5,             // P  fewer than 5 -> pooled across the resistance type
  carryPooledWindow: 200,         // P  pooled: last 200 for the resistance type; none -> Epley
  epleyDivisor: 30,               // P  Epley fallback e1RM = load x (1 + reps / 30)
  relDropWindow: 10,              // P  relativeDrop: last 10 exposures at the same load
  relDropDefault: 0.9,            // ASSUMPTION  no samples at all (prototype value)
  raiseRepsWindow: 10,            // P  set-1 reps before each of the last 10 raises
  raiseRepsMinRaises: 3,          // P  fewer than 3 raises -> top of the set-1 band
  bandLowPct: 0.20,               // P  set-1 band: 20th percentile
  bandHighPct: 0.80,              // P  ... to 80th percentile
  bandWindow: 12,                 // P  over the regime's last 12 exposures
  bandMinExposures: 4,            // P  fewer than 4 -> template range
  checkBandK: 3,                  // P  notice band = centre +/- 3 x max(spread, 1 rep, 15% of expected)
  checkBandMinReps: 1,            // P
  checkBandMinPct: 0.15,          // P
  checkBandMinSamples: 8,         // P  at least 8 samples
  checkBandWindow: 30,            // P  last 30
  checkFallbackReps: 8,           // ASSUMPTION  without a band: "Check this entry" above expected + 8 (prototype)
  addWeightMaxStepPct: 0.10,      // A  add-weight step at most 10% of the load
  reanchorEnabled: true,          // A  ships only if G3 passes on unseen data (plan §2.4); preview default on
  reanchorFraction: 0.5,          // A  half the deviation
  reanchorCap: 3,                 // A  moved at most 3 reps either way; halves round up
  statusHoldingFrom: 3,           // A  Progressing < 3, Holding 3-5
  statusStalledFrom: 6,           // A  Stalled >= 6 exposures since a progress event
  lightWeekWeeks: 10,             // A  light-week reminder after 10 weeks since the last break
  lightWeekQuietDays: 21,         // A  never within 21 days after a break
  homeNoticeBudget: 3,            // A  at most 3 notices on home
  deloadKeepFraction: 0.5,        // ASSUMPTION (D-033)  keep about half the working sets, rounded up
  deloadCompoundRepsShort: 3,     // ASSUMPTION (D-033)  compound: same load, about 3 reps short
  deloadIsolationLoadFactor: 0.9, // ASSUMPTION (D-033)  isolation: about 10% lighter, rounded down to the step
  deloadIsolationRepsShort: 2,    // ASSUMPTION (D-033)  ... about 2 reps short
  deloadBodyweightRepsShort: 3,   // ASSUMPTION (D-033)  bodyweight: about 3 reps short
  reactiveDeloadStalledFrom: 6,   // ASSUMPTION (D-033)  6+ sessions without a new best
  reactiveDeloadBelowCount: 2,    // ASSUMPTION (D-033)  ... and the last 2 below that best on set 1
  deloadWeekDays: 7,              // ASSUMPTION (D-033)  a planned deload covers the next 7 days
  pickWeekdayWindowDays: 28,      // ASSUMPTION (prototype)  weekday signal over the last 4 weeks
  defaultStep: {                  // ASSUMPTION  load step when neither template nor exercise sets one
    lb: { barbell: 5, dumbbell: 5, cable: 5, machine: 10, other: 5, bodyweight: 0, assisted: 0 },
    kg: { barbell: 2.5, dumbbell: 2, cable: 2.5, machine: 5, other: 2.5, bodyweight: 0, assisted: 0 }
  }
});

// ---------- small helpers ----------

const roundHalfUp = (x) => Math.round(x); // Math.round rounds halves up, the measured variant (handoff §3.1)
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function percentile(arr, p) {
  const s = arr.slice().sort((a, b) => a - b);
  if (!s.length) return null;
  const pos = (s.length - 1) * p, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
const fmt = (n) => (Math.round(n * 100) / 100).toString();
const ordinal = (n) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const isBodyweightEquipment = (eq) => eq === "bodyweight" || eq === "assisted";
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

// ---------- movement type (D-033) ----------
// Source of truth: research_database/exports/json/exercise_database.json, field `movement_pattern`, keyed by
// `exercise_name` and every `exercise_aliases` entry (62 exercises, 146 names; snapshot taken 2026-12-04).
// Names are normalized: lower case, every run of non-alphanumerics replaced by one space.
const CATALOG_PATTERNS = Object.freeze({"45 degree back extension":"hinge","45 degree leg press":"squat","ab rollout":"anti_extension","ab wheel":"anti_extension","ab wheel rollout":"anti_extension","abductor machine":"hip_abduction","adductor machine":"hip_adduction","back squat":"squat","barbell bench press":"horizontal_push","barbell front squat":"squat","barbell good morning":"hinge","barbell hip thrust":"hip_extension","barbell overhead press":"vertical_push","barbell shrug":"scapular_elevation","barbell squat":"squat","bench press":"horizontal_push","bench press barbell":"horizontal_push","bent knee calf raise":"plantar_flexion","bicep curl cable":"elbow_flexion","bicep curls light cable":"elbow_flexion","bulgarian split squat":"lunge","cable anti rotation press":"anti_rotation","cable chest fly":"horizontal_push","cable chop":"trunk_rotation","cable crunch":"spinal_flexion","cable curl":"elbow_flexion","cable fly":"horizontal_push","cable hip abduction":"hip_abduction","cable lateral raise":"shoulder_abduction","cable pulldown":"vertical_pull","cable rear delt fly":"shoulder_horizontal_abduction","cable reverse fly":"shoulder_horizontal_abduction","cable row":"horizontal_pull","cable triceps pushdown":"elbow_extension","cable wood chop":"trunk_rotation","cable woodchop":"trunk_rotation","calf press":"plantar_flexion","calf press on seated leg press":"plantar_flexion","camber bar bench press":"horizontal_push","cambered bar bench":"horizontal_push","cambered barbell bench press":"horizontal_push","cambered bench press":"horizontal_push","chest supported dumbbell row":"horizontal_pull","chest supported row":"horizontal_pull","chin up":"vertical_pull","chinup":"vertical_pull","close grip bench":"horizontal_push","close grip bench press":"horizontal_push","conventional deadlift":"hinge","db bench press":"horizontal_push","db lateral raise":"shoulder_abduction","db row":"horizontal_pull","db shrug":"scapular_elevation","deadlift":"hinge","dumbbell bench press":"horizontal_push","dumbbell lateral raise":"shoulder_abduction","dumbbell shrug":"scapular_elevation","ez bar preacher curl":"elbow_flexion","farmer s carry":"loaded_carry","farmers walk":"loaded_carry","forearm wrist curl":"wrist_flexion","front squat":"squat","good morning":"hinge","hack squat":"squat","hammer curl":"elbow_flexion","hanging knee raise":"spinal_flexion","hanging leg raise":"spinal_flexion","high to low cable chop":"trunk_rotation","hip abduction machine":"hip_abduction","hip adduction machine":"hip_adduction","hip thrust":"hip_extension","hyperextension":"hinge","incline bench press dumbbell":"horizontal_push","incline curl":"elbow_flexion","incline curl dumbbell":"elbow_flexion","incline db press":"horizontal_push","incline dumbbell curl":"elbow_flexion","incline dumbbell press":"horizontal_push","incline machine press":"horizontal_push","knee extension machine":"knee_extension","kneeling cable crunch":"spinal_flexion","lat pulldown":"vertical_pull","lat pulldown double pulley":"vertical_pull","lateral plank":"anti_rotation","lateral raise cable":"shoulder_abduction","lateral raise machine":"shoulder_abduction","leg extension":"knee_extension","leg extension heavy":"knee_extension","leg extension machine":"knee_extension","leg press":"squat","leg press calf raise":"plantar_flexion","low to high cable fly":"horizontal_push","lying leg curl":"knee_flexion","lying leg curl machine":"knee_flexion","machine chest press":"horizontal_push","machine hack squat":"squat","machine incline press":"horizontal_push","machine lateral raise":"shoulder_abduction","machine shoulder press":"vertical_push","military press":"vertical_push","neck curls back":"neck_extension","neck curls front":"neck_flexion","neck extension":"neck_extension","neck flexion":"neck_flexion","neck harness extension":"neck_extension","neutral grip dumbbell curl":"elbow_flexion","nordic curl":"knee_flexion","nordic hamstring curl":"knee_flexion","one arm cable lateral raise":"shoulder_abduction","one arm cable pulldown":"vertical_pull","one arm dumbbell row":"horizontal_pull","overhead cable triceps extension":"elbow_extension","overhead triceps extension":"elbow_extension","pallof press":"anti_rotation","preacher curl":"elbow_flexion","prone hamstring curl":"knee_flexion","pull up":"vertical_pull","pullup":"vertical_pull","rdl":"hinge","rear delt machine fly":"shoulder_horizontal_abduction","rear foot elevated split squat":"lunge","reverse pec deck":"shoulder_horizontal_abduction","reverse wrist curl":"wrist_extension","romanian deadlift":"hinge","seated cable row":"horizontal_pull","seated calf raise":"plantar_flexion","seated hamstring curl":"knee_flexion","seated leg curl":"knee_flexion","seated leg curl machine":"knee_flexion","selectorized chest press":"horizontal_push","selectorized shoulder press":"vertical_push","shrug":"scapular_elevation","side plank":"anti_rotation","standing cable abduction":"hip_abduction","standing cable curl":"elbow_flexion","standing calf raise":"plantar_flexion","standing calf raise machine":"plantar_flexion","straight knee calf raise":"plantar_flexion","tricep pushdown dongles":"elbow_extension","triceps pressdown":"elbow_extension","triceps pushdown cable straight bar":"elbow_extension","unilateral pulldown":"vertical_pull","upper chest cable fly":"horizontal_push","weighted neck curl":"neck_flexion","wrist curl":"wrist_flexion","wrist extension curl":"wrist_extension"});

// Multi-joint patterns are compound; every other pattern in the database is single-joint (isolation).
const COMPOUND_PATTERNS = new Set(["horizontal_push", "vertical_push", "vertical_pull", "horizontal_pull", "squat", "lunge", "hinge", "hip_extension", "loaded_carry"]);
// Heuristic for names the database does not know (documented in the module header): single-joint keywords.
const ISOLATION_WORDS = /\b(curl|curls|raise|raises|fly|flye|flyes|flies|pec deck|extension|extensions|pushdown|pressdown|kickback|kickbacks|shrug|shrugs|crunch|crunches|face pull|pullover|abduction|adduction|abductor|adductor|wrist|calf|calves|plank)\b/;

const normKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The database pattern for a name, trying the full name and then the name without its "(Equipment)" part. */
export function catalogPattern(name) {
  const full = normKey(name);
  if (CATALOG_PATTERNS[full]) return CATALOG_PATTERNS[full];
  const bare = normKey(String(name || "").replace(/\([^)]*\)/g, " "));
  return CATALOG_PATTERNS[bare] || null;
}

/**
 * Deload type of an exercise: "bodyweight" | "compound" | "isolation".
 * Bodyweight and assisted equipment are always "bodyweight" (the load cannot drop, reps carry the margin).
 * Otherwise exercise.movement, when the user set it, wins; then the research database pattern by name;
 * then the keyword heuristic. A fly is single-joint even though the database files it under horizontal_push.
 */
export function movementOf(exercise) {
  if (!exercise) return "compound";
  if (isBodyweightEquipment(exercise.equipment)) return "bodyweight";
  if (exercise.movement === "compound" || exercise.movement === "isolation") return exercise.movement;
  const name = normKey(exercise.name);
  if (/\b(fly|flye|flyes|flies|pec deck)\b/.test(name)) return "isolation";
  const pattern = catalogPattern(exercise.name);
  if (pattern) return COMPOUND_PATTERNS.has(pattern) ? "compound" : "isolation";
  return ISOLATION_WORDS.test(name) ? "isolation" : "compound";
}

// ---------- per-state analysis cache ----------

const CACHE = new WeakMap();
function cacheFor(state) {
  let c = CACHE.get(state);
  if (!c) { c = { lifts: new Map(), pooled: new Map(), breaks: null }; CACHE.set(state, c); }
  return c;
}

function equipmentOf(state, exerciseId) { const e = exerciseById(state, exerciseId); return e ? e.equipment : "other"; }

/** Template band of a lift: the first template exercise that sets one, else the exercise's own band. */
function templateBand(state, exerciseId) {
  for (const t of state.templates || []) for (const x of t.exercises || []) if (x.exerciseId === exerciseId && Array.isArray(x.band)) return x.band;
  const e = exerciseById(state, exerciseId);
  return e && Array.isArray(e.band) ? e.band : null;
}

export function stepFor(state, exerciseId, { templateStep = null, unit = "lb" } = {}) {
  if (templateStep > 0) return templateStep;
  const e = exerciseById(state, exerciseId);
  if (e && e.step > 0) return e.step;
  const eq = e ? e.equipment : "other";
  return (PARAMS.defaultStep[unit] || PARAMS.defaultStep.lb)[eq] ?? 5;
}

// ---------- breaks and return exposures (§2.1, handoff §3.1) ----------

/**
 * Dates on which a break ends, ascending: the first workout after a gap of 7+ days in all training,
 * and the Monday after any local calendar week that contains a deload-marked session.
 */
export function breakPoints(state) {
  const c = cacheFor(state);
  if (c.breaks) return c.breaks;
  const ws = sortedWorkouts(state), pts = new Set();
  for (let i = 1; i < ws.length; i++) if (daysBetween(ws[i - 1].date, ws[i].date) >= PARAMS.breakGapDays) pts.add(ws[i].date);
  for (const w of ws) if (w.deload) pts.add(addDays(weekStart(w.date), 7));
  c.breaks = [...pts].sort();
  return c.breaks;
}

function returnBetween(points, prevDate, date) {
  if (daysBetween(prevDate, date) > PARAMS.returnLiftDays) return true;
  return points.some((p) => prevDate < p && p <= date);
}

/** Is an exposure of this lift today a return exposure? (break since its last appearance, or > 21 days without it) */
export function isReturnToday(state, exerciseId, today) {
  const apps = appearances(state, exerciseId).filter((a) => a.date <= today);
  if (!apps.length) return false;
  const prev = apps[apps.length - 1];
  const ws = sortedWorkouts(state).filter((w) => w.date <= today);
  const points = breakPoints(state).slice();
  const lastWorkout = ws.length ? ws[ws.length - 1].date : null;
  if (lastWorkout && daysBetween(lastWorkout, today) >= PARAMS.breakGapDays) points.push(today);
  return returnBetween(points, prev.date, today);
}

// ---------- lift analysis: exposures with return flags, regimes, progress events ----------

function regimeBreak(prev, cur) {
  if (prev.unit !== cur.unit) return true;
  const L0 = prev.sets[0].load, L1 = cur.sets[0].load, r0 = prev.sets[0].reps, r1 = cur.sets[0].reps;
  if (!(L0 > 0)) return L1 > 0;
  const pct = Math.abs(L1 - L0) / L0;
  return pct > PARAMS.regimeLoadPct + 1e-12 || (Math.abs(r1 - r0) >= PARAMS.regimeRepsDelta && pct >= PARAMS.regimeRepsLoadPct - 1e-12);
}

function bandFrom(set1Reps, fallback) {
  const xs = set1Reps.slice(-PARAMS.bandWindow);
  if (xs.length >= PARAMS.bandMinExposures) return [roundHalfUp(percentile(xs, PARAMS.bandLowPct)), roundHalfUp(percentile(xs, PARAMS.bandHighPct))];
  return Array.isArray(fallback) ? fallback.slice(0, 2) : null;
}

function analyzeLift(state, exerciseId, paramsOverride) {
  const c = cacheFor(state);
  if (!paramsOverride && c.lifts.has(exerciseId)) return c.lifts.get(exerciseId);
  const points = breakPoints(state);
  const apps = appearances(state, exerciseId);
  const all = [];
  for (let i = 0; i < apps.length; i++) {
    const a = apps[i], prev = apps[i - 1];
    const isReturn = prev ? returnBetween(points, prev.date, a.date) : false;
    if (!a.deload && a.sets.length) all.push({ ...a, isReturn });
  }
  // regimes
  let regime = 0;
  all.forEach((e, i) => { if (i > 0 && regimeBreak(all[i - 1], e)) regime++; e.regime = regime; });
  const tBand = templateBand(state, exerciseId);
  const params = paramsOverride || liftParams(state, exerciseId, all, tBand);
  // progress events (§2.1): each regime keeps one best set 1, starting as the set 1 of its first exposure.
  const events = [];
  let best = null;
  const regimeSet1 = [];
  for (let i = 0; i < all.length; i++) {
    const e = all[i], s1 = e.sets[0];
    if (i === 0 || e.regime !== all[i - 1].regime) {
      best = { load: s1.load, reps: s1.reps, date: e.date, workoutId: e.workoutId, index: i, regime: e.regime, start: true };
      regimeSet1.length = 0;
      e.best = best;
      regimeSet1.push(s1.reps);
      continue;
    }
    const band = bandFrom(regimeSet1, tBand);
    if (!e.isReturn && beats(s1.load, s1.reps, best.load, best.reps, { params, bandLow: band ? band[0] : null })) {
      best = { load: s1.load, reps: s1.reps, date: e.date, workoutId: e.workoutId, index: i, regime: e.regime, start: false };
      events.push(best);
    }
    e.best = best;
    regimeSet1.push(s1.reps);
  }
  const out = { exerciseId, all, events, best, params, templateBand: tBand };
  if (!paramsOverride) c.lifts.set(exerciseId, out);
  return out;
}

// ---------- personal parameters (P) ----------

function bucketOf(pct) {
  const a = Math.abs(pct), b = PARAMS.carryBuckets;
  if (a <= b[0] + 1e-12) return 0;
  if (a <= b[1] + 1e-12) return 1;
  if (a <= b[2] + 1e-12) return 2;
  return null;
}

/** Set-1 load changes inside one regime: {dir, bucket, delta, date}. The later exposure must not be a return. */
function carrySamples(all) {
  const out = [];
  for (let i = 1; i < all.length; i++) {
    const p = all[i - 1], e = all[i];
    if (e.regime !== p.regime || e.isReturn) continue;
    const L0 = p.sets[0].load, L1 = e.sets[0].load;
    if (!(L0 > 0) || L1 === L0) continue;
    const b = bucketOf((L1 - L0) / L0);
    if (b === null) continue;
    out.push({ dir: L1 > L0 ? "up" : "down", bucket: b, delta: e.sets[0].reps - p.sets[0].reps, date: e.date });
  }
  return out;
}

function rawLift(state, exerciseId) {
  // Exposures with return flags and regimes only, without params (used for pooling, avoids recursion).
  const points = breakPoints(state);
  const apps = appearances(state, exerciseId), all = [];
  for (let i = 0; i < apps.length; i++) {
    const a = apps[i], prev = apps[i - 1];
    if (!a.deload && a.sets.length) all.push({ ...a, isReturn: prev ? returnBetween(points, prev.date, a.date) : false });
  }
  let regime = 0;
  all.forEach((e, i) => { if (i > 0 && regimeBreak(all[i - 1], e)) regime++; e.regime = regime; });
  return all;
}

function pooledFor(state, equipment) {
  const c = cacheFor(state);
  if (c.pooled.has(equipment)) return c.pooled.get(equipment);
  const samples = [], ratios = [];
  const ids = new Set();
  for (const w of sortedWorkouts(state)) for (const x of w.exercises || []) if (x.exerciseId && equipmentOf(state, x.exerciseId) === equipment) ids.add(x.exerciseId);
  for (const id of ids) {
    const all = rawLift(state, id);
    samples.push(...carrySamples(all));
    for (const e of all.slice(-PARAMS.relDropWindow)) if (!e.isReturn) for (let k = 1; k < e.sets.length; k++) if (e.sets[k].load === e.sets[k - 1].load && e.sets[k - 1].reps > 0) ratios.push(e.sets[k].reps / e.sets[k - 1].reps);
  }
  samples.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const out = { samples, ratios };
  c.pooled.set(equipment, out);
  return out;
}

function liftParams(state, exerciseId, all, tBand) {
  const equipment = equipmentOf(state, exerciseId);
  const own = carrySamples(all);
  let pooled = null;
  const carry = { up: [], down: [] };
  for (const dir of ["up", "down"]) for (let b = 0; b < 3; b++) {
    const mine = own.filter((s) => s.dir === dir && s.bucket === b).slice(-PARAMS.carryLiftWindow).map((s) => s.delta);
    if (mine.length >= PARAMS.carryMinSamples) { carry[dir].push({ value: median(mine), n: mine.length, source: "lift" }); continue; }
    pooled = pooled || pooledFor(state, equipment);
    const ps = pooled.samples.filter((s) => s.dir === dir && s.bucket === b).slice(-PARAMS.carryPooledWindow).map((s) => s.delta);
    carry[dir].push(ps.length ? { value: median(ps), n: ps.length, source: "pooled" } : { value: null, n: 0, source: "epley" });
  }
  // relativeDrop per position (k >= 1), same load, last 10 non-return exposures; fallback pooled, then default.
  const recent = all.filter((e) => !e.isReturn).slice(-PARAMS.relDropWindow);
  const byPos = {};
  for (const e of recent) for (let k = 1; k < e.sets.length; k++) if (e.sets[k].load === e.sets[k - 1].load && e.sets[k - 1].reps > 0) (byPos[k] = byPos[k] || []).push(e.sets[k].reps / e.sets[k - 1].reps);
  const relDrop = {};
  Object.keys(byPos).forEach((k) => { relDrop[k] = median(byPos[k]); });
  pooled = pooled || pooledFor(state, equipment);
  const relDropPooled = pooled.ratios.length ? median(pooled.ratios) : PARAMS.relDropDefault;
  // current regime: set-1 band and raiseReps
  const cur = all.length ? all.filter((e) => e.regime === all[all.length - 1].regime) : [];
  const band = bandFrom(cur.map((e) => e.sets[0].reps), tBand);
  const raises = [];
  for (let i = 1; i < all.length; i++) if (all[i].regime === all[i - 1].regime && !all[i].isReturn && all[i].sets[0].load > all[i - 1].sets[0].load) raises.push(all[i - 1].sets[0].reps);
  const lastRaises = raises.slice(-PARAMS.raiseRepsWindow);
  const raiseReps = lastRaises.length >= PARAMS.raiseRepsMinRaises ? roundHalfUp(median(lastRaises)) : band ? band[1] : null;
  // notice band (handoff §3.1, vs_last metric) for "Check this entry": deviation of reps from carry-expected reps.
  const devs = [];
  const partial = { carry };
  for (let i = 1; i < all.length; i++) {
    const p = all[i - 1], e = all[i];
    if (e.regime !== p.regime || e.isReturn || daysBetween(p.date, e.date) > PARAMS.comparableMaxAgeDays) continue;
    const n = Math.min(p.sets.length, e.sets.length);
    for (let k = 0; k < n; k++) {
      const cc = carry_(partial, p.sets[k].load, p.sets[k].reps, e.sets[k].load);
      if (cc) devs.push(e.sets[k].reps - cc.exact);
    }
  }
  const lastDevs = devs.slice(-PARAMS.checkBandWindow);
  let check = null;
  if (lastDevs.length >= PARAMS.checkBandMinSamples) {
    const centre = median(lastDevs);
    const spread = 1.4826 * median(lastDevs.map((d) => Math.abs(d - centre)));
    check = { centre, spread, n: lastDevs.length };
  }
  return { carry, relDrop, relDropPooled, band, raiseReps, check, equipment };
}

/** Personal parameters of a lift at this state (frozen into the draft at Start). */
export function personalParams(state, exerciseId) { return analyzeLift(state, exerciseId).params; }

// ---------- carry, beats, re-anchoring ----------

function carry_(params, fromLoad, fromReps, toLoad) {
  if (fromReps === null || fromReps === undefined) return null;
  if (!(fromLoad > 0) || toLoad === fromLoad || !(toLoad >= 0)) return { exact: fromReps, expected: Math.max(1, roundHalfUp(fromReps)), delta: 0, source: "same" };
  if (!(toLoad > 0)) return null;
  const pct = (toLoad - fromLoad) / fromLoad, b = bucketOf(pct);
  if (b === null) return null; // more than 20%: a new regime, nothing to carry
  const entry = params && params.carry && params.carry[pct > 0 ? "up" : "down"] && params.carry[pct > 0 ? "up" : "down"][b];
  let exact, source;
  if (entry && entry.value !== null && entry.value !== undefined) { exact = fromReps + entry.value; source = entry.source; }
  else { exact = PARAMS.epleyDivisor * ((fromLoad * (1 + fromReps / PARAMS.epleyDivisor)) / toLoad - 1); source = "epley"; }
  return { exact, expected: Math.max(1, roundHalfUp(exact)), delta: exact - fromReps, source };
}

/**
 * Expected reps after a load change (handoff §3.1): {exact, expected, delta, source} or null when the
 * change is over 20% (a new regime). expected = max(1, Math.round(exact)), halves up.
 */
export function carry(params, fromLoad, fromReps, toLoad) { return carry_(params, fromLoad, fromReps, toLoad); }

/** carryDelta for a load change (reps-independent unless it falls back to Epley, which needs fromReps). */
export function carryDelta(params, fromLoad, toLoad, fromReps = 10) { const c = carry_(params, fromLoad, fromReps, toLoad); return c ? c.delta : null; }

/** §2.1 beats: (L, r) beats (L0, r0). */
export function beats(load, reps, load0, reps0, { params = null, bandLow = null } = {}) {
  if (!(load >= load0)) return false;
  const c = carry_(params, load0, reps0, load);
  if (!c) return false;
  if (reps < c.expected) return false;
  if (load > load0 && bandLow !== null && bandLow !== undefined && reps < bandLow) return false;
  return load > load0 || reps > reps0;
}

/** §2.4: shown(k) = max(1, round(expected(k) + clamp((actual(k-1) - expected(k-1)) / 2, -3, +3))). */
export function reanchor(expectedK, actualPrev, expectedPrev) {
  const shift = clamp((actualPrev - expectedPrev) * PARAMS.reanchorFraction, -PARAMS.reanchorCap, PARAMS.reanchorCap);
  return Math.max(1, roundHalfUp(expectedK + shift));
}

/** Smallest set-1 rep count whose carry-expected reps at `to` reach the band floor (§2.3 "survivable jump"). */
export function survivableReps(params, from, to, bandLow) {
  if (!(bandLow >= 1)) return null;
  for (let r = 1; r <= 60; r++) { const c = carry_(params, from, r, to); if (!c) return null; if (c.expected >= bandLow) return r; }
  return null;
}

// ---------- status (§2.5) ----------

export function progressEvents(state, exerciseId) {
  return analyzeLift(state, exerciseId).events.map((e) => ({ workoutId: e.workoutId, date: e.date, load: e.load, reps: e.reps, regime: e.regime }));
}

/** {status: progressing | holding | stalled | new, since, best, observation, ...}. No context check (M4). */
export function liftStatus(state, exerciseId) {
  const a = analyzeLift(state, exerciseId);
  if (!a.all.length) return { status: "new", since: 0, best: null, observation: "No sessions yet", sessions: 0, setOneSince: [], lastTwoBelow: false };
  const last = a.all[a.all.length - 1];
  const reg = a.all.filter((e) => e.regime === last.regime);
  const best = a.best;
  const counted = reg.filter((e, i) => i > 0 && !e.isReturn);
  const after = reg.filter((e) => a.all.indexOf(e) > best.index && !e.isReturn);
  const since = after.length;
  const bestOut = { load: best.load, reps: best.reps, date: best.date, workoutId: best.workoutId };
  const below = (e) => e.sets[0].load < best.load || (e.sets[0].load === best.load && e.sets[0].reps < best.reps);
  const recent = reg.slice(-PARAMS.reactiveDeloadBelowCount);
  const lastTwoBelow = recent.length === PARAMS.reactiveDeloadBelowCount && recent.every((e) => !e.isReturn && a.all.indexOf(e) > best.index && below(e));
  const base = { since, best: bestOut, sessions: reg.length, unit: last.unit, regimeStart: reg[0].date, setOneSince: after.map((e) => ({ load: e.sets[0].load, reps: e.sets[0].reps, date: e.date })), lastTwoBelow, lastSet1: { load: last.sets[0].load, reps: last.sets[0].reps, rpe: last.sets[0].rpe, date: last.date, isReturn: last.isReturn } };
  if (!counted.length) {
    return { ...base, status: "new", observation: a.all.length > reg.length ? "New range: logging a baseline" : "First session logged: next time compares with it" };
  }
  if (since < PARAMS.statusHoldingFrom) return { ...base, status: "progressing", observation: since === 0 ? "Progressing — new best last session" : `Progressing — new best ${since} session${since > 1 ? "s" : ""} ago` };
  if (since < PARAMS.statusStalledFrom) return { ...base, status: "holding", observation: `Holding — no new best in ${pl(since, "session")}` };
  return { ...base, status: "stalled", observation: `No new best in ${pl(since, "session")}` };
}

// ---------- plan at Start (§2.2, §2.3) ----------

function runAtLoad(list, load) {
  // list newest first; the unbroken run of exposures at this set-1 load, in one regime
  const out = [];
  for (const e of list) { if (e.sets[0].load !== load || (out.length && e.regime !== out[0].regime)) break; out.push(e); }
  return out;
}

/**
 * Plan for one exercise at Start.
 * ctx: {templateId, today, position, tag, superset (bool), sets, unit, step, added, substitutedFor, params (override)}
 * Returns {kase, placeholders[], goal, comparable, reasons[], staticReasons[], addWeight, coarse, last, params, ...}.
 */
export function planFor(state, exerciseId, ctx = {}) {
  const today = ctx.today;
  const ex = exerciseById(state, exerciseId) || { id: exerciseId, name: "", equipment: "other" };
  const unit = ctx.unit || (state.settings && state.settings.units) || "lb";
  const bodyweight = isBodyweightEquipment(ex.equipment);
  const analysis = analyzeLift(state, exerciseId);
  const params = ctx.params ? { ...analysis.params, ...ctx.params } : analysis.params;
  const step = stepFor(state, exerciseId, { templateStep: ctx.step, unit });
  const lt = lastTime(state, exerciseId, { templateId: ctx.templateId || null, today, routineDayMaxAgeDays: PARAMS.routineDayMaxAgeDays });
  const movement = movementOf(ex);
  const nSets = ctx.sets > 0 ? ctx.sets : lt ? lt.sets.length : 1;
  const base = { exerciseId, unit, step, movement, bodyweight, equipment: ex.equipment, params, band: params.band || null };
  if (!lt) {
    const placeholders = Array.from({ length: nSets }, () => ({ slot: null, load: null, reps: null }));
    return { ...base, kase: "baseline", last: null, comparable: false, staticReasons: ["No earlier sessions to compare."], reasons: ["No earlier sessions to compare."],
      placeholders, goal: { type: "baseline", n: null, text: "Baseline: no earlier sessions to compare" }, addWeight: null, coarse: null };
  }
  const last = { workoutId: lt.workoutId, date: lt.date, pos: lt.position, tag: lt.tag, superset: lt.superset, unit: lt.unit, note: lt.note,
    sets: lt.sets.map((s) => ({ load: s.load, reps: s.reps, rpe: s.rpe })), warm: lt.warm.map((s) => ({ load: s.load, reps: s.reps })), ageDays: lt.ageDays };
  if (lt.unit !== unit) {
    const reason = `Last time was logged in ${lt.unit}.`;
    return { ...base, kase: "baseline", last, comparable: false, staticReasons: [reason], reasons: [reason],
      placeholders: Array.from({ length: nSets }, () => ({ slot: null, load: null, reps: null })),
      goal: { type: "baseline", n: null, text: "Baseline: no earlier sessions to compare" }, addWeight: null, coarse: null };
  }
  const staticReasons = [];
  if (ctx.added) staticReasons.push(ctx.substitutedFor ? `Swapped in for ${ctx.substitutedFor}, so no new target.` : "Added today, so no new target.");
  const ret = today ? isReturnToday(state, exerciseId, today) : false;
  if (ret) staticReasons.push(lt.ageDays > PARAMS.returnLiftDays ? `Back after ${lt.ageDays} days, so no new target today.` : "First session after a break, so no new target today.");
  else if (lt.ageDays !== null && lt.ageDays > PARAMS.comparableMaxAgeDays) staticReasons.push(`Last time was ${lt.ageDays} days ago, so not compared.`);
  if ((ctx.tag || "") !== (lt.tag || "")) staticReasons.push(ctx.tag ? `Equipment tag is now “${ctx.tag}”, so not compared with last time.` : "Equipment tag was removed, so not compared with last time.");
  const dynamic = dynamicReasons({ pos: ctx.position ?? 0, superset: !!ctx.superset }, last);
  const reasons = staticReasons.concat(dynamic);
  const kase = staticReasons.length ? "match" : "beat";
  const comparable = reasons.length === 0;
  // placeholders: slotted rows take last time's numbers; added positions use relativeDrop (unscored)
  const placeholders = [];
  for (let i = 0; i < nSets; i++) {
    if (last.sets[i]) { placeholders.push({ slot: i, load: last.sets[i].load, reps: last.sets[i].reps }); continue; }
    const prev = placeholders[i - 1];
    const ratio = params.relDrop && params.relDrop[i] !== undefined ? params.relDrop[i] : params.relDropPooled ?? PARAMS.relDropDefault;
    placeholders.push({ slot: null, load: prev ? prev.load : null, reps: prev && prev.reps !== null ? Math.max(1, roundHalfUp(prev.reps * ratio)) : null });
  }
  const held = placeholders.filter((p) => p.slot !== null);
  let goal;
  if (!comparable || held.length < last.sets.length) {
    goal = { type: "match", n: null, text: "Match last time", sub: reasons[0] || `${held.length} set${held.length === 1 ? "" : "s"} planned, ${last.sets.length} last time.` };
  } else {
    const n = held.reduce((a, p) => a + last.sets[p.slot].reps, 0) + 1;
    goal = { type: "beat", n, text: `Beat last time: ${n} total reps` };
  }
  // add weight (§2.3)
  let addWeight = null, coarse = null;
  const from = last.sets[0].load;
  if (!bodyweight && from > 0 && step > 0) {
    const to = from + step;
    if (step / from > PARAMS.addWeightMaxStepPct + 1e-12) {
      const floor = params.band ? params.band[0] : null;
      const n = survivableReps(params, from, to, floor);
      coarse = { from, to, step, pct: step / from, reps: n, text: n ? `Jump to ${fmt(to)} when set 1 reaches ${n}` : null };
    } else if (comparable) {
      addWeight = addWeightOffer(state, exerciseId, analysis, last, params, from, to, step, ex.equipment);
    }
  }
  return { ...base, kase, last, comparable, staticReasons, reasons, placeholders, goal, addWeight, coarse, returnExposure: ret };
}

function addWeightOffer(state, exerciseId, analysis, last, params, from, to, step, equipment) {
  if (last.sets[0].rpe === 10) return null;
  const list = analysis.all.slice().reverse(); // newest first, non-deload
  if (!list.length || list[0].workoutId !== last.workoutId) {
    // last time is a routine-day pick, not the newest exposure: judge the run from that exposure
    const i = list.findIndex((e) => e.workoutId === last.workoutId);
    if (i < 0) return null;
    list.splice(0, i);
  }
  const run = runAtLoad(list, from);
  if (run.some((e) => e.coach && e.coach.addWeight)) return null; // once per unbroken run at this load
  const lastE = list[0], prevE = list[1] && list[1].regime === lastE.regime ? list[1] : null;
  let rule = null, why = "";
  if (prevE && lastE.sets[0].load > prevE.sets[0].load && lastE.sets[0].reps >= prevE.sets[0].reps - 1) {
    rule = "R1";
    why = `Last time you moved up from ${fmt(prevE.sets[0].load)} to ${fmt(lastE.sets[0].load)} and kept your reps (${prevE.sets[0].reps} → ${lastE.sets[0].reps} on set 1).`;
  } else if (params.raiseReps && lastE.sets[0].reps >= params.raiseReps && !run.slice(1).some((e) => e.sets[0].reps >= params.raiseReps)) {
    rule = "R2";
    why = `Set 1 reached ${lastE.sets[0].reps} at ${fmt(from)}, the rep count you usually raise from (${params.raiseReps}).`;
  }
  if (!rule) return null;
  const c1 = carry_(params, from, last.sets[0].reps, to);
  if (!c1) return null;
  return { from, to, step, pct: step / from, rule, why, perSide: equipment === "barbell" ? step / 2 : null,
    R: Math.max(1, c1.expected - 1), text: `Add weight: ${fmt(from)} → ${fmt(to)}${equipment === "barbell" ? `, +${fmt(step / 2)} a side` : ""}` };
}

function dynamicReasons({ pos, superset }, last) {
  const out = [];
  if (!last) return out;
  if (pos - last.pos > PARAMS.orderTolerance) out.push(`Now ${ordinal(pos + 1)}, ${pos - last.pos} places later than last time (${ordinal(last.pos + 1)}), so not compared.`);
  if (!!superset !== !!last.superset) out.push(superset ? "Now in a superset, so not compared with last time." : "No longer in a superset, so not compared with last time.");
  return out;
}

// ---------- deloads (D-033) ----------

const DELOAD_HOW = {
  compound: "Same weight, stop about 3 reps short. Keeping the weight keeps your strength; the fewer sets do the recovering.",
  isolation: "About 10% lighter, stop about 2 reps short. Easier on elbows and shoulders, and there is little strength to lose.",
  bodyweight: "Same bodyweight, stop about 3 reps short."
};

/** D-033: {type, keep, n, loadFactor, repsShort, how}. keep = about half the working sets, rounded up (min 1). */
export function deloadPlanFor(exercise, nWorking) {
  const type = exercise && (exercise.type === "compound" || exercise.type === "isolation" || exercise.type === "bodyweight") ? exercise.type : movementOf(exercise);
  const n = Math.max(0, nWorking | 0);
  const keep = Math.max(1, Math.ceil(n * PARAMS.deloadKeepFraction));
  if (type === "bodyweight") return { type, keep, n, loadFactor: 1, repsShort: PARAMS.deloadBodyweightRepsShort, how: DELOAD_HOW.bodyweight };
  if (type === "isolation") return { type, keep, n, loadFactor: PARAMS.deloadIsolationLoadFactor, repsShort: PARAMS.deloadIsolationRepsShort, how: DELOAD_HOW.isolation };
  return { type: "compound", keep, n, loadFactor: 1, repsShort: PARAMS.deloadCompoundRepsShort, how: DELOAD_HOW.compound };
}

/**
 * D-033 target for one kept set: aim at set 1's reps (when the row is at set 1's load) minus the margin; isolation
 * lifts drop about 10%, rounded down to the load step, with reps carried to the lighter load first.
 * rowBase / set1Base: {load, reps} from last time. opts: {step, params}. Returns {load, reps} or null.
 */
export function deloadTarget(plan, rowBase, set1Base, { step = 0, params = null } = {}) {
  let b = rowBase;
  if (set1Base && set1Base.reps !== null && set1Base.reps !== undefined && b && b.load === set1Base.load) b = set1Base;
  if (!b || b.reps === null || b.reps === undefined) return null;
  let load = b.load, reps = b.reps;
  if (plan.loadFactor < 1 && load > 0 && step > 0) {
    const nw = Math.floor(Math.round((load * plan.loadFactor / step) * 1e6) / 1e6) * step;
    const lighter = Math.round(nw * 1e6) / 1e6;
    if (lighter > 0 && lighter < load) {
      const c = carry_(params, load, reps, lighter);
      reps = c ? c.expected : reps;
      load = lighter;
    }
  }
  return { load, reps: Math.max(1, reps - plan.repsShort) };
}

// ---------- in-workout derivation (§2.4, §2.9, handoff §3.3) ----------

const isWork = (r) => isWorkingType(r.type);
const untouched = (r) => !r.done && r.load === "" && r.reps === "";
const typedLoad = (r) => (r.load === "" || r.load === null || r.load === undefined ? null : Number(r.load));

function posOf(draft, ex) {
  let n = 0;
  for (const e of draft.exercises) { if (e.swappedTo) continue; if (e === ex || e.id === ex.id) return n; n++; }
  return -1;
}

/** Live comparability inputs of a draft exercise; frozen once a working set is completed (§3.3 Reorder). */
export function liveContext(draft, ex) {
  if (ex.lock) return ex.lock;
  const last = ex.plan && ex.plan.last;
  return { reasons: dynamicReasons({ pos: posOf(draft, ex), superset: !!ex.superset }, last) };
}

function expectedOf(ex, row, load) {
  const plan = ex.plan, last = plan && plan.last;
  if (row.slot === null || row.slot === undefined || !last || !last.sets[row.slot]) return null;
  const l = last.sets[row.slot];
  return carry_(plan.params, l.load, l.reps, plan.bodyweight ? l.load : load);
}

function rowLoad(row) {
  const t = typedLoad(row);
  if (t !== null && Number.isFinite(t)) return t;
  if (row.issued && row.issued.load !== null && row.issued.load !== undefined) return row.issued.load;
  return row.prev ? row.prev.load : null;
}

function upperOf(params, expected) {
  if (params && params.check) {
    const hw = PARAMS.checkBandK * Math.max(params.check.spread, PARAMS.checkBandMinReps, PARAMS.checkBandMinPct * expected);
    return expected + params.check.centre + hw;
  }
  return expected + PARAMS.checkFallbackReps;
}

function overrideById(ex, id) { return (ex.overrides || []).find((o) => o.id === id) || null; }

/**
 * Derived view of one draft exercise. Depends only on stored facts: last-time rows and frozen params (ex.plan),
 * each row's slot, issued target and typed or completed values, completion order within the exercise, and overrides.
 */
export function deriveExercise(draft, ex) {
  const plan = ex.plan || { kase: "baseline", last: null, params: null };
  const coachOn = !!draft.coachOn;
  const last = plan.last;
  const work = ex.rows.filter(isWork);
  const deload = !!ex.deload;
  const live = liveContext(draft, ex);
  const loadOv = (ex.overrides || []).find((o) => o.kind === "loadChange") || null;
  const awOv = (ex.overrides || []).find((o) => o.kind === "addWeight") || null;
  const reasons = (plan.staticReasons || []).concat(live.reasons || []);
  const comparable = plan.kase === "beat" && !(live.reasons || []).length && !deload && !(loadOv && loadOv.range);
  // re-anchoring source: the most recently completed slotted working row
  let lastDone = null;
  for (const r of ex.rows) if (isWork(r) && r.slot !== null && r.slot !== undefined && r.done && (!lastDone || r.ordinal > lastDone.ordinal)) lastDone = r;
  const rowsOut = [];
  const dplan = deload ? deloadPlanFor({ type: plan.movement, equipment: plan.equipment }, work.length) : null;
  const set1 = work[0] || null;
  let anchorTarget = null, anchorFrom = null, anchorReps = null;
  if (coachOn && !deload && PARAMS.reanchorEnabled && plan.kase !== "baseline" && lastDone) {
    const lastExp = expectedOf(ex, lastDone, Number(lastDone.load));
    const flagged = !lastDone.checkOk && lastExp && Number(lastDone.reps) > upperOf(plan.params, lastExp.expected);
    if (lastExp && !flagged) {
      const idx = ex.rows.indexOf(lastDone);
      for (let i = idx + 1; i < ex.rows.length; i++) { const r = ex.rows[i]; if (isWork(r) && r.slot !== null && r.slot !== undefined && untouched(r)) { anchorTarget = r; break; } }
      if (anchorTarget && anchorTarget.issued && anchorTarget.issued.reps !== null) {
        const e = expectedOf(ex, anchorTarget, anchorTarget.issued.load);
        const expK = e ? e.expected : anchorTarget.issued.reps;
        anchorReps = reanchor(expK, Number(lastDone.reps), lastExp.expected);
        anchorFrom = lastDone.id;
      }
    }
  }
  let wn = 0, totalA = 0, totalE = 0;
  for (const row of ex.rows) {
    const working = isWork(row);
    if (working) wn++;
    const out = { id: row.id, number: working ? wn : null, type: row.type, slot: row.slot ?? null, placeholder: null, moved: false, expected: null, check: false, optional: false, unscored: !!row.unscored, anchoredFrom: null, note: null };
    const base = row.prev || row.issued || null;
    let ph = null;
    if (deload && working) {
      const t = deloadTarget(dplan, row.prev || row.issued, set1 ? set1.prev || set1.issued : null, { step: plan.step, params: plan.params });
      ph = t;
      out.optional = work.indexOf(row) >= dplan.keep;
    } else if (!coachOn) {
      const ov = row.ov ? overrideById(ex, row.ov) : null;
      ph = ov && ov.tapped ? row.issued : row.slot !== null && row.slot !== undefined ? row.prev || row.issued : row.issued || row.prev;
    } else if (working && row.slot !== null && row.slot !== undefined && row.issued) {
      ph = { load: row.issued.load, reps: row.issued.reps };
      const tl = typedLoad(row);
      if (tl !== null && Number.isFinite(tl) && tl !== row.issued.load && !plan.bodyweight) {
        const e = expectedOf(ex, row, tl);
        ph = { load: tl, reps: e ? e.expected : null };
      } else if (row === anchorTarget && anchorReps !== null) {
        ph = { load: row.issued.load, reps: anchorReps };
        out.anchoredFrom = anchorFrom;
      }
    } else {
      ph = row.issued || row.prev || null;
    }
    out.placeholder = ph ? { load: ph.load ?? null, reps: ph.reps ?? null } : null;
    out.moved = !!((coachOn || deload) && ph && base && (ph.load !== base.load || ph.reps !== base.reps));
    if (working && row.slot !== null && row.slot !== undefined && !deload) {
      const e = expectedOf(ex, row, row.done ? Number(row.load) : rowLoad(row));
      out.expected = e ? e.expected : null;
      out.expectedExact = e ? e.exact : null;
      if (row.done && e) {
        totalA += Number(row.reps); totalE += e.expected;
        if (coachOn && !row.checkOk && Number(row.reps) > upperOf(plan.params, e.expected)) out.check = true;
      }
    }
    if (row.unscored) out.note = "not compared: added after you started";
    rowsOut.push(out);
  }
  // goal (§2.2)
  let goal = null;
  const held = work.filter((r) => r.slot !== null && r.slot !== undefined);
  if (deload) {
    goal = { type: "none", n: null, text: `Deload · ${dplan.type}: ${dplan.keep} of ${pl(dplan.n, "set")}`, sub: `${dplan.how} Kept out of records.` };
  } else if (coachOn) {
    if (plan.kase === "baseline") {
      goal = { type: "baseline", n: null, text: "Baseline: no earlier sessions to compare", sub: (plan.staticReasons || [])[0] || "" };
    } else if (loadOv) {
      goal = loadOv.range
        ? { type: "baseline", n: null, text: "New range: logging a baseline", sub: `At ${fmt(loadOv.to)} the change from ${fmt(last.sets[0].load)} is too large to compare.`, undo: loadOv.id }
        : { type: "load", n: set1 && set1.issued ? set1.issued.reps : null, text: `At ${fmt(loadOv.to)}: about ${set1 && set1.issued ? set1.issued.reps : "?"} reps on set 1`, sub: `The other sets follow ${fmt(loadOv.to)} with their own reps.`, undo: loadOv.id };
    } else if (awOv) {
      goal = { type: "hold", n: awOv.R, text: `Hold the new weight: ${awOv.R} reps on set 1`, sub: `Beat-last-time starts again once ${fmt(awOv.to)} is your normal.`, undo: awOv.id };
    } else if (plan.kase === "match" || (live.reasons || []).length) {
      goal = { type: "match", n: null, text: "Match last time", sub: reasons[0] || "" };
    } else if (!last || held.length < last.sets.length) {
      goal = { type: "match", n: null, text: "Match last time", sub: `${held.length} set${held.length === 1 ? "" : "s"} planned, ${last ? last.sets.length : 0} last time.` };
    } else {
      const n = held.reduce((a, r) => a + last.sets[r.slot].reps, 0) + 1;
      const done = held.filter((r) => r.done);
      goal = { type: "beat", n, text: `Beat last time: ${n} total reps`, progress: done.length ? `${done.reduce((a, r) => a + Number(r.reps), 0)} / ${n}` : null };
    }
  }
  // add-weight line
  let addWeight = null;
  if (coachOn && !deload && plan.addWeight) {
    if (awOv) addWeight = { state: "applied", from: awOv.from, to: awOv.to, R: awOv.R, text: plan.addWeight.text, why: plan.addWeight.why, overrideId: awOv.id, perSide: plan.addWeight.perSide };
    else if (comparable && !loadOv) addWeight = { state: "offered", from: plan.addWeight.from, to: plan.addWeight.to, R: plan.addWeight.R, text: plan.addWeight.text, why: plan.addWeight.why, perSide: plan.addWeight.perSide };
  }
  return {
    id: ex.id, exerciseId: ex.exerciseId, comparable, reasons, goal, addWeight,
    coarse: coachOn && !deload ? plan.coarse || null : null,
    deload: dplan ? { type: dplan.type, keep: dplan.keep, n: dplan.n, how: dplan.how } : null,
    rows: rowsOut, totals: { actual: totalA, expected: totalE }
  };
}

export function deriveDraft(draft) {
  return { id: draft.id, coachOn: !!draft.coachOn, exercises: draft.exercises.map((ex) => deriveExercise(draft, ex)) };
}

/** Issued targets for "Apply add weight": every untouched slotted working row moves to the next load with carry reps. */
export function addWeightIssued(ex) {
  const plan = ex.plan;
  if (!plan || !plan.addWeight || !plan.last) return null;
  const to = plan.addWeight.to, rows = [];
  for (const r of ex.rows) {
    if (!isWork(r) || r.slot === null || r.slot === undefined || !untouched(r)) continue;
    const l = plan.last.sets[r.slot];
    const c = carry_(plan.params, l.load, l.reps, to);
    rows.push({ rowId: r.id, issued: { load: to, reps: c ? c.expected : l.reps } });
  }
  const c1 = carry_(plan.params, plan.last.sets[0].load, plan.last.sets[0].reps, to);
  return { from: plan.addWeight.from, to, R: Math.max(1, (c1 ? c1.expected : plan.last.sets[0].reps) - 1), rows };
}

/**
 * His own load change typed into set 1 before any set is done (§3.3): set 1 and every untouched slotted row follow
 * that load with their own carry reps. Returns null when it does not apply. range: true when the change is over 20%.
 */
export function loadOverride(draft, ex, rowId, value) {
  const plan = ex.plan;
  if (!draft.coachOn || !plan || plan.kase === "baseline" || plan.bodyweight || !plan.last) return null;
  const work = ex.rows.filter(isWork);
  const first = work[0];
  if (!first || first.id !== rowId || first.slot === null || first.slot === undefined) return null;
  if (work.some((r) => r.done)) return null;
  const v = Number(value);
  if (value === "" || !(v > 0) || v === plan.last.sets[first.slot].load) return { clear: true };
  const rows = [];
  let range = false;
  for (const r of ex.rows) {
    if (!isWork(r) || r.slot === null || r.slot === undefined || r.done) continue;
    if (r !== first && !untouched(r)) continue;
    const l = plan.last.sets[r.slot];
    const c = carry_(plan.params, l.load, l.reps, v);
    if (!c) range = true;
    rows.push({ rowId: r.id, issued: { load: v, reps: c ? c.expected : null } });
  }
  return { to: v, range, rows };
}

// ---------- notices on home (plan §2.6 reminder, D-033, "Stalled: push the load") ----------

function templateLifts(state) {
  const out = new Map();
  for (const t of state.templates || []) for (const x of t.exercises || []) if (!out.has(x.exerciseId)) out.set(x.exerciseId, { template: t, tex: x });
  return out;
}

function lastBreakInfo(state, today) {
  const ws = sortedWorkouts(state).filter((w) => w.date <= today);
  if (!ws.length) return null;
  const pts = breakPoints(state).filter((p) => p <= today);
  const lastWorkout = ws[ws.length - 1].date;
  if (daysBetween(lastWorkout, today) >= PARAMS.breakGapDays) pts.push(today);
  const start = pts.length ? pts[pts.length - 1] : ws[0].date;
  const spacings = [];
  for (let i = 1; i < pts.length; i++) spacings.push(Math.round(daysBetween(pts[i - 1], pts[i]) / 7));
  return { start, hadBreak: pts.length > 0, days: daysBetween(start, today), spacings: spacings.filter((s) => s > 0).slice(-3), lastWorkout };
}

function computedNotices(state, today) {
  const out = [];
  const lifts = templateLifts(state);
  const brk = lastBreakInfo(state, today);
  const inBreak = !brk || daysBetween(brk.lastWorkout, today) >= PARAMS.breakGapDays;
  const deloadWeek = state.coach && state.coach.deloadWeekUntil && today <= state.coach.deloadWeekUntil;
  for (const [exerciseId, { template, tex }] of lifts) {
    const ex = exerciseById(state, exerciseId);
    if (!ex) continue;
    const st = liftStatus(state, exerciseId);
    if (st.status !== "stalled" || inBreak) continue;
    // never right after a deload of this lift: its most recent appearance must be a normal exposure
    const apps = appearances(state, exerciseId).filter((a) => a.date <= today);
    if (!apps.length || apps[apps.length - 1].deload) continue;
    const name = ex.name;
    const unit = st.unit || "lb";
    if (st.since >= PARAMS.reactiveDeloadStalledFrom && st.lastTwoBelow && !deloadWeek) {
      const dp = deloadPlanFor(ex, tex.sets);
      const recent = st.setOneSince.slice(-2);
      out.push({
        kind: "deloadLift", key: `deloadLift:${exerciseId}:${st.best.workoutId}`, exerciseId, severity: 2, since: st.since,
        title: `${name}: consider a deload`,
        facts: [["Best set 1", `${fmt(st.best.load)} ${unit} × ${st.best.reps} on ${st.best.date}`], ["Last 2 sessions", `${recent.map((s) => s.reps).join(" then ")} on set 1 at ${fmt(recent[recent.length - 1].load)} ${unit}`],
          ["Apply does", `next ${template.name} starts ${name} as a deload: ${dp.keep} of ${pl(tex.sets, "set")}, ${dp.how.split(".")[0].toLowerCase()}`]],
        body: `No new best in ${st.since} sessions, and the last 2 were below it. Stalls are one of the most common reasons lifters deload. Whether a deload restarts progress has not been tested, and it stays out of your records either way.`,
        tags: [`[data] your last ${st.since} sessions`, "[lit] survey, weak"], applyLabel: "Plan a deload"
      });
      continue;
    }
    if (isBodyweightEquipment(ex.equipment)) continue;
    const load = st.lastSet1.load, step = stepFor(state, exerciseId, { templateStep: tex.step, unit });
    if (!(load > 0) || !(step > 0) || step / load > PARAMS.addWeightMaxStepPct + 1e-12 || st.lastSet1.rpe === 10 || st.lastSet1.isReturn) continue;
    const params = personalParams(state, exerciseId);
    const c = carry_(params, load, st.lastSet1.reps, load + step);
    out.push({
      kind: "pushLoad", key: `pushLoad:${exerciseId}:${st.best.workoutId}`, exerciseId, severity: 2, since: st.since,
      title: `${name}: no new best in ${st.since} sessions`,
      facts: [["Best set 1", `${fmt(st.best.load)} ${unit} × ${st.best.reps} on ${st.best.date}`], ["Set 1 since", `${st.setOneSince.map((s) => s.reps).join(", ")}`],
        ["Next step", `${fmt(load + step)} ${unit} (${(step / load * 100).toFixed(1)}%)`], ["Apply does", `Plan ${fmt(load + step)} next time, about ${c ? c.expected : "?"} reps on set 1`]],
      // General copy only: no figure from any one person’s history ships in the app (Astra final review).
      body: "Adding one small load step is the usual way to restart progress after a stall like this. It is a suggestion; it may not work for every lift.",
      tags: [`[data] your last ${st.since} sessions`, "[conv] common practice"], applyLabel: "Apply", to: load + step
    });
  }
  if (brk && !inBreak) {
    const weeks = Math.floor(brk.days / 7);
    if (weeks >= PARAMS.lightWeekWeeks && (!brk.hadBreak || brk.days >= PARAMS.lightWeekQuietDays)) {
      out.push({
        kind: "lightWeek", key: `lightWeek:${brk.start}`, exerciseId: null, severity: 1, since: weeks,
        title: `${weeks} weeks since a lighter week`,
        facts: [["Your spacing", brk.spacings.length ? `${brk.spacings.join(", ")} weeks` : "no earlier light weeks logged"], ["Apply does", "makes your workouts for the next 7 days deload sessions: about half the sets, each exercise by its type"]],
        body: "Optional. Lifters usually deload every 5–6 weeks for about a week; whether planned deloads help has not been tested. A full week off cost strength in the one trial, so a deload keeps training, just less of it.",
        tags: ["[data] your habit", "[lit] survey; unproven"], applyLabel: "Deload week"
      });
    }
  }
  return out;
}

/**
 * Home notices (at most 3, most severe first, longest stall first). Empty while the coach preview is off.
 * Each carries its stored decision: state open | applied | dismissed (dismissed ones only on the day decided).
 */
export function notices(state, today) {
  if (!state.settings || !state.settings.coach) return [];
  const stored = new Map(((state.coach && state.coach.notices) || []).map((n) => [n.key, n]));
  const list = [];
  for (const n of computedNotices(state, today)) {
    const s = stored.get(n.key);
    if (s && s.consumedAt) continue;
    // decidedAt is an instant: compare its local calendar day with today, not its UTC date.
    if (s && s.state === "dismissed" && s.decidedAt && localDate(s.decidedAt) < today) continue;
    list.push({ ...n, id: s ? s.id : `n:${n.key}`, state: s ? s.state : "open" });
  }
  list.sort((a, b) => b.severity - a.severity || b.since - a.since || (a.key < b.key ? -1 : 1));
  return list.slice(0, PARAMS.homeNoticeBudget);
}

function upsertNotice(state, notice, patch) {
  const list = ((state.coach && state.coach.notices) || []).slice();
  const i = list.findIndex((n) => n.key === notice.key);
  const base = i >= 0 ? list[i] : { id: notice.id && !String(notice.id).startsWith("n:") ? notice.id : `nt_${notice.key}`, kind: notice.kind, key: notice.key, exerciseId: notice.exerciseId || null, state: "open", createdAt: patch.decidedAt, decidedAt: null, consumedAt: null };
  const next = { ...base, ...patch };
  if (i >= 0) list[i] = next; else list.push(next);
  return list;
}

/** Apply a home notice (his tap). Returns a new state. `now` is an ISO instant; today is its local date. */
export function applyNotice(state, notice, now, today) {
  const coach = { ...state.coach, deloadNext: { ...(state.coach.deloadNext || {}) } };
  coach.notices = upsertNotice(state, notice, { state: "applied", decidedAt: now });
  if (notice.kind === "lightWeek") coach.deloadWeekUntil = addDays(today, PARAMS.deloadWeekDays - 1);
  if (notice.kind === "deloadLift" && notice.exerciseId) coach.deloadNext[notice.exerciseId] = true;
  return { ...state, coach };
}

export function dismissNotice(state, notice, now) {
  return { ...state, coach: { ...state.coach, notices: upsertNotice(state, notice, { state: "dismissed", decidedAt: now }) } };
}

/** Undo an Apply or a dismissal: back to open, and the side effect of Apply reversed. */
export function undoNotice(state, notice, now) {
  const coach = { ...state.coach, deloadNext: { ...(state.coach.deloadNext || {}) } };
  const prev = ((state.coach && state.coach.notices) || []).find((n) => n.key === notice.key);
  coach.notices = upsertNotice(state, notice, { state: "open", decidedAt: now });
  if (prev && prev.state === "applied") {
    if (notice.kind === "lightWeek") coach.deloadWeekUntil = null;
    if (notice.kind === "deloadLift" && notice.exerciseId) delete coach.deloadNext[notice.exerciseId];
  }
  return { ...state, coach };
}

/** Applied, unconsumed "push the load" notices: exerciseId -> notice record. Read by startWorkout. */
export function pendingPushes(state) {
  const out = {};
  for (const n of (state.coach && state.coach.notices) || []) if (n.kind === "pushLoad" && n.state === "applied" && !n.consumedAt && n.exerciseId) out[n.exerciseId] = n;
  return out;
}

// ---------- the coach pick (rotation; mechanics only, rule 5a does not apply) ----------

function templateOfWorkout(state, w) {
  if (w.templateId && (state.templates || []).some((t) => t.id === w.templateId)) return w.templateId;
  const key = normalizeName(w.name);
  const t = (state.templates || []).find((x) => normalizeName(x.name) === key);
  return t ? t.id : null;
}

/**
 * Templates never done come first (in template order); then the least recently done. The weekday signal
 * (the template done most often on this weekday over the last 28 days) only adds to the reason line.
 */
export function recommendTemplate(state, today) {
  const tpls = (state.templates || []).filter((t) => (t.exercises || []).length);
  if (!tpls.length) return { templateId: null, why: "", never: false, cycle: [], weekdayTemplateId: null, lastDoneDays: {} };
  const lastDone = {};
  const wd = {};
  for (const w of sortedWorkouts(state)) {
    if (w.date > today) continue;
    const id = templateOfWorkout(state, w);
    if (!id) continue;
    lastDone[id] = w.date;
    const a = daysBetween(w.date, today);
    if (a > 0 && a <= PARAMS.pickWeekdayWindowDays && a % 7 === 0) wd[id] = (wd[id] || 0) + 1;
  }
  const never = tpls.filter((t) => !lastDone[t.id]);
  const done = tpls.filter((t) => lastDone[t.id]).sort((a, b) => (lastDone[a.id] < lastDone[b.id] ? -1 : lastDone[a.id] > lastDone[b.id] ? 1 : tpls.indexOf(a) - tpls.indexOf(b)));
  const cycle = never.concat(done);
  const pick = cycle[0];
  let wdId = null;
  for (const t of cycle) if (wd[t.id] && (!wdId || wd[t.id] > wd[wdId])) wdId = t.id;
  const isNever = never.includes(pick);
  const dayName = DAY_NAMES[weekday(today)];
  const why = isNever ? `Coach pick: ${pick.name} has not been done yet.`
    : `Coach pick: next in your cycle (${cycle.map((t) => t.name).join(" → ")})${wdId === pick.id ? `, and your usual ${dayName}` : ""}.`;
  const lastDoneDays = {};
  tpls.forEach((t) => { lastDoneDays[t.id] = lastDone[t.id] ? daysBetween(lastDone[t.id], today) : null; });
  return { templateId: pick.id, why, never: isNever, cycle: cycle.map((t) => t.id), weekdayTemplateId: wdId, lastDoneDays };
}

// exposed for tests and the lift page
export const _internal = Object.freeze({ analyzeLift, carrySamples, bucketOf, median });
