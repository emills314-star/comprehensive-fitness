// The workout sheet (prototype sheetHTML / exHTML / rowHTML / coachHTML), the rest card and the minimised bar.
// Everything shown comes from the draft and commands.viewDraft (placeholders, goals, add-weight lines, checks).

import * as C from "../lib/commands.js";
import * as coach from "../lib/coach.js";
import { exerciseById, isWorkingType } from "../lib/model.js";
import { app, view } from "./ctx.js";
import * as D from "./data.js";
import { equipLabel, esc, firstSentenceLower, fw, loadTxt, mmss, restRange, restTxt, setTxt, todayStr, plural, setsTxt } from "./format.js";
import { ic } from "./icons.js";
import { chip, evPill } from "./parts.js";
import { inventory, plateStrip, sideTxt } from "./plates.js";

const isWork = (r) => isWorkingType(r.type);
const untouched = (r) => !r.done && r.load === "" && r.reps === "";
const hasSlot = (r) => r.slot !== null && r.slot !== undefined;

export function currentEx(draft) { return draft.exercises.find((e) => !e.swappedTo && e.rows.some((r) => isWork(r) && !r.done)) || null; }
export function exView(draft, ex) { const v = view(); const i = draft.exercises.indexOf(ex); return v && i >= 0 ? v.exercises[i] : null; }
export function workNumber(ex, row) { let n = 0; for (const r of ex.rows) { if (isWork(r)) n++; if (r === row || r.id === row.id) return n; } return n; }
export function findRow(draft, rowId) {
  for (const ex of draft.exercises) { const i = ex.rows.findIndex((r) => r.id === rowId); if (i >= 0) return { ex, row: ex.rows[i], i }; }
  return {};
}
export function exById(draft, id) { return draft ? draft.exercises.find((e) => e.id === id) || null : null; }
export function labelsOf(ex) {
  const labels = {}; let n = 0;
  ex.rows.forEach((r) => { if (r.type === "W") labels[r.id] = "W"; else if (r.type === "D") labels[r.id] = "D"; else { n++; labels[r.id] = r.type === "F" ? "F" : String(n); } });
  return labels;
}

/**
 * The next row not yet done, in order, warm-ups included (Terra r13: a second warm-up was skipped):
 * { set: "Set 2, 185 × 7" | "Warm-up 2, 135 × 5" | "Drop set, …", name: "Bench Press" }, or null.
 */
export function nextUp(draft) {
  const ex = currentEx(draft);
  if (!ex) return null;
  const v = exView(draft, ex);
  const work = ex.rows.filter(isWork), row = ex.rows.find((r) => !r.done);
  if (!row) return null;
  const warms = ex.rows.filter((r) => r.type === "W");
  const head = row.type === "W" ? "Warm-up" + (warms.length > 1 ? " " + (warms.indexOf(row) + 1) : "") : row.type === "D" ? "Drop set" : "Set " + (work.indexOf(row) + 1);
  const vr = v && v.rows[ex.rows.indexOf(row)], t = vr && vr.placeholder;
  const w = row.load !== "" ? row.load : t && t.load !== null && t.load !== undefined ? t.load : "";
  const r = row.reps !== "" ? row.reps : t && t.reps !== null && t.reps !== undefined ? t.reps : "";
  return { set: head + (r !== "" ? ", " + (w === "" ? "" : loadTxt(w, ex.equipment)) + " × " + r : ""), name: ex.name };
}

function bwCell(ex, row, t) { return ex.equipment === "bodyweight" && !(Number(row.load) > 0) && !(t && Number(t.load) > 0); }

