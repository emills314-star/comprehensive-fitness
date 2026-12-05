// Strong + Coach history views (APP_BUILD_SPEC.md §3.1 "history.js").
// Pure: state in, values out. Deload exposures never enter a comparison, record or trend.

import { compareWorkouts, daysBetween, exerciseById, isWorkingType } from "./model.js";

const EPLEY = 30;

export function e1rm(load, reps) { return load > 0 && reps > 0 ? load * (1 + reps / EPLEY) : 0; }

const fmtNum = (n) => (Math.round(n * 100) / 100).toString();
export function fmtLoad(load, equipment) {
  if ((equipment === "bodyweight" || equipment === "assisted") && !(load > 0)) return "BW";
  return fmtNum(load || 0);
}

// ---------- indexing (memoized per workouts array; state is never mutated, so identity is a safe key) ----------

const INDEX = new WeakMap();

function indexOf(state) {
  const list = state.workouts;
  let idx = INDEX.get(list);
  if (idx) return idx;
  const sorted = list.slice().sort(compareWorkouts);
  const order = new Map();
  sorted.forEach((w, i) => order.set(w.id, i));
  const byExercise = new Map();
  sorted.forEach((w, wi) => {
    const seen = new Set();
    (w.exercises || []).forEach((x, pos) => {
      if (!x || !x.exerciseId) return;
      const working = [], warm = [];
      for (const s of x.sets || []) {
        if (!s || s.reps === null || s.reps === undefined || !Number.isFinite(Number(s.reps))) continue;
        const row = { load: s.load === null || s.load === undefined ? 0 : Number(s.load), reps: Number(s.reps), rpe: s.rpe === undefined ? null : s.rpe, type: s.type };
        if (isWorkingType(s.type)) working.push(row); else if (s.type === "W") warm.push(row);
      }
      const app = {
        workoutId: w.id, entryId: x.id || null, workoutIndex: wi, date: w.date, startedAt: w.startedAt || null,
        templateId: w.templateId || null, workoutName: w.name || "", unit: w.unit || "lb", position: pos,
        superset: !!x.superset, tag: x.tag || "", note: x.note || "", deload: !!(w.deload || x.deload),
        sets: working, warm, coach: x.coach || null, name: x.name || ""
      };
      if (!byExercise.has(x.exerciseId)) byExercise.set(x.exerciseId, []);
      // One appearance per workout: a lift logged in two entries of one workout (e.g. swapped away and back) counts
      // once, with the sets of both entries in workout order (Terra r9: the second entry's sets were dropped).
      if (seen.has(x.exerciseId)) {
        const arr = byExercise.get(x.exerciseId), prev = arr[arr.length - 1];
        if (prev && prev.workoutId === w.id) {
          // Deload sets never mix into a normal exposure (Astra final review): when one entry is a deload and the
          // other is not, the exposure is the normal entry, whole (its id, position, note, tag and sets; Astra
          // re-review). The workout record keeps every set.
          if (prev.deload === app.deload) arr[arr.length - 1] = { ...prev, sets: prev.sets.concat(working), warm: prev.warm.concat(warm), note: prev.note || app.note };
          else if (prev.deload) arr[arr.length - 1] = app;
        }
        return;
      }
      seen.add(x.exerciseId);
      byExercise.get(x.exerciseId).push(app);
    });
  });
  idx = { sorted, order, byExercise };
  INDEX.set(list, idx);
  return idx;
}

export function sortedWorkouts(state) { return indexOf(state).sorted; }

/** Every appearance of a lift (deload ones included), oldest first. For break and return logic. */
export function appearances(state, exerciseId) {
  return (indexOf(state).byExercise.get(exerciseId) || []).filter((a) => a.sets.length || a.warm.length);
}

/** Non-deload exposures with working sets, newest first (plan §2.1). Strong imports count. */
export function exposures(state, exerciseId) {
  return (indexOf(state).byExercise.get(exerciseId) || []).filter((a) => !a.deload && a.sets.length).slice().reverse();
}

function isBefore(state, a, workout) {
  if (!workout) return true;
  return compareWorkouts({ id: a.workoutId, date: a.date, startedAt: a.startedAt }, workout) < 0;
}

/**
 * Last time (plan §2.1): the most recent exposure. When the lift appears on more than one routine day,
 * the most recent exposure on today's routine day if it is at most 21 days old.
 * opts.before: only exposures ordered before this workout (Finish and history views).
 */
