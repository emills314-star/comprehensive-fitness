// Strong + Coach workout commands (APP_BUILD_SPEC.md §3.1 "commands.js").
// Pure: every command takes the draft (and state where it needs history) and returns new values; inputs are never
// mutated. Every coach call goes through `guard`, which catches errors and falls back to last time's numbers,
// so the coach can never block starting, logging or finishing (handoff §1.6).

import * as realCoach from "./coach.js";
import { compareWorkouts, exerciseById, isWorkingType, localDate, newId, validateState } from "./model.js";
import { lastTime, summary as historySummary } from "./history.js";

// ---------- coach guard ----------

let coach = realCoach;
let lastCoachError = null;

/** Test hook: replace the coach implementation (pass null to restore). Used to prove logging survives a throwing coach. */
export function __setCoachForTests(impl) { coach = impl ? { ...realCoach, ...impl } : realCoach; }
export function coachError() { return lastCoachError; }

function guard(name, fallback, ...args) {
  try {
    const fn = coach[name];
    if (typeof fn !== "function") throw new Error(`coach.${name} missing`);
    return fn(...args);
  } catch (error) {
    lastCoachError = { name, message: String(error && error.message || error) };
    return typeof fallback === "function" ? fallback(error) : fallback;
  }
}

// ---------- helpers ----------

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isWork = (r) => isWorkingType(r.type);
const untouched = (r) => !r.done && r.load === "" && r.reps === "";
const hasSlot = (r) => r.slot !== null && r.slot !== undefined;
const isoOf = (now) => new Date(now === undefined ? Date.now() : now).toISOString();
const msOf = (now) => (now === undefined ? Date.now() : typeof now === "number" ? now : Date.parse(now));

function findRow(draft, rowId) {
  for (let i = 0; i < draft.exercises.length; i++) {
    const ex = draft.exercises[i];
    const j = ex.rows.findIndex((r) => r.id === rowId);
    if (j >= 0) return { ei: i, ri: j, ex, row: ex.rows[j] };
  }
  return null;
}
function exIndex(draft, exId) { return draft.exercises.findIndex((e) => e.id === exId); }

/** Copy the draft, then let `fn` change the copy of exercise ei. */
function withExercise(draft, ei, fn) {
  const d = { ...draft, exercises: draft.exercises.slice() };
  const ex = clone(draft.exercises[ei]);
  d.exercises[ei] = ex;
  fn(ex, d);
  return d;
}

// ---------- rests (per exercise, per set position; past the end the last value repeats) ----------

export function restsFor(state, exerciseId) {
  const r = state.rests && state.rests[exerciseId];
  return { warm: r && Array.isArray(r.warm) && r.warm.length ? r.warm.slice() : [60], work: r && Array.isArray(r.work) && r.work.length ? r.work.slice() : [state.settings.defaultRest] };
}
export function restAt(r, kind, i) { const a = r[kind] || []; return a[i] !== undefined ? a[i] : a.length ? a[a.length - 1] : kind === "warm" ? 60 : 120; }
const restKind = (type) => (type === "W" ? "warm" : "work");
function kindIndex(ex, row) { const k = restKind(row.type); let n = 0; for (const r of ex.rows) { if (r === row || r.id === row.id) return n; if (restKind(r.type) === k) n++; } return n; }

// ---------- building a draft exercise ----------

function mkRow(type, { slot = null, prev = null, issued = null, rest = 0, added = false, unscored = false } = {}) {
  return { id: newId("row"), type, slot, prev: prev ? { load: prev.load, reps: prev.reps } : null, issued: issued ? { load: issued.load, reps: issued.reps } : null,
    load: "", reps: "", rpe: "", done: false, doneAt: 0, ordinal: 0, ov: null, rest, checkOk: false, unscored, added, provenance: null };
}

/** Coach-free plan from history alone: last time's numbers, nothing compared. Used when the coach throws. */
function fallbackPlan(state, exerciseId, ctx) {
  const lt = lastTime(state, exerciseId, { templateId: ctx.templateId || null, today: ctx.today });
  const ex = exerciseById(state, exerciseId) || {};
  const n = ctx.sets > 0 ? ctx.sets : lt ? lt.sets.length : 1;
  const last = lt && lt.unit === ctx.unit ? { workoutId: lt.workoutId, date: lt.date, pos: lt.position, tag: lt.tag, superset: lt.superset, unit: lt.unit, note: lt.note,
    sets: lt.sets.map((s) => ({ load: s.load, reps: s.reps, rpe: s.rpe })), warm: lt.warm.map((s) => ({ load: s.load, reps: s.reps })) } : null;
  const placeholders = [];
  for (let i = 0; i < n; i++) placeholders.push(last && last.sets[i] ? { slot: i, load: last.sets[i].load, reps: last.sets[i].reps } : { slot: null, load: null, reps: null });
  return { exerciseId, kase: last ? "match" : "baseline", last, comparable: false, staticReasons: ["Coach unavailable: last time's numbers."], reasons: [], placeholders,
    goal: { type: "none", n: null, text: null }, addWeight: null, coarse: null, params: null, step: ex.step || 0, movement: "compound",
    bodyweight: ex.equipment === "bodyweight" || ex.equipment === "assisted", equipment: ex.equipment || "other", band: null, fallback: true };
}

function buildExercise(state, { exerciseId, tex = null, position, today, templateId, unit, added = false, substitutedFor = null, sets = null, paramsOverride = null, rests = null }) {
  const exDef = exerciseById(state, exerciseId) || { id: exerciseId, name: "Exercise", equipment: "other" };
  const nSets = sets !== null ? sets : tex ? tex.sets : null;
  const ctx = { templateId, today, position, tag: tex ? tex.tag || "" : "", superset: !!(tex && tex.superset), sets: nSets, unit, step: tex ? tex.step : null, added, substitutedFor,
    params: paramsOverride ? paramsOverride[exerciseId] || null : null };
  const plan = guard("planFor", () => fallbackPlan(state, exerciseId, ctx), state, exerciseId, ctx);
  const last = plan.last;
  const r = rests || restsFor(state, exerciseId);
  const rows = [];
  const warmN = tex ? tex.warmups : last ? last.warm.length : 0;
  for (let w = 0; w < warmN; w++) { const ws = last && last.warm[w] ? last.warm[w] : null; rows.push(mkRow("W", { prev: ws, issued: ws, rest: restAt(r, "warm", w) })); }
  plan.placeholders.forEach((p, i) => {
    const prevSet = last && last.sets[i] ? last.sets[i] : null;
    if (plan.kase === "baseline") rows.push(mkRow("N", { prev: prevSet, rest: restAt(r, "work", i) }));
    else if (p.slot !== null) rows.push(mkRow("N", { slot: p.slot, prev: prevSet, issued: { load: p.load, reps: p.reps }, rest: restAt(r, "work", i) }));
    else rows.push(mkRow("N", { issued: p.load !== null || p.reps !== null ? { load: p.load, reps: p.reps } : null, rest: restAt(r, "work", i), added: true }));
  });
  const carriedNote = last && last.note ? last.note : tex && tex.note ? tex.note : "";
  // `plan` is stored without the placeholders and goal (they are re-derived).
  const { placeholders: _p, goal: _g, ...frozen } = plan;
  return {
    id: newId("dx"), exerciseId, name: exDef.name, equipment: exDef.equipment, deload: false, deloadPlanned: false,
    note: carriedNote, noteCarried: !!carriedNote, superset: tex ? tex.superset || null : null, tag: tex ? tex.tag || "" : "",
    added, swappedFrom: substitutedFor, swappedTo: null, tplSets: nSets, rows, overrides: [], lock: null, plan: frozen
  };
}

