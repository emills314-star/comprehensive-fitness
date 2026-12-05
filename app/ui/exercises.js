// Exercises tab (prototype exercisesView), the lift page (prototype liftView / chartSVG / liftHistoryHTML),
// the "Create exercise" sheet and the lifts sheet (coach preview). Records and charts come from history.liftRecords.

import { e1rm } from "../lib/history.js";
import { EQUIPMENT } from "../lib/model.js";
import { app } from "./ctx.js";
import * as D from "./data.js";
import { equipLabel, esc, fmtDate, fmtN, fmtShort, fw, isBodyweight, loadTxt, setTxt, plural, setsTxt } from "./format.js";
import { LSTAT, liftsBy } from "./home.js";
import { ic } from "./icons.js";
import { chip, evPill, head } from "./parts.js";

/** Status chip for a lift: its coach status with the preview on, else how many sessions it has. */
function liftChip(state, e) {
  const n = D.exposures(state, e.id).length;
  const st = D.statusOf(state, e.id);
  if (st && n) {
    if (st.status === "progressing") return chip("Progressing", "up");
    if (st.status === "holding") return chip("Holding", "neutral");
    if (st.status === "stalled") return chip("No new best in " + st.since, "outline");
    return chip("Not rated yet", "outline");
  }
  return n ? chip(n + " session" + (n === 1 ? "" : "s"), "neutral") : chip("New", "outline");
}

export function exercisesView() {
  const { state, ui } = app;
  const q = ui.q.trim().toLowerCase();
  const items = state.exercises.filter((e) => !e.archived && (!q || e.name.toLowerCase().includes(q) || equipLabel(e.equipment).toLowerCase().includes(q)))
    .slice().sort((a, b) => a.name.localeCompare(b.name))
    .map((e) => {
      const ex = D.exposures(state, e.id);
      return '<li><button class="li" data-act="lift" data-id="' + esc(e.id) + '"><span class="t"><b>' + esc(e.name) + "</b><span>" + esc(equipLabel(e.equipment)) + (ex.length ? " · last " + fmtShort(ex[0].date) : " · no sessions yet") + "</span></span>" + liftChip(state, e) + "</button></li>";
    }).join("");
  const none = !state.exercises.length
    ? '<li class="empty"><span class="eic">' + ic("dumbbell") + "</span><b>No exercises yet</b><span>Import from Strong, or tap Create to add one.</span></li>"
    : '<li class="empty"><span class="eic">' + ic("search") + "</span><b>No exercise matches “" + esc(ui.q.trim()) + "”</b><span>Check the spelling, or tap Create to add it.</span></li>";
  return '<main class="page"><header class="top"><h1 style="flex:1">Exercises</h1><button class="pillbtn" data-act="create-ex" data-from="lib">' + ic("plus", "s") + " Create</button></header>"
    + '<label class="search">' + ic("search", "s") + '<span class="sr">Search exercises</span><input data-key="libq" type="search" placeholder="Search" value="' + esc(ui.q) + '" autocomplete="off"></label>'
    + '<ul class="list">' + (items || none) + "</ul></main>";
}

// ---------- lift page ----------

/** Set-1 estimated 1RM per session (best reps for bodyweight lifts), oldest first. */
function series(rec, bw) {
  return rec.history.slice().reverse().filter((s) => s.sets.length).map((s) => ({ date: s.date, v: bw ? Math.max(...s.sets.map((x) => x.reps)) : Math.round(e1rm(s.sets[0].load, s.sets[0].reps)) }));
}