function rowHTML(draft, ex, row, vr, lab, optional, now) {
  const t = row.done ? null : vr && vr.placeholder;
  const base = row.prev || row.issued;
  const mv = !!(!row.done && vr && vr.moved && t && base);
  const mvW = mv && t.load !== base.load, mvR = mv && t.reps !== base.reps;
  const prev = row.prev ? setTxt(row.prev.load, row.prev.reps, ex.equipment) : "—";
  const load = bwCell(ex, row, t) ? '<div class="c-bw">BW</div>'
    : '<input class="c-in num' + (mvW ? " moved" : "") + '" data-key="' + row.id + ':load" inputmode="decimal" enterkeyhint="next" aria-label="Weight, set ' + lab + '" placeholder="' + (t && t.load !== null && t.load !== undefined ? fw(t.load) : "") + '" value="' + esc(row.load) + '">';
  const reps = '<input class="c-in num' + (mvR ? " moved" : "") + '" data-key="' + row.id + ':reps" inputmode="numeric" enterkeyhint="next" aria-label="Reps, set ' + lab + '" placeholder="' + (t && t.reps !== null && t.reps !== undefined ? t.reps : "") + '" value="' + esc(row.reps) + '">';
  const rpe = '<input class="c-in rpe num" data-key="' + row.id + ':rpe" inputmode="decimal" aria-label="RPE, set ' + lab + '" placeholder="" value="' + esc(row.rpe) + '">';
  return '<div class="rw" data-row="' + row.id + '"><button class="rw-del" data-act="delrow" data-id="' + row.id + '" tabindex="-1">Delete</button>'
    + '<div class="row tr' + (row.done ? " done" : "") + '"><button class="c-set ' + (/[WDF]/.test(lab) ? lab : "") + '" data-act="settype" data-id="' + row.id + '" aria-label="Set ' + lab + ' type">' + lab + "</button>"
    + '<div class="c-prev num">' + prev + "</div>" + load + reps + rpe
    + '<button class="c-chk" data-act="check" data-id="' + row.id + '" aria-label="' + (row.done ? "Undo set " : "Complete set ") + lab + '">' + ic("check") + "</button></div></div>"
    + (vr && vr.note ? '<div class="unsc">' + esc(vr.note) + "</div>" : "")
    + (optional ? '<div class="unsc opt-l">optional today</div>' : "")
    + restDivHTML(draft, row, lab, now);
}

/** The rest line under a set: tap to change this set's rest. While that rest runs it shows the countdown. */
function restDivHTML(draft, row, lab, now) {
  const rest = draft.rest;
  const live = !!(rest && rest.rowId === row.id && rest.endsAt > now), off = !(row.rest > 0);
  const total = rest ? Math.max(1, rest.endsAt - rest.startedAt) : 1;
  const pct = live ? Math.max(0, Math.min(100, ((rest.endsAt - now) / total) * 100)) : 0;
  return '<button class="rdiv' + (live ? " live" : "") + (off ? " off" : "") + (row.done && !live ? " past" : "") + '" data-act="rest-edit" data-id="' + row.id + '" aria-label="Rest after set ' + lab + ": " + (off ? "off" : mmss(row.rest * 1000)) + '. Change">'
    + (live ? '<span class="rbar" data-rest-bar style="width:' + pct + '%"></span>' : "")
    + '<span class="rpill">' + ic("clock", "s") + '<span class="num"' + (live ? " data-rest-time" : "") + ">" + (live ? mmss(rest.endsAt - now) : restTxt(row.rest)) + "</span></span></button>";
}

export function deloadPlanOf(ex) {
  const def = exerciseById(app.state, ex.exerciseId) || { name: ex.name, equipment: ex.equipment };
  return D.safe(() => coach.deloadPlanFor(def, ex.rows.filter(isWork).length), { type: "compound", keep: 1, n: 1, how: "Same weight, stop about 3 reps short." });
}

