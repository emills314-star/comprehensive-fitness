// Start tab (prototype startView), the template preview sheet and the template editor (prototype teditHTML).

import * as C from "../lib/commands.js";
import { addDays, exerciseById, weekStart } from "../lib/model.js";
import { lastTime } from "../lib/history.js";
import * as D from "./data.js";
import { agoTxt, diffPill, pageTop, planTpl } from "./home.js";
import { equipLabel, esc, fw, initials, restRange, restTxt, setTxt, short, todayStr } from "./format.js";
import { ic } from "./icons.js";
import { head } from "./parts.js";

function tplMeta(state, t) { const n = t.exercises.length; return n + " exercise" + (n === 1 ? "" : "s") + (n ? " · about " + D.tplMins(state, t) + " min" : ""); }
const nameOf = (state, id) => { const e = exerciseById(state, id); return e ? e.name : "Exercise"; };

function weekStrip(state, today) {
  // Mon–Sun of this week; a filled day had a workout (mechanics only: whether one was logged).
  const mon = weekStart(today);
  const days = new Set(state.workouts.filter((w) => w.date >= mon && w.date <= today).map((w) => w.date));
  let cells = "";
  for (let k = 0; k < 7; k++) {
    const d = addDays(mon, k), isT = d === today, fut = d > today, on = days.has(d);
    cells += '<div class="wd' + (on ? " on" : "") + (isT ? " today" : "") + (fut ? " fut" : "") + '"><span>' + "MTWTFSS"[k] + "</span><i>" + (on ? ic("check", "s") : "") + "</i></div>";
  }
  return '<section class="week card"><div class="wk-h"><b>This week</b><span class="num">' + days.size + " workout" + (days.size === 1 ? "" : "s") + '</span></div><div class="wds">' + cells + "</div></section>";
}

export function startView(app) {
  const { state, draft, ui } = app;
  const today = todayStr();
  const next = planTpl(state, draft, ui, today);
  const ld = D.lastDoneDays(state, today);
  let hero = "";
  if (draft) {
    hero = '<section class="hero"><p class="hk">In progress</p><div class="hn">' + esc(draft.name) + '</div><div class="hm"><span class="num" data-elapsed></span> elapsed</div>'
      + '<button class="btn hbtn" data-act="expand">' + ic("play", "s") + " Resume workout</button></section>";
  } else if (next) {
    const isRec = next.id === D.pick(state, today).templateId;
    hero = '<section class="hero"><p class="hk">' + (isRec ? ic("coach", "s") + " Coach pick · next in your cycle" : "Up next · your pick") + '</p><div class="hn">' + esc(next.name) + '</div><div class="hm">' + tplMeta(state, next) + " · " + agoTxt(ld[next.id]) + "</div>"
      + '<div class="hchips">' + next.exercises.slice(0, 4).map((x) => "<span>" + esc(nameOf(state, x.exerciseId)) + "</span>").join("") + (next.exercises.length > 4 ? "<span>+" + (next.exercises.length - 4) + "</span>" : "") + "</div>"
      + '<div class="hacts"><button class="btn hbtn" data-act="start" data-id="' + esc(next.id) + '">' + ic("play", "s") + " Start " + esc(short(next.name)) + '</button><button class="btn hsec" data-act="tplpreview" data-id="' + esc(next.id) + '">Preview</button></div></section>';
  }
  const cards = state.templates.map((t, k) => {
    const ago = ld[t.id], fresh = ago === undefined ? "" : ago <= 2 ? " recent" : ago >= 7 ? " due" : "";
    return '<li><button class="tcard" data-act="tplpreview" data-id="' + esc(t.id) + '"><span class="tbadge b' + (k % 4) + '">' + esc(initials(t.name)) + '</span><span class="tt"><b>' + esc(t.name) + "</b><span>" + tplMeta(state, t) + "</span>"
      + '<span class="tex">' + (t.exercises.slice(0, 3).map((x) => esc(nameOf(state, x.exerciseId))).join(" · ") + (t.exercises.length > 3 ? " <em>+" + (t.exercises.length - 3) + " more</em>" : "") || "No exercises yet") + "</span></span>"
      + '<span class="tago' + fresh + '">' + (ago === undefined ? "New" : ago === 0 ? "Today" : ago + "d ago") + "</span></button></li>";
  }).join("");
  const empty = state.templates.length ? "" : '<div class="empty card"><span class="eic">' + ic("calendar") + "</span><b>No templates yet</b><span>" + (state.workouts.length ? "Make them from your recent workouts, or build one with New." : "Import from Strong to bring your routines, or build one with New.") + "</span>"
    + (state.workouts.length ? '<button class="btn btn-accent" data-act="infer-open" style="margin-top:10px">Create from recent workouts</button>' : '<button class="btn btn-accent" data-act="import-strong" style="margin-top:10px">Import from Strong</button>') + "</div>";
  return '<main class="page">' + pageTop("Start", today)
    + hero + weekStrip(state, today)
    + '<button class="quick" data-act="start-empty"><span class="qi">' + ic("plus") + '</span><span class="tt"><b>Empty workout</b><span>Add exercises as you go</span></span>' + ic("next", "s chev") + "</button>"
    + '<div class="h2 sp"><span>Templates</span><button class="pillbtn" data-act="tpl-new">' + ic("plus", "s") + " New</button></div>"
    + (cards ? '<ul class="tlist">' + cards + "</ul>" : empty) + "</main>";
}

