// Derived data for the views, memoized per state object (state is never mutated, so identity is a safe key).
// Coach calls are advisory: each is wrapped and falls back, so the coach can never break a screen.

import * as C from "../lib/commands.js";
import * as coach from "../lib/coach.js";
import * as H from "../lib/history.js";
import { daysBetween, exerciseById, isWorkingType, normalizeName } from "../lib/model.js";
import { firstSentenceLower, fw } from "./format.js";

export function safe(fn, fallback) {
  try { const v = fn(); return v === undefined ? fallback : v; } catch { return fallback; }
}

const MEMO = new WeakMap();
function cached(state, key, fn) {
  let m = MEMO.get(state);
  if (!m) { m = new Map(); MEMO.set(state, m); }
  if (!m.has(key)) m.set(key, fn());
  return m.get(key);
}

export const coachOn = (state) => !!(state && state.settings && state.settings.coach);

export function pick(state, today) { return cached(state, "pick:" + today, () => C.coachPick(state, today)); }
export function homeNotices(state, today) { return coachOn(state) ? cached(state, "notices:" + today, () => C.homeNotices(state, today) || []) : []; }
export function cards(state) { return cached(state, "cards", () => safe(() => H.historyCards(state), [])); }
export function records(state, exerciseId) { return cached(state, "rec:" + exerciseId, () => safe(() => H.liftRecords(state, exerciseId), null)); }
export function exposures(state, exerciseId) { return cached(state, "exp:" + exerciseId, () => safe(() => H.exposures(state, exerciseId), [])); }

/** Lift status (coach preview only): {status: progressing | holding | stalled | new, ...} or null. */
export function statusOf(state, exerciseId) {
  if (!coachOn(state)) return null;
  return cached(state, "st:" + exerciseId, () => safe(() => coach.liftStatus(state, exerciseId), null));
}
export const STATUS_KEY = { progressing: "up", holding: "hold", stalled: "flag", new: "other" };

export function templateById(state, id) { return (state.templates || []).find((t) => t.id === id) || null; }
export function templateIndex(state, id) { return (state.templates || []).findIndex((t) => t.id === id); }
/** Badge colour index for a workout or template: its template's position, else by name. */
export function badgeIndex(state, templateId, name) {
  let k = templateId ? templateIndex(state, templateId) : -1;
  if (k < 0 && name) k = (state.templates || []).findIndex((t) => normalizeName(t.name) === normalizeName(name));
  return k < 0 ? 2 : k % 4;
}

/** Days since each template was last done (by templateId, or a workout with the same name). */
export function lastDoneDays(state, today) {
  return cached(state, "ld:" + today, () => {
    const out = {};
    const byName = new Map((state.templates || []).map((t) => [normalizeName(t.name), t.id]));
    for (const w of state.workouts || []) {
      const id = w.templateId && templateById(state, w.templateId) ? w.templateId : byName.get(normalizeName(w.name));
      if (!id || w.date > today) continue;
      const d = safe(() => Math.max(0, daysBetween(w.date, today)), null);
      if (d !== null && (out[id] === undefined || d < out[id])) out[id] = d;
    }
    return out;
  });
}

export function restsOf(state, exerciseId) { return C.restsFor(state, exerciseId); }

/** About how long a template takes: every set plus its rest plus 45 s of work, to the nearest 5 min. */
export function tplMins(state, tpl) {
  let sec = 0;
  for (const x of tpl.exercises || []) {
    const r = C.restsFor(state, x.exerciseId);
    for (let i = 0; i < (x.warmups || 0); i++) sec += C.restAt(r, "warm", i) + 45;
    for (let i = 0; i < (x.sets || 0); i++) sec += C.restAt(r, "work", i) + 45;
  }
  return Math.max(5, Math.round(sec / 60 / 5) * 5);
}

/** The workout a template would start right now, built by the same command Start runs (so the plan card matches). */
export function preview(state, templateId, today) {
  return cached(state, "pv:" + templateId + ":" + today, () => {
    const draft = safe(() => C.startWorkout(state, { templateId, now: Date.now() }), null);
    return draft ? { draft, view: C.viewDraft(draft) } : null;
  });
}

export function stepOf(state, exerciseId, templateStep, unit) {
  return safe(() => coach.stepFor(state, exerciseId, { templateStep, unit }), 5);
}