export function coachHTML(ex, v) {
  const { state, draft } = app;
  const on = !!draft.coachOn;
  let h = "";
  // Reactive deload suggestion inside the workout (D-033), until a working set is done.
  if (on && D.coachOn(state) && !ex.deload && !app.ui.dlNo[ex.id] && !ex.rows.some((r) => r.done && isWork(r))) {
    const n = D.homeNotices(state, todayStr()).find((x) => x.kind === "deloadLift" && x.exerciseId === ex.exerciseId && x.state === "open");
    if (n) {
      const dq = deloadPlanOf(ex);
      h += '<div class="dlsug"><span class="nic">' + ic("deload", "s") + '</span><div class="dls-t"><b>Deload suggested</b><span>No new best in ' + plural(n.since, "session") + ", and the last 2 were below it. Today: " + dq.keep + " of " + dq.n + " sets, " + esc(firstSentenceLower(dq.how)) + ".</span>"
        + '<div class="dls-a"><button class="btn btn-accent btn-s" data-act="deload-ex" data-id="' + ex.id + '">Deload today</button><button class="btn btn-quiet btn-s" data-act="dl-no" data-id="' + ex.id + '">Not now</button></div></div></div>';
    }
  }
  const g = v && v.goal;
  if (g && g.text) {
    const accent = g.type === "beat" || g.type === "hold" || g.type === "load";
    const undo = ex.deload ? '<button class="linkbtn" data-act="deload-ex" data-id="' + ex.id + '">Undo</button>'
      : g.undo && g.type !== "hold" ? '<button class="linkbtn" data-act="ov-undo" data-id="' + ex.id + '" data-ov="' + esc(g.undo) + '">Undo</button>' : "";
    h += '<div class="goal' + (accent ? "" : " plain") + '">' + ic(ex.deload ? "deload" : "spark", "s") + '<div class="gt">' + esc(g.text) + (g.sub ? "<small>" + esc(g.sub) + "</small>" : "") + "</div>"
      + (g.progress ? '<span class="gp num">' + esc(g.progress) + "</span>" : "") + undo + "</div>";
  }
  const a = on && v ? v.addWeight : null;
  if (a && a.state === "offered" && ex.rows.some((r) => isWork(r) && hasSlot(r) && untouched(r))) {
    const u = draft.unit;
    h += '<div class="aw"><div class="awt"><b>Add weight: ' + fw(a.from) + " → " + fw(a.to) + (a.perSide ? ', <span style="white-space:nowrap">+' + fw(a.perSide) + " a side</span>" : "") + '</b><button class="btn btn-accent btn-s" data-act="aw-apply" data-id="' + ex.id + '">Apply</button></div>'
      + (ex.equipment === "barbell" ? plateStrip(state, u, a.to, a.from, (ps, rem) => "<b>" + fw(a.to) + " " + u + "</b><br>" + sideTxt(ps, rem, u)) : "")
      + "<p>" + esc(a.why) + " At " + fw(a.to) + ", aim for " + a.R + " reps on set 1. " + evPill("[data]") + "</p></div>";
  } else if (a && a.state === "applied") {
    h += '<div class="aw done"><div class="awt"><b>Weight added: ' + fw(a.from) + " → " + fw(a.to) + '</b><button class="linkbtn" data-act="ov-undo" data-id="' + ex.id + '" data-ov="' + esc(a.overrideId) + '">Undo</button></div></div>';
  }
  if (on && v && v.coarse && v.coarse.text) h += '<div class="hint">' + ic("info", "s") + "<span>" + esc(v.coarse.text) + "</span></div>";
  // plate strip on the exercise being worked
  if (currentEx(draft) === ex && ex.equipment === "barbell" && v) {
    let lastDone = -1;
    ex.rows.forEach((x, i) => { if (x.done) lastDone = i; });
    let ri = ex.rows.findIndex((x, i) => !x.done && i > lastDone);
    if (ri < 0) ri = ex.rows.findIndex((x) => !x.done);
    if (ri >= 0) {
      const r = ex.rows[ri], t = v.rows[ri] && v.rows[ri].placeholder;
      const load = r.load !== "" ? Number(r.load) : t && t.load;
      const u = draft.unit;
      if (load && load > inventory(state, u).bar) h += '<div class="now"><div class="nl">On the bar now</div>' + plateStrip(state, u, load, null, (ps, rem) => '<b class="num">' + fw(load) + " " + u + "</b><br>" + sideTxt(ps, rem, u)) + "</div>";
    }
  }
  // re-anchor hint (suppressed while an entry waits for a check)
  if (on && v && !v.rows.some((x) => x.check)) {
    const ai = v.rows.findIndex((x) => x.anchoredFrom);
    if (ai >= 0) {
      const nx = ex.rows[ai], vr = v.rows[ai];
      const fromIdx = ex.rows.findIndex((r) => r.id === vr.anchoredFrom);
      const from = ex.rows[fromIdx], fv = v.rows[fromIdx];
      if (from && fv && vr.placeholder && nx.issued && vr.placeholder.reps !== nx.issued.reps && fv.expected !== null) {
        const diff = Number(from.reps) - fv.expected;
        h += '<div class="hint">' + ic("spark", "s") + "<span>Set " + workNumber(ex, nx) + " now <b>" + vr.placeholder.reps + "</b>: set " + workNumber(ex, from) + " came in " + Math.abs(diff) + (diff < 0 ? " under" : " over") + ", the next set moves half that.</span></div>";
      }
    }
  }
  return h;
}