function applyTappedOverride(ex, kind, issuedInfo, extra = {}) {
  // deterministic per exercise, so the id does not depend on how events from other exercises interleaved
  ex.ovSeq = (ex.ovSeq || 0) + 1;
  const id = `${ex.id}:ov${ex.ovSeq}`;
  const before = [];
  for (const { rowId, issued } of issuedInfo.rows) {
    const row = ex.rows.find((r) => r.id === rowId);
    if (!row) continue;
    before.push({ rowId, issued: row.issued ? { ...row.issued } : null, ov: row.ov });
    row.issued = { ...issued };
    row.ov = id;
  }
  ex.overrides = (ex.overrides || []).concat([{ id, kind, rows: before.map((b) => b.rowId), before, ...extra }]);
  return id;
}

// ---------- start and stop ----------

/**
 * Start a workout from a template (or empty). Rows are built from last time's sets; rests come from the
 * per-exercise store; a planned deload week marks the session; an applied reactive deload marks its lift;
 * an applied "push the load" notice applies the next load step as a tapped override (coach on only).
 * opts.paramsOverride: {[exerciseId]: partial personal params} for replay and tests.
 */
export function startWorkout(state, { templateId = null, now, paramsOverride = null } = {}) {
  const ms = msOf(now);
  const today = localDate(ms);
  const tpl = templateId ? (state.templates || []).find((t) => t.id === templateId) || null : null;
  const unit = state.settings.units;
  const coachOn = !!state.settings.coach;
  // Each entry remembers the template slot it came from (tplSlot + that slot's exercise), so Update and its offer
  // match duplicate lifts and swaps to the right slot (Terra r12).
  const exercises = (tpl ? tpl.exercises : []).map((tex, i) => ({ ...buildExercise(state, { exerciseId: tex.exerciseId, tex, position: i, today, templateId: tpl.id, unit, paramsOverride }), tplSlot: i, tplExId: tex.exerciseId }));
  const draft = { id: newId("wk"), name: tpl ? tpl.name : "Workout", templateId: tpl ? tpl.id : null, startedAt: new Date(ms).toISOString(), unit, minimized: false, deload: false, coachOn, exercises, rest: null };
  const week = state.coach && state.coach.deloadWeekUntil && today <= state.coach.deloadWeekUntil;
  const pushes = coachOn ? guard("pendingPushes", {}, state) : {};
  for (const ex of draft.exercises) {
    if (week) { ex.deload = true; ex.deloadPlanned = true; continue; }
    if (state.coach && state.coach.deloadNext && state.coach.deloadNext[ex.exerciseId]) { ex.deload = true; ex.deloadPlanned = true; continue; }
    const push = pushes[ex.exerciseId];
    if (push && ex.plan.kase !== "baseline" && !ex.plan.bodyweight && ex.plan.last && ex.plan.step > 0) {
      const from = ex.plan.last.sets[0].load, to = from + ex.plan.step;
      ex.plan = { ...ex.plan, addWeight: { from, to, step: ex.plan.step, pct: ex.plan.step / from, rule: "push", why: "You applied “push the load” on the Coach tab.",
        perSide: ex.equipment === "barbell" ? ex.plan.step / 2 : null, text: `Add weight: ${from} → ${to}` }, pushLoad: push.key };
      const info = guard("addWeightIssued", null, ex);
      if (info) applyTappedOverride(ex, "addWeight", info, { from: info.from, to: info.to, R: info.R, tapped: true });
    }
  }
  if (week) draft.deload = true;
  return draft;
}

export function discardWorkout() { return null; }

export function setCoach(draft, on) { return { ...draft, coachOn: !!on }; }
export function setMinimized(draft, on) { return { ...draft, minimized: !!on }; }

// ---------- derived view (guarded) ----------

function fallbackExerciseView(ex) {
  let wn = 0;
  return { id: ex.id, exerciseId: ex.exerciseId, comparable: false, reasons: [], goal: null, addWeight: null, coarse: null, deload: null, totals: { actual: 0, expected: 0 }, fallback: true,
    rows: ex.rows.map((r) => ({ id: r.id, number: isWork(r) ? ++wn : null, type: r.type, slot: r.slot ?? null, placeholder: r.prev || r.issued ? { ...(r.prev || r.issued) } : null,
      moved: false, expected: null, check: false, optional: false, unscored: !!r.unscored, anchoredFrom: null, note: null })) };
}

export function viewExercise(draft, ex) { return guard("deriveExercise", () => fallbackExerciseView(ex), draft, ex); }
/** What the workout sheet shows: placeholders, goals, add-weight lines, checks. Never throws. */
export function viewDraft(draft) { return { id: draft.id, coachOn: !!draft.coachOn, exercises: draft.exercises.map((ex) => viewExercise(draft, ex)) }; }

// ---------- sets ----------

/** Sanitize a typed value: reps whole 0-999; load >= 0 with one decimal point; RPE 1-10 in steps of 0.5. A minus sign clears. */
export function sanitize(field, value) {
  const v = value === null || value === undefined ? "" : String(value);
  if (/^\s*-/.test(v)) return "";
  let clean = v.replace(/[^0-9.]/g, "");
  // Reps are whole: anything from a decimal point on is dropped (12.5 -> 12), never merged (125).
  if (field === "reps") return clean.split(".")[0].slice(0, 3).replace(/^0+(?=\d)/, "");
  const dot = clean.indexOf(".");
  if (dot >= 0) clean = clean.slice(0, dot + 1) + clean.slice(dot + 1).replace(/\./g, "");
  if (field === "rpe") {
    clean = clean.slice(0, 4);
    if (clean === "" || clean === ".") return clean;
    const n = Number(clean);
    if (n > 10) return "10";
    if (/\.\d/.test(clean)) return String(Math.round(n * 2) / 2);
    return clean;
  }
  return clean.slice(0, 7);
}