export function lastTime(state, exerciseId, { templateId = null, today = null, before = null, routineDayMaxAgeDays = 21 } = {}) {
  const list = exposures(state, exerciseId).filter((e) => (!before || (e.workoutId !== before.id && isBefore(state, e, before))) && (!today || e.date <= today));
  if (!list.length) return null;
  const latest = list[0];
  let pick = latest;
  if (templateId) {
    const days = new Set(list.map((e) => e.templateId).filter(Boolean));
    for (const t of state.templates || []) if ((t.exercises || []).some((x) => x.exerciseId === exerciseId)) days.add(t.id);
    if (days.size > 1 && latest.templateId !== templateId) {
      const same = list.find((e) => e.templateId === templateId);
      if (same && (!today || daysBetween(same.date, today) <= routineDayMaxAgeDays)) pick = same;
    }
  }
  return { ...pick, ageDays: today ? daysBetween(pick.date, today) : null };
}

// ---------- sets ----------

export function bestSet(sets) {
  let b = null;
  for (const s of sets || []) {
    if (!s || s.type === "W" || s.reps === null || s.reps === undefined) continue;
    const load = Number(s.load) || 0, reps = Number(s.reps);
    if (!b) { b = { ...s, load, reps }; continue; }
    const eb = e1rm(b.load, b.reps), es = e1rm(load, reps);
    if (es > eb || (es === eb && reps > b.reps)) b = { ...s, load, reps };
  }
  return b;
}

/** Volume: load x reps over every set that is not a warm-up. */
export function volume(workout) {
  let v = 0;
  for (const x of (workout && workout.exercises) || []) for (const s of x.sets || []) {
    if (s.type === "W" || s.reps === null || s.reps === undefined) continue;
    v += (Number(s.load) || 0) * Number(s.reps);
  }
  return v;
}

function workingOf(entry) { return (entry.sets || []).filter((s) => isWorkingType(s.type) && s.reps !== null && s.reps !== undefined).map((s) => ({ load: Number(s.load) || 0, reps: Number(s.reps), rpe: s.rpe ?? null, type: s.type })); }

// ---------- records ----------

function recordOver(list) {
  const rec = { sessions: list.length, bestE1rm: null, heaviest: null, mostReps: {}, bestVolume: null };
  for (const e of list) {
    let vol = 0;
    for (const s of e.sets) {
      vol += s.load * s.reps;
      const v = e1rm(s.load, s.reps);
      if (v > 0 && (!rec.bestE1rm || v > rec.bestE1rm.value)) rec.bestE1rm = { value: v, load: s.load, reps: s.reps, date: e.date, workoutId: e.workoutId };
      if (!rec.heaviest || s.load > rec.heaviest.load) rec.heaviest = { load: s.load, reps: s.reps, date: e.date, workoutId: e.workoutId };
      const k = String(s.load);
      if (!rec.mostReps[k] || s.reps > rec.mostReps[k].reps) rec.mostReps[k] = { load: s.load, reps: s.reps, date: e.date, workoutId: e.workoutId };
    }
    if (!rec.bestVolume || vol > rec.bestVolume.value) rec.bestVolume = { value: vol, date: e.date, workoutId: e.workoutId };
  }
  return rec;
}

/** Records of a lift over its non-deload exposures in the unit of its latest exposure. */
export function liftRecords(state, exerciseId) {
  const list = exposures(state, exerciseId);
  if (!list.length) return { unit: null, sessions: 0, bestE1rm: null, heaviest: null, mostReps: [], bestVolume: null, history: [] };
  const unit = list[0].unit;
  const same = list.filter((e) => e.unit === unit);
  const rec = recordOver(same);
  return {
    unit, sessions: same.length, bestE1rm: rec.bestE1rm, heaviest: rec.heaviest,
    mostReps: Object.values(rec.mostReps).sort((a, b) => b.load - a.load), bestVolume: rec.bestVolume,
    history: same.map((e) => ({ workoutId: e.workoutId, date: e.date, unit: e.unit, sets: e.sets, e1rm: Math.max(0, ...e.sets.map((s) => e1rm(s.load, s.reps))) }))
  };
}

