// History tab (prototype historyView) from history.historyCards, and the edit sheet for a past workout.

import { prs } from "../lib/history.js";
import { addDays, weekStart } from "../lib/model.js";
import { app } from "./ctx.js";
import * as D from "./data.js";
import { daysAgo, durTxt, esc, fmtDate, fmtN, fmtShort, initials, setTxt, todayStr } from "./format.js";
import { ic } from "./icons.js";
import { head } from "./parts.js";

function card(state, c, today) {
  const w = state.workouts.find((x) => x.id === c.id);
  const prLifts = new Set(D.safe(() => prs(state, w), []).map((p) => p.exerciseId));
  const ago = daysAgo(c.date, today);
  const eqOf = (id) => { const e = state.exercises.find((x) => x.id === id); return e ? e.equipment : "other"; };
  const rows = c.exercises.filter((x) => x.workingSets > 0).map((x) => {
    const pr = prLifts.has(x.exerciseId);
    return '<li><button class="hx" data-act="lift" data-id="' + esc(x.exerciseId) + '" data-tab="history" data-date="' + esc(c.date) + '" aria-label="' + esc(x.name) + ' history"><span class="tt"><b>' + esc(x.name) + (x.deload ? '<span class="cpill grey sm">Deload</span>' : "") + (pr ? '<span class="cpill gold sm">' + ic("trophy", "s") + "PR</span>" : "") + "</b><span>" + x.workingSets + " set" + (x.workingSets === 1 ? "" : "s") + "</span></span>"
      + '<span class="hx-v num">' + (x.best ? setTxt(x.best.load, x.best.reps, eqOf(x.exerciseId)) : "—") + "</span>" + ic("next", "s chev") + "</button></li>";
  }).join("");
  return '<article class="card hcard"><div class="hh"><span class="tbadge b' + D.badgeIndex(state, c.templateId, c.name) + '">' + esc(initials(c.name)) + '</span><div style="flex:1;min-width:0"><h3>' + esc(c.name) + (c.deload ? ' <span class="cpill grey sm">' + ic("deload", "s") + "Deload</span>" : "") + '</h3><div class="date">' + fmtDate(c.date) + (ago === 0 ? " · today" : ago === 1 ? " · yesterday" : " · " + ago + " days ago") + "</div></div>"
    + '<button class="icon-btn" data-act="hist-menu" data-id="' + esc(c.id) + '" aria-label="Edit or delete">' + ic("more") + "</button></div>"
    + '<div class="hstats num">' + (c.durationSec ? "<span>" + ic("clock", "s") + durTxt(c.durationSec) + "</span>" : "") + "<span>" + ic("weight", "s") + fmtN(c.volume) + " " + esc(c.unit) + "</span>" + (c.prCount ? '<span class="gold">' + ic("trophy", "s") + c.prCount + " PR" + (c.prCount > 1 ? "s" : "") + "</span>" : "") + "</div>"
    + '<div class="hx-h"><span>Exercise</span><span>Best set</span></div><ul class="hxl">' + (rows || '<li class="hx-none">No working sets logged</li>') + "</ul></article>";
}

export function historyView() {
  const { state, ui } = app;
  const today = todayStr();
  const all = D.cards(state);
  const shown = all.slice(0, ui.histLimit);
  const thisWk = weekStart(today), lastWk = addDays(thisWk, -7);
  const label = (k) => (k === thisWk ? "This week" : k === lastWk ? "Last week" : fmtShort(k) + " – " + fmtShort(addDays(k, 6)));
  const groups = [];
  let cur = null;
  shown.forEach((c) => { const k = weekStart(c.date); if (!cur || cur.k !== k) { cur = { k, items: [] }; groups.push(cur); } cur.items.push(c); });
  const month = all.filter((c) => daysAgo(c.date, today) < 30);
  const unit = state.settings.units;
  const secs = month.reduce((a, c) => a + (c.durationSec || 0), 0), vol = month.filter((c) => c.unit === unit).reduce((a, c) => a + c.volume, 0);
  const sum = all.length ? '<div class="hsum"><div><b class="num">' + month.length + "</b><span>workouts</span></div><div><b class=\"num\">" + Math.round(secs / 3600) + " h</b><span>training</span></div><div><b class=\"num\">" + fmtN(vol / 1000) + "k</b><span>" + esc(unit) + " lifted</span></div></div>" : "";
  const list = groups.map((g) => '<h2 class="h2">' + label(g.k) + '<span class="count num">' + g.items.length + "</span></h2>" + g.items.map((c) => card(state, c, today)).join("")).join("");
  const more = all.length > shown.length ? '<button class="btn btn-quiet btn-big" data-act="hist-more">Show older workouts (' + (all.length - shown.length) + ")</button>" : "";
  return '<main class="page"><header class="top"><div style="flex:1"><p class="kicker">Last 30 days</p><h1>History</h1></div></header>' + sum
    + (list ? list + more : '<div class="empty card">' + ic("history") + "<b>No workouts yet</b><span>Finished workouts show up here.</span></div>") + "</main>";
}

/** Edit sheet: every set's weight and reps; Save writes through commands.editWorkout. */
export function editBody(m) {
  const d = m.draft;
  return head("Edit " + d.name) + '<div class="modal-body"><p class="muted" style="margin:0">' + fmtDate(d.date) + " · " + esc(d.unit) + "</p>" + d.exercises.map((x, ei) => {
    let n = 0;
    return '<div class="edit-ex"><b>' + esc(x.name) + "</b>" + x.sets.map((s, si) => {
      const lab = s.type === "W" ? "W" : s.type === "D" ? "D" : String(++n);
      return '<div class="edit-set"><span>' + lab + '</span><input class="c-in num" inputmode="decimal" aria-label="Weight, ' + esc(x.name) + " set " + lab + '" data-key="edit:' + ei + ":" + si + ':load" value="' + esc(s.load) + '"><span>×</span><input class="c-in num" inputmode="numeric" aria-label="Reps, ' + esc(x.name) + " set " + lab + '" data-key="edit:' + ei + ":" + si + ':reps" value="' + esc(s.reps) + '"><input class="c-in num rpe" inputmode="decimal" placeholder="RPE" aria-label="RPE, ' + esc(x.name) + " set " + lab + '" data-key="edit:' + ei + ":" + si + ':rpe" value="' + esc(s.rpe) + '"></div>';
    }).join("") + "</div>";
  }).join("") + '<div class="actions" style="margin-top:20px"><button class="btn btn-accent" data-act="edit-save">Save</button><button class="btn btn-quiet" data-act="close-modal">Cancel</button></div></div>';
}
