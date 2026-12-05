// Finish screen (prototype finishHTML) from history.summary, plus "Update the template?" (prototype buildSummary diffs).

import * as C from "../lib/commands.js";
import { isWorkingType } from "../lib/model.js";
import { app } from "./ctx.js";
import * as D from "./data.js";
import { durTxt, esc, fmtDate, fmtN, fw, plural } from "./format.js";
import { ic } from "./icons.js";

/**
 * What Update would change in the template, read off the same plan Update writes (C.templateUpdatePlan), so the
 * offer never omits or invents a change (Terra r9-r11). Loads are not listed: templates hold sets, not loads.
 */
export function templateDiffs(state, draft) {
  const diffs = [];
  const { old: t, entries } = C.templateUpdatePlan(state, draft);
  if (!t) {
    if (entries.length) diffs.push(entries.length === 1 ? "Save this exercise as a new template" : "Save these " + entries.length + " exercises as a new template");
    return diffs;
  }
  const nameOf = (id) => { const e = state.exercises.find((x) => x.id === id); return e ? e.name : "Exercise"; };
  const idByName = (name) => { const e = state.exercises.find((x) => x.name === name); return e ? e.id : null; };
  // The template lift a swapped-in entry replaces: follow the swap chain back (Bench → Squat → Row gives Bench).
  const originOf = (ex) => {
    let name = ex.swappedFrom || null;
    for (let guard = 0; name && guard < 20; guard++) {
      const mid = draft.exercises.find((e) => e.name === name && e.swappedTo && e.swappedFrom && e.swappedFrom !== name);
      if (!mid) break;
      name = mid.swappedFrom;
    }
    return name;
  };
  // A template slot by name; with the same lift in the template twice, which one ("the first Bench Press").
  const ORD = ["first", "second", "third", "fourth", "fifth"];
  const slotName = (i) => {
    const id = t.exercises[i].exerciseId;
    const same = t.exercises.map((e, k) => (e.exerciseId === id ? k : -1)).filter((k) => k >= 0);
    const n = same.indexOf(i);
    return same.length > 1 && n < ORD.length ? "the " + ORD[n] + " " + nameOf(id) : nameOf(id);
  };
  // Which template copy an entry still holding its own lift's slot is: " (first)" when the lift is there twice.
  const ordOf = (i) => {
    const id = t.exercises[i].exerciseId;
    const same = t.exercises.map((e, k) => (e.exerciseId === id ? k : -1)).filter((k) => k >= 0);
    const n = same.indexOf(i);
    return same.length > 1 && n < ORD.length ? " (" + ORD[n] + ")" : "";
  };
  const claimed = new Set(entries.filter((x) => x.prevIndex !== null).map((x) => x.prevIndex));
  entries.forEach((x) => { if (x.swapSlot !== null && x.swapSlot !== undefined) claimed.add(x.swapSlot); });
  const slots = entries.map((x) => {
    if (x.prevIndex !== null) return { slot: x.prevIndex, swapFrom: null };
    if (x.swapSlot !== null && x.swapSlot !== undefined) return { slot: x.swapSlot, swapFrom: slotName(x.swapSlot) };
    const origin = originOf(x.ex);
    const oid = origin ? idByName(origin) : null;
    const slot = oid ? t.exercises.findIndex((e, i) => e.exerciseId === oid && !claimed.has(i)) : -1;
    if (slot >= 0 && origin !== x.ex.name) { claimed.add(slot); return { slot, swapFrom: origin }; }
    return { slot: null, swapFrom: null };
  });
  entries.forEach((x, i) => {
    const s = slots[i];
    if (s.swapFrom) diffs.push("Swap " + s.swapFrom + " → " + x.ex.name);
    if (s.slot === null) { diffs.push("Add " + x.ex.name + (t.exercises.some((e) => e.exerciseId === x.ex.exerciseId) ? " (again)" : "")); return; }
    const tex = t.exercises[s.slot];
    const label = s.swapFrom ? x.ex.name : x.ex.name + ordOf(s.slot); // "Bench Press (Barbell) (first)" with duplicates (Terra r13)
    if (x.out.sets !== tex.sets) diffs.push(label + ": " + plural(x.out.sets, "set") + " (template has " + tex.sets + ")");
    if ((x.out.warmups || 0) !== (tex.warmups || 0)) diffs.push(label + ": " + plural(x.out.warmups || 0, "warm-up") + " (template has " + (tex.warmups || 0) + ")");
  });
  const slotted = entries.map((x, i) => ({ x, slot: slots[i].slot })).filter((y) => y.slot !== null);
  if (slotted.some((y, i) => i > 0 && y.slot < slotted[i - 1].slot)) diffs.push("New order: " + slotted.map((y) => y.x.ex.name + (y.x.prevIndex !== null ? ordOf(y.slot) : "")).join(", "));
  t.exercises.forEach((e, i) => { if (!claimed.has(i)) diffs.push("Remove " + slotName(i)); });
  // Which lifts are paired, independent of order; a swapped-in lift stands for the slot it took (Terra r7).
  const keyOfEntry = (i) => (slots[i].slot !== null ? t.exercises[slots[i].slot].exerciseId : entries[i].out.exerciseId);
  const pairs = (list, keyOf) => {
    const out = [];
    for (let i = 0; i < list.length;) {
      let j = i + 1;
      while (list[i].superset && j < list.length && list[j].superset === list[i].superset) j++;
      if (j - i > 1) out.push(list.slice(i, j).map((_, k) => keyOf(i + k)).sort().join("+"));
      i = j;
    }
    return out.sort().join(",");
  };
  if (pairs(entries.map((x) => x.out), keyOfEntry) !== pairs(t.exercises, (i) => t.exercises[i].exerciseId)) diffs.push("Supersets changed");
  return diffs;
}