export function patchSet(draft, rowId, field, value) {
  if (!["load", "reps", "rpe"].includes(field)) return draft;
  const f = findRow(draft, rowId);
  if (!f) return draft;
  const clean = sanitize(field, value);
  if (f.row[field] === clean) return draft;
  return withExercise(draft, f.ei, (ex, d) => {
    const row = ex.rows[f.ri];
    row[field] = clean;
    if (row.done) row.checkOk = false; // an edited fact is checked again
    if (field === "load") {
      const info = guard("loadOverride", null, d, ex, rowId, clean);
      if (info) {
        const old = (ex.overrides || []).find((o) => o.kind === "loadChange");
        if (old) restoreOverride(ex, old, { keepTyped: true });
        if (!info.clear) applyTappedOverride(ex, "loadChange", info, { to: info.to, range: info.range, tapped: false });
      }
    }
  });
}

function placeholderOf(draft, ex, row) {
  const view = viewExercise(draft, ex);
  const r = view.rows.find((x) => x.id === row.id);
  return r && r.placeholder ? r.placeholder : row.prev || row.issued || null;
}

/** Can this row be completed? {ok, error, load, reps}. An empty field accepts the placeholder. */
export function canComplete(draft, rowId) {
  const f = findRow(draft, rowId);
  if (!f) return { ok: false, error: "Set not found" };
  const { ex, row } = f;
  const t = placeholderOf(draft, ex, row);
  const bw = ex.equipment === "bodyweight" || ex.equipment === "assisted";
  let load = row.load !== "" ? row.load : t && t.load !== null && t.load !== undefined ? String(t.load) : bw ? "0" : "";
  const reps = row.reps !== "" ? row.reps : t && t.reps !== null && t.reps !== undefined ? String(t.reps) : "";
  if (load === "" || reps === "") return { ok: false, error: "Enter weight and reps first" };
  if (!(Number(load) >= 0) || !/^\d*\.?\d*$/.test(load)) return { ok: false, error: "Check the weight" };
  if (!(Number.isInteger(Number(reps)) && Number(reps) >= 1 && Number(reps) <= 999)) return { ok: false, error: "Reps must be a whole number" };
  if (row.rpe !== "" && !(Number(row.rpe) >= 1 && Number(row.rpe) <= 10 && Number.isInteger(Number(row.rpe) * 2))) return { ok: false, error: "RPE runs from 1 to 10" };
  load = String(Number(load));
  return { ok: true, error: null, load, reps: String(Number(reps)), accepted: row.load === "" || row.reps === "" };
}

/**
 * Complete a set: an empty field takes the placeholder (provenance "accepted"), the fact gets the next completion
 * ordinal, and the rest timer starts (after both sets of a superset round). Invalid input returns the draft unchanged.
 */
export function completeSet(draft, rowId, { now } = {}) {
  const f = findRow(draft, rowId);
  if (!f || f.row.done) return draft;
  const chk = canComplete(draft, rowId);
  if (!chk.ok) return draft;
  const ms = msOf(now);
  const ordinal = draft.exercises.reduce((m, e) => Math.max(m, ...e.rows.map((r) => r.ordinal || 0)), 0) + 1;
  let d = withExercise(draft, f.ei, (ex, dd) => {
    const row = ex.rows[f.ri];
    if (isWork(row) && !ex.lock) ex.lock = { reasons: guard("liveContext", { reasons: [] }, dd, ex).reasons || [] };
    const bw = ex.equipment === "bodyweight" || ex.equipment === "assisted";
    row.provenance = (row.load !== "" || bw) && row.reps !== "" ? "typed" : "accepted";
    row.load = chk.load; row.reps = chk.reps; row.done = true; row.doneAt = ms; row.ordinal = ordinal;
  });
  // rest timer, superset aware: no rest until the partner's set of the same round is done
  const ex = d.exercises[f.ei], row = ex.rows[f.ri];
  if (ex.superset && isWork(row)) {
    const partner = d.exercises.find((e) => e !== ex && e.superset === ex.superset && !e.swappedTo);
    if (partner) {
      const idx = ex.rows.filter(isWork).indexOf(row), pr = partner.rows.filter(isWork)[idx];
      if (pr && !pr.done) return { ...d, rest: null };
    }
  }
  return row.rest > 0 ? startRest(d, row.id, { now: ms }) : { ...d, rest: null };
}

export function uncompleteSet(draft, rowId) {
  const f = findRow(draft, rowId);
  if (!f || !f.row.done) return draft;
  const d = withExercise(draft, f.ei, (ex) => {
    const row = ex.rows[f.ri];
    row.done = false; row.doneAt = 0; row.ordinal = 0; row.checkOk = false; row.provenance = null;
    if (!ex.rows.some((r) => r.done && isWork(r))) ex.lock = null;
  });
  return d.rest && d.rest.rowId === rowId ? { ...d, rest: null } : d;
}

/** "It's right": a completed value flagged "Check this entry" is confirmed; re-anchoring may now use it. */
export function confirmEntry(draft, rowId) {
  const f = findRow(draft, rowId);
  if (!f) return draft;
  return withExercise(draft, f.ei, (ex) => { ex.rows[f.ri].checkOk = true; });
}

/** Add a set at the end. Its placeholder is the previous position's reps x relativeDrop; it holds no slot. */
export function addSet(state, draft, exId, { type = "N" } = {}) {
  const ei = exIndex(draft, exId);
  if (ei < 0) return draft;
  return withExercise(draft, ei, (ex, d) => {
    const prev = ex.rows[ex.rows.length - 1];
    let base = null;
    if (prev) {
      const t = prev.done ? { load: Number(prev.load), reps: Number(prev.reps) } : placeholderOf(d, ex, prev);
      if (t && t.reps !== null && t.reps !== undefined) {
        const k = ex.rows.filter(isWork).length;
        const p = ex.plan && ex.plan.params;
        const ratio = p && p.relDrop && p.relDrop[k] !== undefined ? p.relDrop[k] : p && p.relDropPooled !== undefined ? p.relDropPooled : 0.9;
        base = { load: t.load, reps: Math.max(1, Math.round(t.reps * ratio)) };
      }
    }
    const r = state ? restsFor(state, ex.exerciseId) : { warm: [60], work: [120] };
    const row = mkRow(type, { issued: base, added: true });
    ex.rows.push(row);
    row.rest = restAt(r, restKind(type), kindIndex(ex, row));
  });
}

/** Delete a set: its slot is freed; no other row's slot changes. (Undo: keep the previous draft.) */
export function deleteSet(draft, rowId) {
  const f = findRow(draft, rowId);
  if (!f) return draft;
  const d = withExercise(draft, f.ei, (ex) => {
    ex.rows.splice(f.ri, 1);
    for (const o of ex.overrides || []) o.rows = o.rows.filter((id) => id !== rowId);
  });
  return d.rest && d.rest.rowId === rowId ? { ...d, rest: null } : d;
}