/** "Check this entry" (coach preview): a completed value above his usual range moves nothing until fixed or confirmed. */
export function checkHTML(ex, v) {
  if (!app.draft.coachOn || !v) return "";
  let h = "";
  ex.rows.forEach((r, i) => {
    const vr = v.rows[i];
    if (!vr || !vr.check) return;
    const no = workNumber(ex, r), exp = vr.expected;
    const later = ex.rows.filter((x, k) => k > i && isWork(x) && hasSlot(x) && untouched(x)).map((x) => workNumber(ex, x));
    const pc = ex.plan && ex.plan.params && ex.plan.params.check;
    let usual = "";
    if (pc && exp !== null) {
      const hw = 3 * Math.max(pc.spread, 1, 0.15 * exp);
      usual = '<dt>Your usual</dt><dd class="num">' + Math.max(1, Math.ceil(exp + pc.centre - hw)) + "–" + Math.floor(exp + pc.centre + hw) + " reps on set " + no + "</dd>";
    }
    h += '<div class="snote chk" role="status"><div class="sk">' + ic("warn", "s") + "Check this entry</div>"
      + "<h4>Set " + no + " shows " + esc(r.reps) + " reps</h4>"
      + '<dl class="facts"><dt>Logged</dt><dd class="num">' + setTxt(r.load, esc(r.reps), ex.equipment) + "</dd>"
      + (exp !== null ? '<dt>Expected</dt><dd class="num">about ' + plural(exp, "rep") + "</dd>" : "") + usual + "</dl>"
      + "<p>" + (later.length ? "Set" + (later.length > 1 ? "s " : " ") + later.join(" and ") + " stay as planned until you fix it or confirm it." : "Nothing else moves until you fix it or confirm it.") + "</p>"
      + '<div class="tags">' + evPill(pc ? "[data] your last " + plural(pc.n, "session") : "[data] last time") + '</div><div class="actions"><button class="btn btn-accent" data-act="fix-entry" data-id="' + r.id + '">Fix it</button><button class="btn btn-quiet" data-act="confirm-entry" data-id="' + r.id + '">It’s right</button></div></div>';
  });
  return h;
}

function swappedHTML(ex) {
  const done = ex.rows.filter((r) => r.done && isWork(r));
  const line = done.length ? setsTxt(done, ex.equipment) : "warm-up only";
  const open = !!app.ui.swapOpen[ex.id];
  return '<section class="ex" data-ex="' + ex.id + '"><button class="swapln" data-act="swap-toggle" data-id="' + ex.id + '" aria-expanded="' + open + '">' + ic("swap", "s")
    + '<span class="t"><b>' + esc(ex.name) + ' · Done before swap</b><span class="num">' + done.length + " set" + (done.length === 1 ? "" : "s") + ": " + esc(line) + " · then " + esc(ex.swappedTo) + "</span></span>" + ic("down", "s") + "</button>"
    + (open ? '<ul class="swapsets">' + ex.rows.map((r) => "<li><span>" + (r.type === "W" ? "Warm-up" : "Set " + workNumber(ex, r)) + '</span><b class="num">' + setTxt(r.load, esc(r.reps), ex.equipment) + "</b></li>").join("") + '</ul><p class="muted" style="font-size:13px;margin:8px 12px 0">Kept under ' + esc(ex.name) + " with its goal as it was. These sets count toward its history.</p>" : "")
    + "</section>";
}