function chartSVG(pts, bw, unit) {
  const vals = pts.map((p) => p.v);
  const W0 = 343, H0 = 180, pl = 38, pr = 14, pt = 22, pb = 26;
  const stepY = bw ? 1 : 10;
  let mn = Math.min(...vals), mx = Math.max(...vals);
  mn = Math.floor((mn - stepY) / stepY) * stepY; mx = Math.ceil((mx + stepY / 2) / stepY) * stepY; if (mx === mn) mx = mn + stepY;
  const X = (i) => pl + (W0 - pl - pr) * (vals.length === 1 ? 0.5 : i / (vals.length - 1));
  const Y = (v) => pt + (H0 - pt - pb) * (1 - (v - mn) / (mx - mn));
  let g = "";
  [0, 0.5, 1].forEach((f) => { const v = Math.round(mn + (mx - mn) * f); g += '<line class="gl" x1="' + pl + '" x2="' + (W0 - pr) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '"/><text class="ax" x="' + (pl - 6) + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end">' + v + "</text>"; });
  const bi = vals.indexOf(Math.max(...vals));
  const path = vals.map((v, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1)).join("");
  const dots = vals.map((v, i) => '<circle class="pt' + (i === bi ? " best" : "") + '" cx="' + X(i).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="' + (i === bi ? 4.5 : 3) + '"/>').join("");
  const lx = Math.min(W0 - pr - 4, Math.max(pl + 4, X(bi)));
  return '<svg viewBox="0 0 ' + W0 + " " + H0 + '" role="img" aria-label="' + (bw ? "Best reps" : "Estimated one-rep max in " + unit) + " per session, " + vals[0] + " to " + vals[vals.length - 1] + '">' + g
    + '<path class="ln" d="' + path + '"/>' + dots
    + '<text class="lbl" x="' + lx.toFixed(1) + '" y="' + (Y(vals[bi]) - 10).toFixed(1) + '" text-anchor="' + (bi > vals.length * 0.7 ? "end" : "middle") + '">' + vals[bi] + "</text>"
    + '<text class="ax" x="' + pl + '" y="' + (H0 - 6) + '">' + fmtShort(pts[0].date) + '</text><text class="ax" x="' + (W0 - pr) + '" y="' + (H0 - 6) + '" text-anchor="end">' + fmtShort(pts[pts.length - 1].date) + "</text></svg>";
}

function liftHistoryHTML(e, h, unitOf) {
  const bw = isBodyweight(e.equipment), hi = app.ui.liftDate;
  return '<ol class="lh">' + h.map((sess, i) => {
    const prev = h[i + 1], s1 = sess.sets[0], p1 = prev && prev.unit === sess.unit ? prev.sets[0] : null;
    let delta = "";
    if (p1) {
      if (s1.load !== p1.load) delta = (s1.load > p1.load ? "+" : "−") + fw(Math.abs(s1.load - p1.load)) + " " + sess.unit;
      else if (s1.reps !== p1.reps) { const d = Math.abs(s1.reps - p1.reps); delta = (s1.reps > p1.reps ? "+" : "−") + d + " rep" + (d > 1 ? "s" : ""); }
      else delta = "same";
    }
    const dir = !p1 ? "" : delta === "same" ? "flat" : delta[0] === "+" ? "up" : "down";
    const best = Math.max(0, ...sess.sets.map((x) => e1rm(x.load, x.reps)));
    const isHi = hi && sess.date === hi;
    return '<li class="card lhs' + (isHi ? " hi" : "") + '"' + (isHi ? " data-hi" : "") + '><div class="lhs-h"><div><b>' + fmtDate(sess.date) + "</b><span>" + esc(sess.workoutName || "Workout") + (bw || !best ? "" : " · est. 1RM " + Math.round(best) + " " + esc(unitOf(sess))) + "</span></div>"
      + (dir ? '<span class="dpill ' + dir + '">' + (dir === "up" ? ic("aup", "s") : dir === "down" ? ic("adown", "s") : "") + (delta === "same" ? "Same as before" : esc(delta)) + "</span>" : '<span class="dpill flat">First logged</span>') + "</div>"
      + '<div class="lhs-sets">' + sess.sets.map((x, k) => '<span class="sp num"><i>' + (k + 1) + "</i>" + setTxt(x.load, x.reps, e.equipment) + "</span>").join("") + "</div></li>";
  }).join("") + "</ol>";
}

export function liftView() {
  const { state, ui, draft } = app;
  const e = state.exercises.find((x) => x.id === ui.liftId);
  const back = '<button class="icon-btn round" data-act="back" aria-label="' + (ui.liftFromWorkout && draft ? "Back to workout" : "Back") + '">' + ic("back") + "</button>";
  if (!e) return '<main class="page"><header class="top">' + back + '<h1 class="small">Exercise</h1></header><div class="empty card"><b>This exercise is gone</b></div></main>';
  const bw = isBodyweight(e.equipment);
  const h = D.exposures(state, e.id);
  const rec = D.records(state, e.id);
  const st = D.statusOf(state, e.id);
  const unitOf = (s) => s.unit || state.settings.units;
  if (!h.length || !rec || !rec.sessions) {
    return '<main class="page"><header class="top">' + back + '<div style="flex:1;min-width:0"><h1 class="small">' + esc(e.name) + '</h1><span class="muted" style="font-size:13px">' + esc(equipLabel(e.equipment)) + " · no sessions yet</span></div>" + chip("New", "outline") + "</header>"
      + '<div class="empty card"><span class="eic">' + ic("dumbbell") + "</span><b>No sessions yet</b><span>Its chart, records and history appear after your first workout with it.</span>"
      + (draft ? '<button class="btn btn-accent" data-act="expand" style="margin-top:10px">Back to your workout</button>' : '<button class="btn btn-accent" data-act="tab" data-id="start" style="margin-top:10px">' + ic("play", "s") + " Start a workout</button>") + "</div></main>";
  }
  const unit = rec.unit;
  const top = '<main class="page"><header class="top">' + back + '<div style="flex:1;min-width:0"><h1 class="small">' + esc(e.name) + '</h1><span class="muted" style="font-size:13px">' + esc(equipLabel(e.equipment)) + " · " + h.length + " session" + (h.length === 1 ? "" : "s") + "</span></div>" + liftChip(state, e) + "</header>"
    + '<div class="seg seg2 ltabs" role="tablist"><button data-act="lift-tab" data-id="overview" aria-pressed="' + (ui.liftTab !== "history") + '">Overview</button><button data-act="lift-tab" data-id="history" aria-pressed="' + (ui.liftTab === "history") + '">History</button></div>';
  if (ui.liftTab === "history") return top + liftHistoryHTML(e, h, unitOf) + "</main>";

  let status = "";
  if (st && st.best) {
    let ev = '<li>Best set 1: <b class="num">' + setTxt(st.best.load, st.best.reps, e.equipment) + "</b> on " + fmtShort(st.best.date) + "</li>";
    const since = st.setOneSince || [];
    if (since.length) {
      const same = since.every((s) => s.load === st.best.load);
      ev += '<li>Set 1 since: <b class="num">' + since.map((s) => (same ? s.reps : setTxt(s.load, s.reps, e.equipment))).join(", ") + "</b>" + (same ? " at " + loadTxt(st.best.load, e.equipment) : "") + " — none beat it</li>";
    }
    ev += '<li>A new best: <b class="num">' + setTxt(st.best.load, st.best.reps + 1, e.equipment) + "</b> on set 1</li>";
    const expl = st.status === "holding" ? "Holding is normal. At 6 sessions without a new best the coach suggests one change." : st.status === "stalled" ? "This is an observation, not a failure. The coach may have a suggestion on the Coach tab." : "";
    status = '<section class="card status"><div style="display:flex;justify-content:space-between;align-items:center"><span class="kicker" style="margin:0">Coach status</span></div><div class="obs">' + esc(st.observation) + '</div><ul class="ev">' + ev + "</ul>"
      + (expl ? '<p class="muted" style="margin:8px 0 0;font-size:13px">' + expl + "</p>" : "") + '<div class="tags" style="margin:8px 0 0">' + evPill("[data] your sessions") + chip("Experimental", "exp") + "</div></section>";
  }
  const pts = series(rec, bw);
  const chart = pts.length ? '<h2 class="h2">' + (bw ? "Best reps per session" : "Estimated 1RM, set 1 · " + esc(unit)) + '</h2><div class="card chart">' + chartSVG(pts, bw, unit) + "</div>" : "";
  const mostAtBest = st && st.best ? rec.mostReps.find((m) => m.load === st.best.load) : rec.heaviest ? rec.mostReps.find((m) => m.load === rec.heaviest.load) : null;
  const recs = bw
    ? '<div><span>Most reps, one set</span><b class="num">' + Math.max(...h.filter((s) => s.unit === unit).flatMap((s) => s.sets.map((x) => x.reps))) + '</b><small>bodyweight</small></div><div><span>Sessions logged</span><b class="num">' + rec.sessions + "</b><small>since " + fmtShort(rec.history[rec.history.length - 1].date) + "</small></div>"
    : (rec.bestE1rm ? '<div><span>Est. 1RM</span><b class="num">' + Math.round(rec.bestE1rm.value) + " " + esc(unit) + "</b><small>" + fmtShort(rec.bestE1rm.date) + "</small></div>" : "")
      + (rec.heaviest ? '<div><span>Heaviest set</span><b class="num">' + fw(rec.heaviest.load) + " " + esc(unit) + "</b><small>× " + rec.heaviest.reps + " · " + fmtShort(rec.heaviest.date) + "</small></div>" : "")
      + (mostAtBest ? '<div><span>Most reps at ' + fw(mostAtBest.load) + '</span><b class="num">' + mostAtBest.reps + "</b><small>" + fmtShort(mostAtBest.date) + "</small></div>" : "")
      + (rec.bestVolume ? '<div><span>Session volume</span><b class="num">' + fmtN(rec.bestVolume.value) + " " + esc(unit) + "</b><small>" + fmtShort(rec.bestVolume.date) + "</small></div>" : "");
  const recent = h.slice(0, 8).map((s) => '<div class="hist-row"><span>' + fmtDate(s.date) + '</span><b class="num">' + setsTxt(s.sets, e.equipment) + "</b></div>").join("");
  return top + status + chart
    + '<h2 class="h2">Records</h2><div class="rec">' + recs + "</div>"
    + '<h2 class="h2 sp"><span>Recent</span><button class="pillbtn" data-act="lift-tab" data-id="history">All sessions</button></h2><div class="card" style="padding:4px 16px">' + recent + "</div></main>";
}

// ---------- lifts sheet (coach preview) ----------

function spark(state, e) {
  const h = D.exposures(state, e.id).slice(0, 8).reverse();
  if (h.length < 2) return "";
  const bw = isBodyweight(e.equipment);
  const v = h.map((s) => (bw ? s.sets[0].reps : e1rm(s.sets[0].load, s.sets[0].reps)));
  const lo = Math.min(...v), hi = Math.max(...v), rg = hi - lo || 1;
  const pts = v.map((y, i) => (i * 64 / (v.length - 1)).toFixed(1) + "," + (22 - ((y - lo) / rg) * 18).toFixed(1));
  const [cx, cy] = pts[pts.length - 1].split(",");
  return '<svg class="spark" viewBox="-2 0 68 26" aria-hidden="true"><polyline points="' + pts.join(" ") + '"/><circle cx="' + cx + '" cy="' + cy + '" r="2.6"/></svg>';
}

export function liftsBody(m) {
  const { state } = app;
  const LS = LSTAT[m.st] || LSTAT.other, ls = liftsBy(state, m.st);
  return head(LS.label + " · " + ls.length, esc(LS.sub)) + '<div class="modal-body"><div class="mgroup lslist">'
    + ls.map((e) => {
      const st = D.statusOf(state, e.id), h = D.exposures(state, e.id), b = st && st.best;
      const adv = !!(st && st.status === "stalled" && st.lastTwoBelow);
      const sub = m.st === "other" ? (st ? st.observation : "No sessions yet") : m.st === "up" ? (st.since === 0 ? "New best last session" : "New best " + st.since + " session" + (st.since > 1 ? "s" : "") + " ago") : "No new best in " + st.since + " sessions";
      return '<button class="lsi ' + m.st + '" data-act="lift" data-id="' + esc(e.id) + '"><span class="lsi-t"><b>' + esc(e.name) + (adv ? '<span class="cpill gold sm">' + ic("deload", "s") + "Deload suggested</span>" : "") + "</b><span>" + esc(sub) + "</span>"
        + (h.length && b ? '<span class="lsi-b num">Best set 1: ' + setTxt(b.load, b.reps, e.equipment) + " · " + plural(h.length, "session") + "</span>" : "") + "</span>" + spark(state, e) + ic("next", "s chev") + "</button>";
    }).join("")
    + "</div>" + (m.st === "flag" ? '<p class="rnote">' + ic("info", "s") + "<span>Stalled is an observation, not a failure. Check Coach notices for the one change the coach suggests.</span></p>" : "") + "</div>";
}

// ---------- create exercise ----------

export function createExBody(m) {
  const eq = EQUIPMENT.map((x) => '<button class="rchip" data-act="cx-eq" data-id="' + x + '" aria-pressed="' + (m.equipment === x) + '">' + esc(equipLabel(x)) + "</button>").join("");
  const mv = [["", "Auto"], ["compound", "Compound"], ["isolation", "Isolation"]].map(([v, l]) => '<button data-act="cx-mv" data-id="' + v + '" aria-pressed="' + ((m.movement || "") === v) + '">' + l + "</button>").join("");
  return head("Create exercise") + '<div class="modal-body">'
    + '<label class="fldl" for="cx-name">Name</label><input id="cx-name" class="name-in" data-key="cxname" value="' + esc(m.name) + '" autocomplete="off" placeholder="e.g. Incline Dumbbell Press">'
    + (m.error ? '<div class="hint warn" role="alert">' + esc(m.error) + "</div>" : "")
    + '<h3 class="fldl">Equipment</h3><div class="rchips wrap" role="group" aria-label="Equipment">' + eq + "</div>"
    + '<h3 class="fldl">Movement <span class="muted" style="font-weight:500">· optional</span></h3><div class="seg" role="group" aria-label="Movement">' + mv + "</div>"
    + '<p class="muted" style="font-size:13px;margin:8px 2px 0">Auto works it out from the name. It only changes how a deload is planned.</p>'
    + '<button class="btn btn-accent btn-big" data-act="cx-save" style="margin-top:18px">Create exercise</button></div>';
}