/**
 * Change a set's type. Working -> warm-up/drop frees the slot. Warm-up/drop -> working takes the lowest free slot
 * only if every working row above it is untouched; otherwise it is unscored ("not compared: added after you started").
 */
export function setType(draft, rowId, type) {
  if (!["W", "N", "D", "F"].includes(type)) return draft;
  const f = findRow(draft, rowId);
  if (!f) return draft;
  return withExercise(draft, f.ei, (ex) => {
    const row = ex.rows[f.ri];
    const was = isWork(row), now = isWorkingType(type);
    if (was && !now) { row.slot = null; row.unscored = false; }
    if (!was && now) {
      const last = ex.plan && ex.plan.last;
      const held = ex.rows.filter((r) => r !== row && isWork(r) && hasSlot(r)).map((r) => r.slot);
      const free = [];
      if (last && ex.plan.kase !== "baseline") for (let i = 0; i < last.sets.length; i++) if (!held.includes(i)) free.push(i);
      const above = ex.rows.slice(0, f.ri).every((r) => !isWork(r) || untouched(r));
      if (free.length && above) {
        row.slot = free[0];
        row.prev = { load: last.sets[free[0]].load, reps: last.sets[free[0]].reps };
        row.issued = { ...row.prev };
        row.unscored = false;
      } else { row.slot = null; row.unscored = true; }
    }
    row.type = type;
  });
}

// ---------- exercises ----------

/** Add an exercise to the open workout: "Match last time" when it has history, else a baseline. */
export function addExercise(state, draft, exerciseId, { now } = {}) {
  if (!exerciseById(state, exerciseId)) return draft;
  const today = localDate(msOf(now) || Date.parse(draft.startedAt));
  const pos = draft.exercises.filter((e) => !e.swappedTo).length;
  const ex = buildExercise(state, { exerciseId, position: pos, today, templateId: draft.templateId, unit: draft.unit, added: true });
  if (draft.deload) { ex.deload = true; }
  else if (state.coach && state.coach.deloadNext && state.coach.deloadNext[exerciseId]) { ex.deload = true; ex.deloadPlanned = true; }
  return { ...draft, exercises: draft.exercises.concat([ex]) };
}

export function removeExercise(draft, exId) {
  const ei = exIndex(draft, exId);
  if (ei < 0) return draft;
  const ex = draft.exercises[ei];
  const d = { ...draft, exercises: draft.exercises.filter((e) => e.id !== exId) };
  return d.rest && ex.rows.some((r) => r.id === d.rest.rowId) ? { ...d, rest: null } : d;
}

/**
 * Substitute: completed sets stay under the original identity (it keeps its coach layer and is marked swappedTo);
 * only the sets not done move, as working rows of the new exercise, which gets its own plan ("Match last time" or
 * a baseline). With nothing done, the new exercise replaces the old one in place and keeps its superset.
 */
export function substituteExercise(state, draft, exId, newExerciseId, { now } = {}) {
  const ei = exIndex(draft, exId);
  const target = exerciseById(state, newExerciseId);
  if (ei < 0 || !target) return draft;
  const old = draft.exercises[ei];
  const done = old.rows.filter((r) => r.done);
  const moving = old.rows.filter((r) => !r.done && isWork(r)).length || 1;
  const today = localDate(msOf(now) || Date.parse(draft.startedAt));
  // Swapping back to the lift this one replaced, with nothing done here: the remaining sets go back onto the
  // original entry, so the lift stays one entry with all its sets (Terra r5: a split lift lost sets from history).
  // The kept entry is found by id (swappedFromId), so with the same lift in the workout twice only the entry this
  // substitute came from rejoins (Astra final review); drafts from before swappedFromId match by name.
  // Only an entry that is itself a substitute has an origin; an untouched template entry never matches one by name
  // (Astra re-review: swapping an untouched duplicate claimed another entry's kept sets).
  // Drafts from before swappedFromId match by name, and by template slot where both entries have one (Astra final check).
  const sameSlot = (e) => !Number.isInteger(old.tplSlot) || !Number.isInteger(e.tplSlot) || e.tplSlot === old.tplSlot;
  const isKeptOrigin = (e) => (old.swappedFromId ? e.id === old.swappedFromId : old.swappedFrom ? e.swappedTo === old.name && !e.swappedFromId && sameSlot(e) : false);
  const ki = done.length ? -1 : draft.exercises.findIndex((e, i) => i !== ei && e.exerciseId === newExerciseId && e.swappedTo && isKeptOrigin(e));
  if (ki >= 0) {
    const kept = draft.exercises[ki];
    const doneWork = kept.rows.filter((r) => r.done && isWork(r)).length;
    const pos = draft.exercises.slice(0, ki).filter((e) => !e.swappedTo).length;
    const full = buildExercise(state, { exerciseId: newExerciseId, position: pos, today, templateId: draft.templateId, unit: draft.unit, sets: doneWork + moving });
    const more = full.rows.filter(isWork).slice(doneWork);
    let wi = 0;
    const oldWork = old.rows.filter((r) => !r.done && isWork(r));
    more.forEach((r) => { if (oldWork[wi]) r.rest = oldWork[wi++].rest; });
    const merged = { ...kept, rows: kept.rows.concat(more), swappedTo: null, superset: old.superset || kept.supersetWas || kept.superset || null }; // a swap back rejoins its superset (Terra r6)
    delete merged.supersetWas;
    const exercises = draft.exercises.filter((_, i) => i !== ei).map((e) => (e.id === kept.id ? merged : e));
    const d = { ...draft, exercises };
    return d.rest && old.rows.some((r) => r.id === d.rest.rowId) ? { ...d, rest: null } : d;
  }
  const origin = !done.length && old.swappedFrom ? old.swappedFrom : old.name;
  const nx = buildExercise(state, { exerciseId: newExerciseId, position: draft.exercises.slice(0, ei).filter((e) => !e.swappedTo).length + (done.length ? 1 : 0), today, templateId: draft.templateId, unit: draft.unit, added: true, substitutedFor: origin, sets: moving });
  nx.deload = !!old.deload;
  if (old.tplSlot !== undefined && old.tplSlot !== null) { nx.tplSlot = old.tplSlot; nx.tplExId = old.tplExId; }
  // keep the original's rests for the moved sets
  let wi = 0;
  const oldWork = old.rows.filter((r) => !r.done && isWork(r));
  nx.rows.forEach((r) => { if (isWork(r) && oldWork[wi]) r.rest = oldWork[wi++].rest; });
  const exercises = draft.exercises.slice();
  if (!done.length) {
    // Swapping back to the lift this one replaced in place: put the original entry back as it was (its warm-ups,
    // plan and template link), not a new "swapped in" copy of itself (Terra r8).
    if (old.restore && old.restore.exerciseId === newExerciseId) {
      const back = { ...clone(old.restore), superset: old.superset || null };
      exercises.splice(ei, 1, back);
      for (let i = 0; i < exercises.length; i++) if (exercises[i].swappedTo && isKeptOrigin(exercises[i])) exercises[i] = { ...exercises[i], swappedTo: back.name };
      const d0 = { ...draft, exercises };
      return d0.rest && old.rows.some((r) => r.id === d0.rest.rowId) ? { ...d0, rest: null } : d0;
    }
    if (old.restore) nx.restore = old.restore;
    else if (!old.swappedFrom) { const { restore: _r, ...orig } = clone(old); nx.restore = orig; }
    if (old.swappedFromId) nx.swappedFromId = old.swappedFromId;
    nx.superset = old.superset;
    exercises.splice(ei, 1, nx);
    for (let i = 0; i < exercises.length; i++) if (exercises[i].swappedTo && isKeptOrigin(exercises[i])) exercises[i] = { ...exercises[i], swappedTo: nx.name };
  } else {
    const kept = { ...clone(old), rows: clone(done), swappedTo: nx.name, superset: null, supersetWas: old.superset || null };
    nx.swappedFromId = kept.id;
    kept.overrides = (kept.overrides || []).map((o) => ({ ...o, rows: o.rows.filter((id) => done.some((r) => r.id === id)) }));
    exercises.splice(ei, 1, kept, nx);
  }
  const d = { ...draft, exercises };
  return d.rest && old.rows.some((r) => r.id === d.rest.rowId && !r.done) ? { ...d, rest: null } : d;
}