function exHTML(ex, v, now) {
  if (ex.swappedTo) return swappedHTML(ex);
  const { state, draft } = app;
  const labels = labelsOf(ex);
  const band = D.bandOf(state, draft.templateId, ex.exerciseId);
  const sub = esc(equipLabel(ex.equipment)) + (ex.tag ? " · " + esc(ex.tag) : "") + (band ? " · " + band[0] + "–" + band[1] + " reps" : "") + " · " + restRange(ex.rows.map((r) => (r.type === "W" ? 0 : r.rest)));
  const noteOpen = ex.note || app.ui.noteOpen[ex.id];
  return '<section class="ex" data-ex="' + ex.id + '"><div class="ex-head"><button class="ex-name" data-act="lift" data-id="' + esc(ex.exerciseId) + '">' + esc(ex.name) + (ex.deload ? '<span class="cpill grey sm">' + ic("deload", "s") + "Deload</span>" : "") + "<small>" + sub + (ex.swappedFrom ? " · swapped in" : "") + "</small></button>"
    + '<button class="icon-btn" data-act="exmenu" data-id="' + ex.id + '" aria-label="' + esc(ex.name) + ' options">' + ic("more") + "</button></div>"
    + '<div data-coach="' + ex.id + '">' + coachHTML(ex, v) + "</div>"
    + (noteOpen ? '<div class="note-l">' + (ex.noteCarried ? "Note from last time · carries to next time" : "Note · carries to next time") + '</div><textarea class="note" rows="2" data-key="note:' + ex.id + '" aria-label="Note for ' + esc(ex.name) + '" placeholder="Seat height, grip, cues…">' + esc(ex.note) + "</textarea>" : "")
    + '<div class="tbl"><div class="tr th"><span>SET</span><span>PREVIOUS</span><span>' + esc(draft.unit.toUpperCase()) + "</span><span>REPS</span><span>RPE</span><span>✓</span></div>"
    + ex.rows.map((r, i) => { const vr = v ? v.rows[i] : null; return rowHTML(draft, ex, r, vr, labels[r.id], !r.done && isWork(r) && !!(vr && vr.optional), now); }).join("") + "</div>"
    + '<div data-notice="' + ex.id + '">' + checkHTML(ex, v) + "</div>"
    + '<button class="addset" data-act="addset" data-id="' + ex.id + '">+ Add set</button></section>';
}

const RING_R = 33, RING_C = +(2 * Math.PI * RING_R).toFixed(2);
export function ringOff(left, total) { return +(RING_C * (1 - Math.max(0, Math.min(1, left / total)))).toFixed(2); }