// ---------- template preview sheet ----------

export function tplPreviewBody(app, m) {
  const { state } = app;
  const t = D.templateById(state, m.id);
  if (!t) return head("Template") + '<div class="modal-body"><p class="muted">This template no longer exists.</p></div>';
  const today = todayStr();
  const pv = D.preview(state, t.id, today);
  const on = D.coachOn(state);
  const ago = agoTxt(D.lastDoneDays(state, today)[t.id]);
  const list = t.exercises.map((x, idx) => {
    const e = exerciseById(state, x.exerciseId) || { name: "Exercise", equipment: "other" };
    const ex = pv && pv.draft.exercises[idx], v = pv && pv.view.exercises[idx];
    const diff = ex && v ? D.planDiff(ex, v, on) : null;
    const r = D.restsOf(state, x.exerciseId), work = [];
    for (let i = 0; i < x.sets; i++) work.push(C.restAt(r, "work", i));
    const bw = e.equipment === "bodyweight";
    const step = D.stepOf(state, x.exerciseId, x.step, state.settings.units);
    return '<li><div class="pl-row"><div class="pl-name">' + esc(e.name) + (x.tag ? ' <span class="muted" style="font-weight:500;font-size:13px">· ' + esc(x.tag) + "</span>" : "") + '</div><div class="pl-nums num" style="font-size:15px">' + x.sets + (x.band ? " × " + x.band[0] + "–" + x.band[1] : x.sets === 1 ? " set" : " sets") + "</div></div>"
      + '<div class="muted num" style="font-size:13px">' + (x.warmups ? x.warmups + (x.warmups === 1 ? " warm-up · " : " warm-ups · ") : "") + restRange(work) + (bw ? " · reps only" : " · step +" + fw(step) + " " + state.settings.units) + "</div>"
      + (diff ? '<div class="pl-diff">' + diffPill(diff) + " " + esc(diff.text) + "</div>" : "") + "</li>";
  }).join("");
  return head(t.name) + '<div class="modal-body"><p class="muted" style="margin:0 0 8px">' + esc(ago.replace(/^./, (c) => c.toUpperCase())) + (t.exercises.length ? " · about " + D.tplMins(state, t) + " min" : "") + "</p>"
    + '<ul class="plan" style="margin-top:0">' + list + "</ul>" + (t.exercises.length ? "" : '<p class="muted">No exercises yet.</p>')
    + '<div style="display:grid;gap:10px"><button class="btn btn-accent btn-big" data-act="start" data-id="' + esc(t.id) + '">Start ' + esc(short(t.name)) + '</button><button class="btn btn-quiet btn-big" data-act="tpl-edit" data-id="' + esc(t.id) + '">Edit template</button>'
    + '<button class="btn btn-ghost" data-act="tpl-delete" data-id="' + esc(t.id) + '" style="color:var(--danger)">Delete template</button></div></div>';
}

// ---------- template editor ----------