/** Superset blocks: consecutive exercises with the same letter move together. */
export function blocksOf(list) {
  const b = [];
  let i = 0;
  while (i < list.length) {
    const e = list[i];
    if (e.superset) { const blk = [e]; while (list[i + blk.length] && list[i + blk.length].superset === e.superset) blk.push(list[i + blk.length]); b.push(blk); i += blk.length; }
    else { b.push([e]); i++; }
  }
  return b;
}

/** Move the block holding exId to block index toBlock (supersets move as a pair). Comparability is re-derived. */
export function moveExercise(draft, exId, toBlock) {
  const b = blocksOf(draft.exercises);
  const k = b.findIndex((blk) => blk.some((e) => e.id === exId));
  if (k < 0) return draft;
  const to = Math.max(0, Math.min(b.length - 1, toBlock | 0));
  if (to === k) return draft;
  const blk = b.splice(k, 1)[0];
  b.splice(to, 0, blk);
  return { ...draft, exercises: [].concat(...b) };
}

export function setSuperset(draft, exId, letter) {
  const ei = exIndex(draft, exId);
  if (ei < 0) return draft;
  const v = letter && /^[A-Z]$/.test(letter) ? letter : null;
  return withExercise(draft, ei, (ex) => { ex.superset = v; });
}

export function setNote(draft, exId, text) {
  const ei = exIndex(draft, exId);
  if (ei < 0) return draft;
  return withExercise(draft, ei, (ex) => { ex.note = String(text || ""); ex.noteCarried = false; });
}

/** Deload one exercise (his tap; works with the coach off). Turning one off ends a session deload. */
export function setExerciseDeload(draft, exId, on) {
  const ei = exIndex(draft, exId);
  if (ei < 0) return draft;
  const d = withExercise(draft, ei, (ex) => { ex.deload = !!on; });
  return on ? d : { ...d, deload: false };
}

/** Deload the session: every exercise, including ones added later. */
export function setSessionDeload(draft, on) {
  return { ...draft, deload: !!on, exercises: draft.exercises.map((e) => ({ ...e, deload: !!on })) };
}

// ---------- overrides ----------

/** Apply the add-weight line: one override covering every untouched slotted row. Applying twice is a no-op. */
export function applyAddWeight(draft, exId) {
  const ei = exIndex(draft, exId);
  if (ei < 0) return draft;
  const ex0 = draft.exercises[ei];
  if ((ex0.overrides || []).some((o) => o.kind === "addWeight")) return draft;
  const info = guard("addWeightIssued", null, ex0);
  if (!info || !info.rows.length) return draft;
  return withExercise(draft, ei, (ex) => { applyTappedOverride(ex, "addWeight", info, { from: info.from, to: info.to, R: info.R, tapped: true }); });
}

function restoreOverride(ex, ov, { keepTyped = false } = {}) {
  for (const b of ov.before) {
    const row = ex.rows.find((r) => r.id === b.rowId);
    if (!row || row.ov !== ov.id) continue;
    const free = ov.kind === "loadChange" ? !row.done : untouched(row);
    if (!free) continue; // a row completed or typed under the override keeps its issued target for good
    row.issued = b.issued ? { ...b.issued } : null;
    row.ov = b.ov || null;
  }
  if (ov.kind === "loadChange" && !keepTyped) {
    const first = ex.rows.filter(isWork)[0];
    if (first && !first.done) first.load = "";
  }
  ex.overrides = (ex.overrides || []).filter((o) => o.id !== ov.id);
}

/** Undo an override: it is removed from rows still untouched; completed rows keep their issued targets. */
export function undoOverride(draft, exId, overrideId) {
  const ei = exIndex(draft, exId);
  if (ei < 0) return draft;
  const ov = (draft.exercises[ei].overrides || []).find((o) => o.id === overrideId);
  if (!ov) return draft;
  return withExercise(draft, ei, (ex) => { restoreOverride(ex, ex.overrides.find((o) => o.id === overrideId)); });
}

// ---------- rest timer ----------

export function startRest(draft, rowId, { now, seconds } = {}) {
  const f = findRow(draft, rowId);
  if (!f) return draft;
  const sec = seconds !== undefined ? seconds : f.row.rest;
  if (!(sec > 0)) return { ...draft, rest: null };
  const ms = msOf(now);
  return { ...draft, rest: { exerciseId: f.ex.id, rowId, startedAt: ms, endsAt: ms + sec * 1000, base: sec, adj: 0, extra: false } };
}

/** -15 / +15. After the rest has ended, +15 starts a fresh 15 s tied to the same set. */
export function adjustRest(draft, delta, { now } = {}) {
  if (!draft.rest) return draft;
  const ms = msOf(now), r = draft.rest;
  if (ms >= r.endsAt) {
    if (delta > 0) return { ...draft, rest: { ...r, startedAt: ms, endsAt: ms + delta * 1000, base: delta, adj: 0, extra: true } };
    return draft;
  }
  if (delta < 0) { const cut = Math.min(-delta * 1000, Math.max(0, r.endsAt - ms)); return { ...draft, rest: { ...r, endsAt: r.endsAt - cut, adj: r.adj - cut / 1000 } }; }
  return { ...draft, rest: { ...r, endsAt: r.endsAt + delta * 1000, adj: r.adj + delta } };
}