/** PRs set by a workout against everything before it (same unit, deloads excluded). A first session sets no PR. */
export function prs(state, workout) {
  const out = [];
  if (!workout || workout.deload) return out;
  // One lift in two entries of this workout is one exposure, as in exposures() and the records (Astra final review:
  // a volume PR split over two entries was missed).
  const byLift = new Map();
  for (const x of workout.exercises || []) {
    if (x.deload) continue;
    const sets = workingOf(x);
    if (!sets.length) continue;
    if (byLift.has(x.exerciseId)) byLift.get(x.exerciseId).sets.push(...sets);
    else byLift.set(x.exerciseId, { x, sets: sets.slice() });
  }
  for (const { x, sets } of byLift.values()) {
    const prior = exposures(state, x.exerciseId).filter((e) => e.workoutId !== workout.id && e.unit === workout.unit && isBefore(state, e, workout));
    if (!prior.length) continue;
    const rec = recordOver(prior);
    const ex = exerciseById(state, x.exerciseId);
    const name = ex ? ex.name : x.name || "";
    const today = recordOver([{ sets, date: workout.date, workoutId: workout.id }]);
    if (today.bestE1rm && (!rec.bestE1rm || today.bestE1rm.value > rec.bestE1rm.value + 1e-9)) {
      out.push({ exerciseId: x.exerciseId, name, kind: "e1rm", value: today.bestE1rm.value, previous: rec.bestE1rm ? rec.bestE1rm.value : 0, load: today.bestE1rm.load, reps: today.bestE1rm.reps });
    }
    if (today.heaviest && rec.heaviest && today.heaviest.load > rec.heaviest.load) {
      out.push({ exerciseId: x.exerciseId, name, kind: "heaviest", value: today.heaviest.load, previous: rec.heaviest.load, load: today.heaviest.load, reps: today.heaviest.reps });
    }
    for (const k of Object.keys(today.mostReps)) {
      const t = today.mostReps[k], p = rec.mostReps[k];
      if (p && t.reps > p.reps) out.push({ exerciseId: x.exerciseId, name, kind: "reps", value: t.reps, previous: p.reps, load: t.load, reps: t.reps });
    }
    if (today.bestVolume && rec.bestVolume && today.bestVolume.value > rec.bestVolume.value) {
      out.push({ exerciseId: x.exerciseId, name, kind: "volume", value: today.bestVolume.value, previous: rec.bestVolume.value });
    }
  }
  return out;
}

// ---------- Finish ----------

function line(sets, equipment) { return sets.length ? `${fmtLoad(sets[0].load, equipment)} × ${sets.map((s) => s.reps).join("/")}` : ""; }

/** Today against last time: heavier first set, else total reps over the sets both sessions have (prototype cmpLast). */
export function compareWithLast(work, last, kase, unit) {
  if (kase === "baseline" || !last || !last.sets.length) return { k: "base", t: "Baseline" };
  if (kase === "match") return { k: "base", t: "Not compared" };
  if (last.unit !== unit) return { k: "base", t: "Not compared" };
  const w0 = work[0].load, l0 = last.sets[0].load;
  if (w0 > l0) return { k: "up", t: `+${fmtNum(w0 - l0)} ${unit}` };
  if (w0 < l0) return { k: "same", t: "Lighter today", lighter: true };
  const n = Math.min(work.length, last.sets.length);
  let d = 0;
  for (let i = 0; i < n; i++) d += work[i].reps - last.sets[i].reps;
  if (d > 0) return { k: "up", t: `+${d} rep${d > 1 ? "s" : ""}` };
  if (d === 0) return work.length > last.sets.length ? { k: "up", t: "+1 set" } : { k: "same", t: "Matched" };
  return { k: "dn", t: `−${-d} rep${d < -1 ? "s" : ""}` };
}

/** Next-time line. N is always today's total + 1 ("N total reps beats today"). */
export function nextTimeText({ total, kase, deload, addWeight, set1Reps }) {
  if (deload) return "Deload, so not compared. Next time compares with your last normal session.";
  if (addWeight && addWeight.state === "applied" && addWeight.R) {
    return set1Reps >= addWeight.R
      ? `Held ${fmtNum(addWeight.to)}. Next time: ${total + 1} total reps at ${fmtNum(addWeight.to)} beats today.`
      : `Stay at ${fmtNum(addWeight.to)}: aim for ${addWeight.R} on set 1 again.`;
  }
  if (kase === "baseline") return `Baseline logged. Next time: ${total + 1} total reps beats it.`;
  return `Next time: ${total + 1} total reps beats today.`;
}