/** Editor draft from a template (or empty). Rests are the exercise's own (they belong to the lift). */
export function editorDraft(state, tpl) {
  return {
    id: tpl ? tpl.id : null, isNew: !tpl, name: tpl ? tpl.name : "New template", bad: {},
    exercises: (tpl ? tpl.exercises : []).map((x) => editorExercise(state, x))
  };
}
export function editorExercise(state, x) {
  return {
    exerciseId: x.exerciseId, warmups: x.warmups | 0, sets: x.sets, superset: x.superset || null, note: x.note || "", tag: x.tag || "",
    lo: Array.isArray(x.band) ? String(x.band[0]) : "", hi: Array.isArray(x.band) ? String(x.band[1]) : "", stepIn: x.step > 0 ? String(x.step) : "",
    rests: C.restsFor(state, x.exerciseId)
  };
}

export function teditHTML(app) {
  const { state, ui } = app;
  const d = ui.tdraft;
  if (!d) return "";
  const unit = state.settings.units;
  let body = '<label class="sr" for="tname">Template name</label><input id="tname" class="name-in" data-key="tname" value="' + esc(d.name) + '" autocomplete="off">'
    + (d.exercises.length > 1 ? '<button class="btn btn-quiet te-reorder" data-act="reorder" data-tpl="1">' + ic("grip", "s") + " Reorder exercises</button>" : "");
  body += d.exercises.map((x, i) => {
    const e = exerciseById(state, x.exerciseId) || { name: "Exercise", equipment: "other" };
    const lt = lastTime(state, x.exerciseId, { templateId: d.id, today: todayStr() });
    const lw = lt ? lt.sets : [], lwm = lt ? lt.warm : [];
    const total = x.warmups + x.sets, bad = d.bad && d.bad[i];
    // Mark only the field the message names (Terra r4).
    const badBand = !!bad && /Rep band/.test(bad), badStep = !!bad && /Load step/.test(bad);
    const bw = e.equipment === "bodyweight";
    let rows = "";
    for (let j = 0; j < total; j++) {
      const isW = j < x.warmups, p = isW ? lwm[j] : lw[j - x.warmups], lab = isW ? "W" : String(j - x.warmups + 1);
      const rv = C.restAt(x.rests, isW ? "warm" : "work", isW ? j : j - x.warmups);
      rows += '<div class="erow etr"><button class="c-set ' + (isW ? "W" : "") + '" data-act="te-type" data-id="' + i + '" data-j="' + j + '" aria-label="Set ' + lab + ': switch warm-up or working">' + lab + '</button><div class="c-prev num">' + (p ? setTxt(p.load, p.reps, e.equipment) : "—") + '</div><div class="c-band num">' + (isW ? "warm-up" : x.lo && x.hi ? esc(x.lo) + "–" + esc(x.hi) : "—") + '</div><button class="te-rchip num" data-act="te-restset" data-id="' + i + '" data-j="' + j + '" aria-label="Rest after set ' + lab + ": " + restTxt(rv) + '. Change">' + restTxt(rv) + '</button><button class="x" data-act="te-delset" data-id="' + i + '" data-j="' + j + '" aria-label="Remove set ' + lab + '"' + (total <= 1 ? " disabled" : "") + ">" + ic("close", "s") + "</button></div>";
    }
    const work = [];
    for (let k = 0; k < x.sets; k++) work.push(C.restAt(x.rests, "work", k));
    const next = d.exercises[i + 1];
    const paired = !!(x.superset && next && next.superset === x.superset), pairedPrev = !!(x.superset && i > 0 && d.exercises[i - 1].superset === x.superset);
    const defStep = D.stepOf(state, x.exerciseId, null, unit);
    return '<section class="ex"><div class="te-head"><div class="ex-name" style="flex:1">' + esc(e.name) + "<small>" + esc(equipLabel(e.equipment)) + (x.superset ? " · superset, moves as a pair" : "") + (lw.length ? " · last time " + lw.length + (lw.length === 1 ? " set" : " sets") : " · no sessions yet") + "</small></div>"
      + '<button class="icon-btn del" data-act="te-del" data-id="' + i + '" aria-label="Remove ' + esc(e.name) + '">' + ic("trash") + "</button></div>"
      + '<div class="fields">'
      + '<div class="fld"><span>Rep band</span><div class="ctl"><input class="c-in num' + (badBand ? " bad" : "") + '" data-key="te:' + i + ':lo" inputmode="numeric" aria-label="Rep band low" placeholder="–" value="' + esc(x.lo) + '"><span class="dash">–</span><input class="c-in num' + (badBand ? " bad" : "") + '" data-key="te:' + i + ':hi" inputmode="numeric" aria-label="Rep band high" placeholder="–" value="' + esc(x.hi) + '"></div></div>'
      + '<div class="fld"><span>Rest, working sets</span><div class="ctl"><button class="stp" data-act="te-rest" data-id="' + i + '" data-d="-15" aria-label="15 seconds less rest on every working set">−</button><span class="val num">' + restRange(work).replace("rest ", "") + '</span><button class="stp" data-act="te-rest" data-id="' + i + '" data-d="15" aria-label="15 seconds more rest on every working set">+</button></div></div>'
      + '<div class="fld"><span>Load step</span><div class="ctl"><span class="u">+</span><input class="c-in num' + (badStep ? " bad" : "") + '" data-key="te:' + i + ':step" inputmode="decimal" aria-label="Load step in ' + unit + '" value="' + (bw ? "" : esc(x.stepIn)) + '"' + (bw ? ' placeholder="reps only" disabled' : ' placeholder="' + esc(fw(defStep)) + '"') + '><span class="u">' + unit + "</span></div></div>"
      + '<div class="fld"><span>Equipment tag</span><div class="ctl"><input class="c-in txt" data-key="te:' + i + ':tag" aria-label="Equipment tag, optional" placeholder="optional" value="' + esc(x.tag || "") + '" autocomplete="off"></div></div>'
      + "</div>"
      + (bad ? '<div class="hint warn">' + esc(bad) + "</div>" : "")
      + '<div class="tbl"><div class="etr th"><span>SET</span><span>PREVIOUS</span><span>REPS</span><span>REST</span><span></span></div>' + rows + "</div>"
      + '<button class="addset" data-act="te-addset" data-id="' + i + '">+ Add set</button>'
      + (i < d.exercises.length - 1 && !pairedPrev ? '<button class="opt te-ss" data-act="te-ss" data-id="' + i + '"><span>Superset with the next exercise<span class="sub">' + esc(nameOf(state, next.exerciseId)) + "</span></span>" + '<span class="switch' + (paired ? " on" : "") + '"></span></button>' : "")
      + "</section>";
  }).join("");
  if (!d.exercises.length) body += '<p class="muted" style="padding:20px 0 0">No exercises yet. Add one below.</p>';
  body += '<div class="wk-foot"><button class="btn btn-big btn-quiet" data-act="te-add">' + ic("plus") + " Add exercise</button>"
    + '<p class="muted" style="font-size:13px;margin:4px 2px 0">Rep band, rest, load step and tag are per exercise. Changing a tag or moving an exercise more than one place later means it is not compared with last time on the next workout, and its goal becomes “Match last time”.</p>'
    + '<div class="actions"><button class="btn btn-accent" data-act="te-save">Save</button><button class="btn btn-quiet" data-act="te-cancel">Cancel</button></div></div>';
  return '<section class="full" role="dialog" aria-modal="true" aria-label="Edit template"><div class="full-top"><button class="btn btn-ghost" data-act="te-cancel">Cancel</button><h1>' + (d.isNew ? "New template" : "Edit template") + '</h1><button class="btn btn-accent btn-s lb44" data-act="te-save">Save</button></div>'
    + '<div class="full-body">' + body + "</div></section>";
}

/** Editor draft -> template fields for create/update (validation happens in commands.validateTemplate). */
export function editorToTemplate(d) {
  const num = (s) => (String(s).trim() === "" ? null : Number(s));
  return {
    id: d.id, name: d.name,
    exercises: d.exercises.map((x) => {
      const lo = num(x.lo), hi = num(x.hi);
      const band = lo === null && hi === null ? null : [lo === null ? NaN : lo, hi === null ? NaN : hi];
      const step = num(x.stepIn);
      return { exerciseId: x.exerciseId, warmups: x.warmups, sets: x.sets, band, step: step === null ? null : step, tag: x.tag, superset: x.superset, note: x.note };
    })
  };
}