export function clearRest(draft) { return draft.rest ? { ...draft, rest: null } : draft; }

/**
 * Set a row's rest and write it through to the exercise's rest store at once. scope: "one" | "kind" | "all".
 * A running rest of a changed set takes the new length, counted from when it started (a picked value replaces -15/+15).
 */
export function setRowRest(state, draft, rowId, seconds, scope = "one", { now } = {}) {
  const f = findRow(draft, rowId);
  if (!f) return { state, draft };
  const v = Math.max(0, Math.min(600, Math.round(seconds)));
  const d = withExercise(draft, f.ei, (ex) => {
    const row = ex.rows[f.ri];
    const kinds = scope === "all" ? ["warm", "work"] : scope === "kind" ? [restKind(row.type)] : null;
    if (!kinds) row.rest = v; else ex.rows.forEach((r) => { if (kinds.includes(restKind(r.type))) r.rest = v; });
  });
  const ex = d.exercises[f.ei];
  const rests = restsFor(state, ex.exerciseId);
  const store = { warm: ex.rows.filter((r) => r.type === "W").map((r) => r.rest), work: ex.rows.filter((r) => r.type !== "W").map((r) => r.rest) };
  if (!store.warm.length) store.warm = rests.warm;
  if (!store.work.length) store.work = rests.work;
  const nextState = { ...state, rests: { ...state.rests, [ex.exerciseId]: store } };
  let nd = d;
  const live = d.rest && !d.rest.extra && ex.rows.find((r) => r.id === d.rest.rowId);
  if (live) {
    const ms = msOf(now);
    if (!(live.rest > 0)) nd = { ...d, rest: null };
    else if (ms < d.rest.endsAt && live.rest !== d.rest.base) nd = { ...d, rest: { ...d.rest, base: live.rest, adj: 0, endsAt: Math.max(ms, d.rest.startedAt + live.rest * 1000) } };
  }
  return { state: nextState, draft: nd };
}

/** Rest values per exercise from the template editor. */
export function setExerciseRests(state, exerciseId, { warm, work }) {
  const clean = (a) => (Array.isArray(a) ? a.map((x) => Math.max(0, Math.min(600, Math.round(Number(x) || 0)))) : []);
  const cur = restsFor(state, exerciseId);
  return { ...state, rests: { ...state.rests, [exerciseId]: { warm: clean(warm).length ? clean(warm) : cur.warm, work: clean(work).length ? clean(work) : cur.work } } };
}

// ---------- finishing ----------

/**
 * Finish atomically: incomplete rows are dropped; exercises with no completed working set are left out (and listed
 * as "Not done"); deload exposures are marked; rests are saved back per exercise; applied reactive deloads and
 * "push the load" notices used by this workout are consumed; the state is validated before it is returned.
 * Returns {state, workout, summary} or {state (unchanged), workout: null, summary: null, error}.
 */
/**
 * A checked set whose numbers were edited afterwards is validated again before Finish (Astra final review: erasing
 * the reps of a checked set saved a working set with 0 reps). Returns the first bad row, or null.
 */
export function badCheckedRow(draft, onlyExId = null) {
  for (const ex of draft.exercises) {
    // Every checked row is saved, including the sets kept on a lift that was swapped away (Astra re-review).
    if (onlyExId && ex.id !== onlyExId) continue;
    const bw = ex.equipment === "bodyweight" || ex.equipment === "assisted";
    let n = 0;
    for (const r of ex.rows) {
      if (isWork(r)) n++;
      if (!r.done) continue;
      const label = r.type === "W" ? "a warm-up" : r.type === "D" ? "a drop set" : "set " + n;
      const reps = Number(r.reps);
      if (r.reps === "" || !Number.isInteger(reps) || reps < 1 || reps > 999) return { rowId: r.id, field: "reps", error: ex.name + ": " + label + " needs reps. Fix it or uncheck it." };
      if (r.load === "" && !bw) return { rowId: r.id, field: "load", error: ex.name + ": " + label + " needs a weight. Fix it or uncheck it." };
      if (r.load !== "" && !(Number(r.load) >= 0)) return { rowId: r.id, field: "load", error: ex.name + ": check the weight of " + label + "." };
    }
  }
  return null;
}

export function finishWorkout(state, draft, now) {
  const bad = badCheckedRow(draft);
  if (bad) return { state, workout: null, summary: null, error: bad.error, rowId: bad.rowId, field: bad.field };
  const ms = msOf(now);
  const nowIso = new Date(ms).toISOString();
  const view = viewDraft(draft);
  const exercises = [], skipped = [], goals = {};
  const rests = { ...state.rests };
  const coachState = { ...state.coach, deloadNext: { ...(state.coach.deloadNext || {}) }, notices: (state.coach.notices || []).slice() };
  draft.exercises.forEach((ex, i) => {
    const v = view.exercises[i];
    const done = ex.rows.filter((r) => r.done);
    const doneWork = done.filter(isWork);
    // rests belong to the exercise and are saved even when it was skipped
    if (ex.rows.length && !ex.swappedTo) {
      const cur = restsFor(state, ex.exerciseId);
      const warm = ex.rows.filter((r) => r.type === "W").map((r) => r.rest), work = ex.rows.filter((r) => r.type !== "W").map((r) => r.rest);
      rests[ex.exerciseId] = { warm: warm.length ? warm : cur.warm, work: work.length ? work : cur.work };
    }
    if (!doneWork.length) { if (!ex.swappedTo) skipped.push({ exerciseId: ex.exerciseId, entryId: ex.id, name: ex.name }); return; }
    const deload = !!(ex.deload || draft.deload);
    const aw = (ex.overrides || []).find((o) => o.kind === "addWeight");
    const coachRecord = draft.coachOn && ex.plan ? {
      kase: ex.plan.kase, goal: v && v.goal ? { type: v.goal.type, n: v.goal.n ?? null } : null, lastWorkoutId: ex.plan.last ? ex.plan.last.workoutId : null,
      addWeight: ex.plan.addWeight && !deload ? { from: ex.plan.addWeight.from, to: ex.plan.addWeight.to, rule: ex.plan.addWeight.rule, state: aw ? "applied" : "offered" } : null,
      overrides: (ex.overrides || []).map((o) => ({ id: o.id, kind: o.kind, rows: o.rows.slice() }))
    } : null;
    goals[ex.id] = { kase: ex.plan ? ex.plan.kase : "baseline", addWeight: aw ? { state: "applied", to: aw.to, R: aw.R } : null };
    exercises.push({
      id: ex.id, exerciseId: ex.exerciseId, name: ex.name, deload, note: ex.note || "", superset: ex.superset || null, tag: ex.tag || "",
      sets: done.map((r) => ({ id: r.id, type: r.type, load: r.load === "" ? null : Number(r.load), reps: Number(r.reps), rpe: r.rpe === "" ? null : Number(r.rpe),
        slot: isWork(r) && hasSlot(r) ? r.slot : null, issued: r.issued ? { load: r.issued.load, reps: r.issued.reps } : null, provenance: r.provenance || "typed" })),
      ...(coachRecord ? { coach: coachRecord } : {})
    });
    if (deload && ex.deloadPlanned && coachState.deloadNext[ex.exerciseId]) {
      delete coachState.deloadNext[ex.exerciseId];
      coachState.notices = coachState.notices.map((n) => (n.kind === "deloadLift" && n.exerciseId === ex.exerciseId && n.state === "applied" && !n.consumedAt ? { ...n, consumedAt: nowIso } : n));
    }
    if (ex.plan && ex.plan.pushLoad) coachState.notices = coachState.notices.map((n) => (n.key === ex.plan.pushLoad && !n.consumedAt ? { ...n, consumedAt: nowIso } : n));
  });
  if (!exercises.length) return { state, workout: null, summary: null, error: "No sets done" };
  const workout = {
    id: draft.id, name: draft.name, templateId: draft.templateId || null, date: localDate(draft.startedAt), startedAt: draft.startedAt, finishedAt: nowIso,
    durationSec: Math.max(0, Math.round((ms - Date.parse(draft.startedAt)) / 1000)), unit: draft.unit, source: "app", externalId: null, editedAt: null,
    deload: !!draft.deload, note: "", exercises
  };
  const next = { ...state, workouts: state.workouts.concat([workout]).sort(compareWorkouts), rests, coach: coachState };
  const valid = validateState(next);
  if (!valid.ok) return { state, workout: null, summary: null, error: `Not saved: ${valid.errors[0]}` };
  return { state: next, workout, summary: historySummary(next, workout, { skipped, goals }) };
}