export function sheetHTML(now) {
  const { state, draft } = app;
  if (!draft) return "";
  const v = view();
  let body = "";
  for (const blk of C.blocksOf(draft.exercises)) {
    const html = blk.map((ex) => exHTML(ex, v.exercises[draft.exercises.indexOf(ex)], now)).join("");
    body += blk.length > 1 ? '<div class="ss"><div class="ss-l">Superset</div>' + html + "</div>" : html;
  }
  if (!draft.exercises.length) body += '<p class="muted" style="padding:24px 0 0">No exercises yet.</p>';
  let rest = "";
  if (draft.rest) {
    const left = draft.rest.endsAt - now, over = left <= 0, total = Math.max(1000, draft.rest.endsAt - draft.rest.startedAt);
    const nx = nextUp(draft);
    rest = '<div class="restwrap"><div class="rest' + (over ? " over" : "") + '" data-rest role="timer" aria-label="Rest timer">'
      + '<div class="ring"><svg viewBox="0 0 74 74" aria-hidden="true"><circle class="tr" cx="37" cy="37" r="' + RING_R + '"/><circle class="pg" data-rest-ring cx="37" cy="37" r="' + RING_R + '" stroke-dasharray="' + RING_C + '" stroke-dashoffset="' + (over ? 0 : ringOff(left, total)) + '"/></svg><span class="rt num" data-rest-time>' + (over ? "Go" : mmss(left)) + "</span></div>"
      + '<div class="rmain"><div class="rl" data-rest-label>' + (over ? "Rest done" : "Rest") + '<span class="num">of ' + mmss(total) + "</span></div>"
      + (nx ? '<div class="rn">Next: <b>' + esc(nx.set) + '</b></div><div class="rn rn-ex">' + esc(nx.name) + "</div>" : "")
      + '<div class="rbtns"><div class="rseg" role="group" aria-label="Adjust rest"><button data-act="rest-sub" aria-label="15 seconds less">−15s</button><button data-act="rest-add" aria-label="15 seconds more">+15s</button></div>'
      + '<button class="rskip" data-act="rest-skip">Skip' + ic("skip", "s") + "</button></div></div></div></div>";
  }
  const previewOn = D.coachOn(state);
  const meta = '<span class="num" data-elapsed></span>' + (draft.deload ? '<span>·</span><span class="cpill grey">' + ic("deload", "s") + "Deload session</span>"
    : previewOn ? "<span>·</span><span>Coach " + (draft.coachOn ? "on" : "off") + "</span>" + (draft.coachOn ? chip("Experimental", "exp") : "") : "");
  return '<section class="sheet' + (draft.minimized ? " is-min" : "") + '" aria-label="Workout"' + (draft.minimized ? "" : ' role="dialog" aria-modal="true"') + ' aria-hidden="' + !!draft.minimized + '"><div class="sh-top"><span class="grab" aria-hidden="true"><span></span></span>'
    + '<div class="sh-bar"><button class="icon-btn" data-act="minimise" aria-label="Minimise workout">' + ic("down") + '</button><div class="sh-title"><div class="sh-name">' + esc(draft.name) + '</div><div class="sh-meta">' + meta + "</div></div>"
    + '<button class="icon-btn" data-act="wmenu" aria-label="Workout options">' + ic("more") + '</button><button class="btn btn-accent btn-s" data-act="finish">Finish</button></div></div>'
    + '<div class="sheet-body">' + (previewOn && !draft.coachOn ? '<div class="offbar">Coach is off: showing last time’s numbers. Turn it on from the ⋯ menu.</div>' : "") + body
    + '<div class="wk-foot"><button class="btn btn-big btn-quiet" data-act="picker">' + ic("plus") + ' Add exercise</button><button class="btn btn-ghost" data-act="cancel-wk" style="color:var(--danger)">Cancel workout</button></div></div>'
    + rest + "</section>";
}

export function miniHTML(now) {
  const { draft, ui } = app;
  if (!draft || !draft.minimized || ui.summary) return "";
  const cur = currentEx(draft);
  let sub = "All sets done";
  if (cur) { const ws = cur.rows.filter(isWork), k = ws.filter((r) => r.done).length; sub = cur.name + " · set " + Math.min(ws.length, k + 1) + " of " + ws.length; }
  const right = draft.rest && draft.rest.endsAt > now ? '<div class="mr num"><small>Rest</small><span data-rest-time>' + mmss(draft.rest.endsAt - now) + "</span></div>" : '<div class="mr num"><small>Time</small><span data-elapsed></span></div>';
  return '<button class="mini" data-act="expand" aria-label="Open workout">' + ic("down", "s").replace('class="i s"', 'class="i s" style="transform:rotate(180deg)"') + '<span class="mt"><b>' + esc(draft.name) + "</b><span>" + esc(sub) + "</span></span>" + right + "</button>";
}