const prText = (p, unit) => {
  if (p.kind === "e1rm") return fw(p.load) + " × " + p.reps + " (est. 1RM " + Math.round(p.value) + ", was " + Math.round(p.previous) + ")";
  if (p.kind === "heaviest") return "Heaviest set " + fw(p.value) + " " + unit + " × " + p.reps + " (was " + fw(p.previous) + ")";
  if (p.kind === "reps") return p.value + " reps at " + fw(p.load) + " (was " + p.previous + ")";
  return "Volume " + fmtN(p.value) + " " + unit + " (was " + fmtN(p.previous) + ")";
};

export function finishHTML() {
  const f = app.ui.summary;
  if (!f) return "";
  const s = f.summary, w = f.workout, unit = w.unit;
  const c = s.counts || { up: 0, same: 0, dn: 0 };
  const cmpN = (c.up || 0) + (c.same || 0) + (c.dn || 0), win = (c.up || 0) > 0 || s.prCount > 0;
  const dots = s.exercises.filter((n) => ["up", "same", "dn"].includes(n.cmp.k)).map((n) => '<i class="' + n.cmp.k + '" title="' + esc(n.name) + '"></i>').join("");
  let confetti = "";
  if (win) for (let k = 0; k < 18; k++) confetti += '<i style="left:' + ((k * 37) % 100) + "%;animation-delay:" + ((k % 6) * 0.08).toFixed(2) + "s;--r:" + ((k * 53) % 360) + "deg;--x:" + (((k * 29) % 40) - 20) + 'px" class="cf' + (k % 3) + '"></i>';
  // one record card per lift, its strongest record first
  const byLift = new Map();
  for (const p of s.prs || []) { if (!byLift.has(p.exerciseId)) byLift.set(p.exerciseId, []); byLift.get(p.exerciseId).push(p); }
  const rank = { e1rm: 0, heaviest: 1, reps: 2, volume: 3 };
  const prs = byLift.size ? '<h2 class="h2">New records</h2>' + [...byLift.values()].map((list) => {
    const p = list.slice().sort((a, b) => rank[a.kind] - rank[b.kind])[0];
    return '<div class="prcard"><span class="pri">' + ic("trophy", "s") + "</span><div><b>" + esc(p.name) + '</b><span class="num">' + esc(prText(p, unit)) + "</span></div></div>";
  }).join("") : "";
  const arrow = { up: "aup", dn: "adown", same: "flat", base: "spark", skip: null, deload: "deload" };
  const nt = s.exercises.length ? '<h2 class="h2">Every lift · next time</h2><ul class="fx-list card">' + s.exercises.map((n) =>
    '<li class="fx ' + n.cmp.k + '"><div class="fx-h"><b>' + esc(n.name) + "</b>" + (n.pr ? '<span class="cpill gold">' + ic("trophy", "s") + "PR</span>" : "") + '<span class="fxc ' + n.cmp.k + '">' + (arrow[n.cmp.k] ? ic(arrow[n.cmp.k], "s") : "") + esc(n.cmp.t) + "</span></div>"
    + (n.line ? '<div class="fx-l num">' + esc(n.line) + (n.last ? "<span>last time " + esc(n.last) + "</span>" : "") + "</div>" : "")
    + '<div class="fx-n">' + ic("next", "s") + "<span>" + esc(n.next) + "</span></div></li>").join("") + "</ul>" : "";
  let tq = "";
  if (f.diffs.length) {
    tq = '<h2 class="h2">' + (f.tplName ? "Update the template?" : "Save as a template?") + '</h2><div class="card tplq">';
    if (f.tplAnswer) tq += '<p style="margin:0">' + ic("check", "s") + " " + esc(f.tplAnswer) + "</p>";
    else tq += '<p style="margin:0" class="muted">This workout differed from ' + (f.tplName ? esc(f.tplName) : "any template") + ":</p><ul>" + f.diffs.map((d) => "<li>" + esc(d) + "</li>").join("") + '</ul><div class="actions"><button class="btn btn-accent" data-act="tpl-update">' + (f.tplName ? "Update " + esc(f.tplName) : "Save template") + '</button><button class="btn btn-quiet" data-act="tpl-keep">' + (f.tplName ? "Keep as is" : "Not now") + "</button></div>";
    tq += "</div>";
  }
  const kpi = (icon, label, val, gold) => '<div class="kpi' + (gold ? " gold" : "") + '"><span class="ki">' + ic(icon, "s") + "</span><span>" + label + '</span><b class="num">' + val + "</b></div>";
  return '<section class="finish" role="dialog" aria-modal="true" aria-label="Workout complete"><div class="fin-hero">' + (confetti ? '<div class="confetti" aria-hidden="true">' + confetti + "</div>" : "") + '<span class="fin-badge">' + ic(win ? "trophy" : "check") + '</span><p class="hk">' + esc(w.name) + " · " + fmtDate(w.date) + "</p><h1>Workout done</h1>"
    + '<p class="fin-big">' + esc(s.headline) + "</p>" + (cmpN ? '<div class="fin-dots" aria-hidden="true">' + dots + "</div>" : "") + '<p class="fin-sub">' + esc(s.sub) + "</p></div>"
    + '<div class="kpis">' + kpi("clock", "Duration", durTxt(s.durationSec)) + kpi("check", "Sets", s.sets) + kpi("weight", "Volume", fmtN(s.volume) + " " + esc(unit)) + kpi("trophy", "PRs", s.prCount, s.prCount > 0) + "</div>"
    + prs + nt + tq + '<div style="height:20px"></div><button class="btn btn-accent btn-big" data-act="finish-done">Done</button></section>';
}