/**
 * What Finish → "Update the template?" would write, entry by entry: [{ex, out, prevIndex}] for each workout entry
 * that stays in the template (swapped-away entries and lifts with every working set deleted leave it), plus the
 * old template. The offer (app/ui/finish.js) is computed from this same plan, so it lists exactly what Update writes
 * (Terra r9-r11). Rep band, step, tag and note carry over for lifts the template already had; deloaded exercises
 * keep their set counts.
 */
export function templateUpdatePlan(state, draft) {
  const old = draft.templateId ? (state.templates || []).find((t) => t.id === draft.templateId) : null;
  const used = new Set();
  const live = draft.exercises.filter((e) => !e.swappedTo);
  const workOf = (e) => e.rows.filter(isWork).length;
  // The template slot an entry was started from, if the template still has that lift there.
  const slotOf = (e) => (old && Number.isInteger(e.tplSlot) && old.exercises[e.tplSlot] && old.exercises[e.tplSlot].exerciseId === e.tplExId ? e.tplSlot : -1);
  const prevAt = new Map();
  const swapAt = new Map();
  // First pass: entries still holding their own slot's lift claim that slot.
  for (const e of live) {
    const s = slotOf(e);
    if (s >= 0 && old.exercises[s].exerciseId === e.exerciseId && !used.has(s) && (workOf(e) || e.deload)) { used.add(s); prevAt.set(e, s); }
  }
  // A swapped-in lift takes the slot it replaced, unless that slot is already claimed.
  for (const e of live) {
    const s = slotOf(e);
    if (!prevAt.has(e) && s >= 0 && old.exercises[s].exerciseId !== e.exerciseId && !used.has(s) && workOf(e)) { used.add(s); swapAt.set(e, s); }
  }
  // Second pass: anything else (added lifts, drafts from before tplSlot) takes the first unclaimed slot of its lift.
  for (const e of live) {
    if (prevAt.has(e) || swapAt.has(e) || !old) continue;
    const i = old.exercises.findIndex((x, k) => x.exerciseId === e.exerciseId && !used.has(k));
    if (i >= 0 && (workOf(e) || e.deload)) { used.add(i); prevAt.set(e, i); }
  }
  const entries = [];
  for (const e of live) {
    const prevIndex = prevAt.has(e) ? prevAt.get(e) : -1;
    const prev = prevIndex >= 0 ? old.exercises[prevIndex] : null;
    const work = workOf(e), warm = e.rows.filter((r) => r.type === "W").length;
    if (!work && !(e.deload && prev)) continue;
    const out = prev ? { ...prev } : { exerciseId: e.exerciseId, warmups: warm, sets: work, band: null, step: null, tag: e.tag || "", superset: null, note: "" };
    if (!(e.deload && prev)) { out.sets = work; out.warmups = warm; }
    out.superset = e.superset || null;
    entries.push({ ex: e, out, prevIndex: prev ? prevIndex : null, swapSlot: swapAt.has(e) ? swapAt.get(e) : null });
  }
  return { old, entries };
}

/** Finish → "Update the template?" (or save a new one): writes templateUpdatePlan. */
export function workoutToTemplate(state, draft, { now } = {}) {
  const nowIso = isoOf(now);
  const { old, entries } = templateUpdatePlan(state, draft);
  const exercises = entries.map((x) => x.out);
  if (old) {
    const t = { ...old, exercises, updatedAt: nowIso };
    return { state: { ...state, templates: state.templates.map((x) => (x.id === old.id ? t : x)) }, template: t };
  }
  const name = draft.name && draft.name !== "Workout" ? draft.name : `Workout ${localDate(draft.startedAt)}`;
  const t = { id: newId("tpl"), name, createdAt: nowIso, updatedAt: nowIso, exercises };
  return { state: { ...state, templates: state.templates.concat([t]) }, template: t };
}

// ---------- history edits ----------

/** Replace a submitted workout with his edit (the only authorised rewrite besides a previewed import). */
export function editWorkout(state, workoutId, edited, { now } = {}) {
  const i = state.workouts.findIndex((w) => w.id === workoutId);
  if (i < 0) return { state, error: "Workout not found" };
  const old = state.workouts[i];
  const w = { ...old, ...clone(edited), id: old.id, source: old.source, externalId: old.externalId ?? null, editedAt: isoOf(now) };
  w.exercises = (w.exercises || []).map((x) => ({ ...x, sets: (x.sets || []).map((s) => ({ ...s, load: s.load === "" || s.load === null || s.load === undefined ? null : Number(s.load), reps: s.reps === "" || s.reps === null ? null : Number(s.reps), rpe: s.rpe === "" || s.rpe === null || s.rpe === undefined ? null : Number(s.rpe) })) }));
  const next = { ...state, workouts: state.workouts.map((x) => (x.id === workoutId ? w : x)).sort(compareWorkouts) };
  const valid = validateState(next);
  if (!valid.ok) return { state, error: valid.errors[0] };
  return { state: next, workout: w };
}