/** Template band for a lift: the template's own, else the exercise's. */
export function bandOf(state, templateId, exerciseId) {
  const t = templateId ? templateById(state, templateId) : null;
  const x = t && t.exercises.find((e) => e.exerciseId === exerciseId);
  if (x && Array.isArray(x.band)) return x.band;
  const e = exerciseById(state, exerciseId);
  return e && Array.isArray(e.band) ? e.band : null;
}

const shortReason = (s) => String(s || "").replace(/, so .*$/, "").replace(/\.$/, "");

/**
 * The plan line under an exercise on the plan card: {tone, label, text} or null.
 * With the coach off only facts are shown (deload, baseline, a different set count); goals stay hidden (spec §5).
 */
export function planDiff(ex, v, coachIsOn) {
  if (ex.deload && v.deload) return { tone: "grey", label: "Deload", text: `${v.deload.keep} of ${v.deload.n} set${v.deload.n === 1 ? "" : "s"}, ${firstSentenceLower(v.deload.how)}` };
  const plan = ex.plan || {};
  const work = ex.rows.filter((r) => isWorkingType(r.type));
  const held = work.filter((r) => r.slot !== null && r.slot !== undefined).length;
  const lastN = plan.last ? plan.last.sets.length : 0;
  if (plan.kase === "baseline") return { tone: "blue", label: "Baseline", text: plan.last ? `Last time was logged in ${plan.last.unit}` : "No earlier sessions" };
  if (!coachIsOn) return work.length !== lastN ? { tone: "grey", label: "Note", text: `${work.length} set${work.length === 1 ? "" : "s"} today (${lastN} last time)` } : null;
  if ((v.reasons || []).length) return { tone: "grey", label: "Match last time", text: shortReason(v.reasons[0]) };
  if (held < lastN) return { tone: "grey", label: "Match last time", text: `${held} set${held === 1 ? "" : "s"} today (${lastN} last time)` };
  if (work.length > lastN) return { tone: "grey", label: "Extra set", text: `${work.length} sets today (${lastN} last time) · set ${lastN + 1}${work.length - lastN > 1 ? "–" + work.length : ""} not compared` };
  if (v.addWeight) {
    const a = v.addWeight;
    return { tone: "gold", label: "Weight option", text: `${fw(a.from)} → ${fw(a.to)}${a.perSide ? ` (+${fw(a.perSide)} a side)` : ""}${a.state === "applied" ? " · applied" : ""}` };
  }
  if (v.coarse && v.coarse.text) return { tone: "grey", label: "Note", text: v.coarse.text };
  return null;
}

/** "185 × 9/7/6 <small>3 sets</small>" for the plan card, from the same placeholders the workout shows. */
export function planNums(ex, v, band, loadTxtFn) {
  const rows = ex.rows.map((r, i) => ({ r, vr: v.rows[i] })).filter((x) => isWorkingType(x.r.type));
  const n = rows.length;
  if (ex.deload && v.deload) {
    const kept = rows.slice(0, v.deload.keep).map((x) => x.vr && x.vr.placeholder).filter((p) => p && p.reps !== null && p.reps !== undefined);
    if (kept.length) return `${loadTxtFn(kept[0].load)} × ${kept.map((p) => p.reps).join("/")} <small>${v.deload.keep} of ${n} set${n === 1 ? "" : "s"}</small>`;
  }
  const sets = ` <small>${n} set${n === 1 ? "" : "s"}</small>`;
  const slotted = rows.filter((x) => x.r.slot !== null && x.r.slot !== undefined && x.vr && x.vr.placeholder && x.vr.placeholder.reps !== null);
  if (!slotted.length || ex.plan.kase === "baseline") return (band ? `${band[0]}–${band[1]} reps` : "Baseline") + sets;
  const extra = n - slotted.length;
  // One load for every set reads "355 × 4/6"; mixed loads list each set, so the card never hides a change (Terra r2).
  const loads = slotted.map((x) => x.vr.placeholder.load);
  if (loads.some((l) => l !== loads[0])) return `${slotted.map((x) => `${loadTxtFn(x.vr.placeholder.load)} × ${x.vr.placeholder.reps}`).join(", ")}${extra > 0 ? " +" + extra : ""}${sets}`;
  return `${loadTxtFn(slotted[0].vr.placeholder.load)} × ${slotted.map((x) => x.vr.placeholder.reps).join("/")}${extra > 0 ? " +" + extra : ""}${sets}`;
}