function headlineOf(rows, prCount, sessionDeload) {
  const c = { up: 0, same: 0, dn: 0 };
  rows.forEach((n) => { if (c[n.cmp.k] !== undefined) c[n.cmp.k]++; });
  // "Lighter today" is compared but is not a match (Astra final review: one lighter lift read "Matched ... every lift").
  const lighter = rows.filter((n) => n.cmp.lighter).length;
  c.same -= lighter;
  const cmpLight = lighter;
  const cmpN = c.up + c.same + c.dn + cmpLight;
  const skipped = rows.filter((n) => n.cmp.k === "skip").length;
  const all = !skipped && cmpN === rows.length && cmpN > 0;
  const ofTxt = (k) => `${k} of ${cmpN} lift${cmpN > 1 ? "s" : ""}${all ? "" : " compared"}`;
  let big = prCount ? `${prCount} new record${prCount > 1 ? "s" : ""}${c.up ? ` · beat last time on ${ofTxt(c.up)}` : ""}`
    : c.up ? `Beat last time on ${ofTxt(c.up)}`
    : c.same && !c.dn && !cmpLight && all ? "Matched last time on every lift"
    : c.same ? `Matched last time on ${ofTxt(c.same)}` : "Logged and saved";
  const dl = rows.filter((n) => n.cmp.k === "deload").length;
  const deloadOnly = dl && !cmpN && !prCount;
  if (deloadOnly) big = sessionDeload ? "Deload session logged" : "Deload logged";
  const sub = deloadOnly ? "Lighter on purpose. It stays out of your records and trends, and next time compares with your last normal session."
    : prCount ? "A new best is the work paying off. Next time starts from here."
    : c.up ? "Small wins add up: every rep over last time is progress you can see."
    : c.same && !c.dn && !cmpLight && all ? "Holding steady is how strength is kept. The next best is built on days like this."
    : c.dn || cmpLight ? "Some days are lighter. That is normal, and the plan for next time stays the same."
    : "Every set you log is the starting line for next time.";
  return { headline: big, sub, counts: { ...c, lighter: cmpLight, compared: cmpN, skipped, all } };
}

/**
 * Finish screen data. opts (from finishWorkout): skipped: [{exerciseId, name}], goals: {[entryId]: {kase, addWeight}}.
 * Without opts the comparison falls back to history alone (a past workout viewed later).
 */
export function summary(state, workout, opts = {}) {
  const goals = opts.goals || {};
  const exercises = [];
  let sets = 0;
  const prList = prs(state, workout);
  for (const x of workout.exercises || []) {
    const work = workingOf(x);
    if (!work.length) continue;
    sets += work.length;
    const ex = exerciseById(state, x.exerciseId);
    const equipment = ex ? ex.equipment : "other";
    const name = ex ? ex.name : x.name || "";
    const deload = !!(x.deload || workout.deload);
    const last = lastTime(state, x.exerciseId, { templateId: workout.templateId, today: workout.date, before: workout });
    const g = goals[x.id] || goals[x.exerciseId] || {};
    const kase = g.kase || (last ? "beat" : "baseline");
    const total = work.reduce((a, s) => a + s.reps, 0);
    exercises.push({
      exerciseId: x.exerciseId, entryId: x.id || null, name, deload, line: line(work, equipment),
      last: last ? line(last.sets, equipment) : "",
      cmp: deload ? { k: "deload", t: "Deload" } : compareWithLast(work, last, kase, workout.unit),
      next: nextTimeText({ total, kase, deload, addWeight: g.addWeight || null, set1Reps: work[0].reps }),
      pr: prList.some((p) => p.exerciseId === x.exerciseId)
    });
  }
  for (const s of opts.skipped || []) {
    const ex = exerciseById(state, s.exerciseId);
    const last = lastTime(state, s.exerciseId, { templateId: workout.templateId, today: workout.date, before: workout });
    const name = s.name || (ex ? ex.name : "");
    exercises.push({ exerciseId: s.exerciseId, entryId: s.entryId || null, name, deload: false, line: "", last: "", cmp: { k: "skip", t: "Not done" }, pr: false,
      next: `Not done today. Next time it is planned from ${last ? `your last session, ${line(last.sets, ex ? ex.equipment : "other")}` : "a baseline"}.` });
  }
  const prCount = new Set(prList.map((p) => p.exerciseId)).size;
  const head = headlineOf(exercises, prCount, !!workout.deload);
  return {
    workoutId: workout.id, name: workout.name, date: workout.date, durationSec: workout.durationSec || 0,
    sets, volume: volume(workout), prs: prList, prCount, exercises, headline: head.headline, sub: head.sub, counts: head.counts,
    deload: !!workout.deload
  };
}

// ---------- History tab ----------

export function historyCards(state) {
  return sortedWorkouts(state).slice().reverse().map((w) => {
    const p = prs(state, w);
    return {
      id: w.id, name: w.name, date: w.date, startedAt: w.startedAt || null, durationSec: w.durationSec || 0, unit: w.unit,
      templateId: w.templateId || null, source: w.source || "app", deload: !!w.deload, volume: volume(w),
      prCount: new Set(p.map((x) => x.exerciseId)).size,
      exercises: (w.exercises || []).map((x) => {
        const work = workingOf(x);
        const ex = exerciseById(state, x.exerciseId);
        const b = bestSet(work);
        return { exerciseId: x.exerciseId, entryId: x.id || null, name: ex ? ex.name : x.name || "", deload: !!(x.deload || w.deload), workingSets: work.length,
          best: b ? { load: b.load, reps: b.reps } : null, text: work.length ? `${work.length} × ${b ? `${fmtLoad(b.load, ex && ex.equipment)} × ${b.reps}` : ""}` : "No working sets logged" };
      })
    };
  });
}