/** Delete a workout; it leaves History and every lift's records (records are derived). Returns an undo token. */
export function deleteWorkout(state, workoutId) {
  const i = state.workouts.findIndex((w) => w.id === workoutId);
  if (i < 0) return { state, undo: null };
  return { state: { ...state, workouts: state.workouts.filter((w) => w.id !== workoutId) }, undo: { kind: "workout", workout: clone(state.workouts[i]) } };
}

export function restoreWorkout(state, undo) {
  if (!undo || !undo.workout || state.workouts.some((w) => w.id === undo.workout.id)) return state;
  return { ...state, workouts: state.workouts.concat([clone(undo.workout)]).sort(compareWorkouts) };
}

// ---------- templates ----------

/** Template validation (prototype saveTemplate): a name; bands whole numbers 1-50 with lo <= hi; step > 0; >= 1 working set. */
export function validateTemplate(state, tpl) {
  const errors = { name: null, exercises: {} };
  let any = false;
  if (!tpl || !String(tpl.name || "").trim()) { errors.name = "Give the template a name"; any = true; }
  (tpl && tpl.exercises || []).forEach((x, i) => {
    const msg = [];
    if (!exerciseById(state, x.exerciseId)) msg.push("Unknown exercise.");
    if (x.band !== null && x.band !== undefined) {
      const [lo, hi] = Array.isArray(x.band) ? x.band : [];
      if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 1 || hi < lo || hi > 50) msg.push("Rep band: whole numbers from 1 to 50, low first.");
    }
    if (x.step !== null && x.step !== undefined && !(typeof x.step === "number" && x.step > 0)) msg.push("Load step: a weight above 0.");
    if (!(Number.isInteger(x.sets) && x.sets >= 1)) msg.push("Keep at least one working set.");
    if (!(Number.isInteger(x.warmups) && x.warmups >= 0)) msg.push("Warm-ups: a whole number.");
    if (msg.length) { errors.exercises[i] = msg.join(" "); any = true; }
  });
  return { ok: !any, errors };
}

function normTemplateExercise(x) {
  return { exerciseId: x.exerciseId, warmups: x.warmups | 0, sets: x.sets, band: Array.isArray(x.band) ? [x.band[0], x.band[1]] : null, step: x.step > 0 ? x.step : null,
    tag: String(x.tag || "").trim(), superset: x.superset && /^[A-Z]$/.test(x.superset) ? x.superset : null, note: String(x.note || "") };
}

export function createTemplate(state, tpl, { now } = {}) {
  const v = validateTemplate(state, tpl);
  if (!v.ok) return { state, template: null, errors: v.errors };
  const nowIso = isoOf(now);
  const t = { id: newId("tpl"), name: String(tpl.name).trim(), createdAt: nowIso, updatedAt: nowIso, exercises: (tpl.exercises || []).map(normTemplateExercise) };
  return { state: { ...state, templates: state.templates.concat([t]) }, template: t, errors: null };
}

export function updateTemplate(state, tpl, { now } = {}) {
  const old = state.templates.find((t) => t.id === tpl.id);
  if (!old) return { state, template: null, errors: { name: "Template not found", exercises: {} } };
  const v = validateTemplate(state, tpl);
  if (!v.ok) return { state, template: null, errors: v.errors };
  const t = { ...old, name: String(tpl.name).trim(), updatedAt: isoOf(now), exercises: tpl.exercises.map(normTemplateExercise) };
  return { state: { ...state, templates: state.templates.map((x) => (x.id === t.id ? t : x)) }, template: t, errors: null };
}

export function deleteTemplate(state, templateId) {
  const i = state.templates.findIndex((t) => t.id === templateId);
  if (i < 0) return { state, undo: null };
  return { state: { ...state, templates: state.templates.filter((t) => t.id !== templateId) }, undo: { kind: "template", index: i, template: clone(state.templates[i]) } };
}

export function restoreTemplate(state, undo) {
  if (!undo || !undo.template || state.templates.some((t) => t.id === undo.template.id)) return state;
  const list = state.templates.slice();
  list.splice(Math.min(undo.index, list.length), 0, clone(undo.template));
  return { ...state, templates: list };
}

/** Template editor: add a warm-up ("W") or working ("N") set to exercise i. */
export function templateAddSet(tpl, i, kind = "N") {
  const exercises = tpl.exercises.map((x, j) => (j !== i ? x : kind === "W" ? { ...x, warmups: x.warmups + 1 } : { ...x, sets: x.sets + 1 }));
  return { template: { ...tpl, exercises }, error: null };
}

/** Template editor: remove a set. The last working set cannot be removed. */
export function templateRemoveSet(tpl, i, kind = "N") {
  const x = tpl.exercises[i];
  if (!x) return { template: tpl, error: "Exercise not found" };
  if (kind === "W") return { template: x.warmups > 0 ? { ...tpl, exercises: tpl.exercises.map((y, j) => (j === i ? { ...y, warmups: y.warmups - 1 } : y)) } : tpl, error: null };
  if (x.sets <= 1) return { template: tpl, error: "Keep at least one working set" };
  return { template: { ...tpl, exercises: tpl.exercises.map((y, j) => (j === i ? { ...y, sets: y.sets - 1 } : y)) }, error: null };
}

/** Template editor: switch a set between warm-up and working. The last working set cannot become a warm-up. */
export function templateToggleSetType(tpl, i, fromKind) {
  const x = tpl.exercises[i];
  if (!x) return { template: tpl, error: "Exercise not found" };
  if (fromKind === "W") return x.warmups > 0 ? { template: { ...tpl, exercises: tpl.exercises.map((y, j) => (j === i ? { ...y, warmups: y.warmups - 1, sets: y.sets + 1 } : y)) }, error: null } : { template: tpl, error: null };
  if (x.sets <= 1) return { template: tpl, error: "Keep at least one working set" };
  return { template: { ...tpl, exercises: tpl.exercises.map((y, j) => (j === i ? { ...y, warmups: y.warmups + 1, sets: y.sets - 1 } : y)) }, error: null };
}

// ---------- notices (home) ----------

export function applyNotice(state, notice, { now } = {}) {
  const iso = isoOf(now);
  return guard("applyNotice", state, state, notice, iso, localDate(iso));
}
export function dismissNotice(state, notice, { now } = {}) { return guard("dismissNotice", state, state, notice, isoOf(now)); }
export function undoNotice(state, notice, { now } = {}) { return guard("undoNotice", state, state, notice, isoOf(now)); }
export function homeNotices(state, today) { return guard("notices", [], state, today); }
export function coachPick(state, today) { return guard("recommendTemplate", { templateId: null, why: "", never: false, cycle: [], weekdayTemplateId: null, lastDoneDays: {} }, state, today); }

