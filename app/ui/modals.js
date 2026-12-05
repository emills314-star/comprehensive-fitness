// Every sheet (prototype modalHTML) and the toast. One open at a time: app.ui.modal = {kind, ...}.

import * as C from "../lib/commands.js";
import { exerciseById, isWorkingType } from "../lib/model.js";
import { app } from "./ctx.js";
import * as D from "./data.js";
import { createExBody, liftsBody } from "./exercises.js";
import { equipLabel, esc, fmtShort, restTxt, plural } from "./format.js";
import { editBody } from "./history.js";
import { ic } from "./icons.js";
import { backupBody, importPreviewBody, importUnitBody, inferBody } from "./importer.js";
import { grp, head, mi, sw } from "./parts.js";
import { tplPreviewBody } from "./start.js";
import { deloadPlanOf, exById, findRow } from "./workout.js";

const isWork = (r) => isWorkingType(r.type);
const restKind = (type) => (type === "W" ? "warm" : "work");
const nameOf = (id) => { const e = exerciseById(app.state, id); return e ? e.name : "Exercise"; };

// ---------- rest picker ----------

/** {kind, idx, name, f}: which set a rest sheet is about (a workout row, or a template-editor set). */
export function restCtx(m) {
  if (m.tpl) {
    const x = app.ui.tdraft.exercises[m.i], k = m.j < x.warmups ? "warm" : "work";
    return { kind: k, idx: k === "warm" ? m.j : m.j - x.warmups, name: nameOf(x.exerciseId) };
  }
  const f = findRow(app.draft, m.id);
  if (!f.row) return null;
  let n = 0;
  const k = restKind(f.row.type);
  for (const r of f.ex.rows) { if (r === f.row) break; if (restKind(r.type) === k) n++; }
  return { kind: k, idx: n, name: f.ex.name, f };
}

function restSetsOf(m, c) {
  const out = [];
  if (m.tpl) {
    const x = app.ui.tdraft.exercises[m.i];
    for (let a = 0; a < x.warmups; a++) out.push({ lab: "W" + (x.warmups > 1 ? a + 1 : ""), kind: "warm", cur: C.restAt(x.rests, "warm", a), self: c.kind === "warm" && c.idx === a });
    for (let b = 0; b < x.sets; b++) out.push({ lab: "Set " + (b + 1), kind: "work", cur: C.restAt(x.rests, "work", b), self: c.kind === "work" && c.idx === b });
    return out;
  }
  const ex = c.f.ex, wn = ex.rows.filter((r) => r.type === "W").length;
  let wi = 0, ki = 0;
  ex.rows.forEach((r) => { const k = restKind(r.type); out.push({ lab: k === "warm" ? "W" + (wn > 1 ? ++wi : "") : "Set " + ++ki, kind: k, cur: r.rest || 0, self: r === c.f.row }); });
  return out;
}

function restBody(m) {
  const rc = restCtx(m);
  if (!rc) return "";
  const isWarm = rc.kind === "warm";
  const presets = [0, 30, 45, 60, 90, 120, 150, 180, 210, 240, 300];
  const scopeBtn = (id, label) => '<button data-act="rest-scope" data-id="' + id + '" aria-pressed="' + (m.scope === id) + '">' + label + "</button>";
  const CIRC = 2 * Math.PI * 54, frac = Math.min(m.val, 300) / 300;
  const sets = restSetsOf(m, rc);
  let hit = 0;
  const tiles = sets.map((s) => {
    const on = m.scope === "all" || (m.scope === "kind" ? s.kind === rc.kind : s.self);
    if (on) hit++;
    return '<div class="rset' + (on ? " on" : "") + (s.self ? " self" : "") + '"><span>' + s.lab + '</span><b class="num">' + restTxt(on ? m.val : s.cur) + "</b></div>";
  }).join("");
  return head("Rest after " + (isWarm ? "warm-up " + (rc.idx + 1) : "set " + (rc.idx + 1)), esc(rc.name) + (isWarm ? " · warm-up" : " · working set")) + '<div class="modal-body">'
    + '<div class="rdial"><button class="rround" data-act="rest-step" data-id="-15" aria-label="15 seconds less"><b>−15</b><small>sec</small></button>'
    + '<div class="rring' + (m.val ? "" : " is-off") + '"><svg viewBox="0 0 128 128" aria-hidden="true"><circle class="trk" cx="64" cy="64" r="54"/><circle class="arc" cx="64" cy="64" r="54" stroke-dasharray="' + CIRC.toFixed(2) + '" stroke-dashoffset="' + (CIRC * (1 - frac)).toFixed(2) + '"/></svg>'
    + '<div class="rrt" aria-live="polite"><b class="num">' + (m.val ? restTxt(m.val) : "Off") + "</b><span>" + (m.val ? "rest" : "no timer") + "</span></div></div>"
    + '<button class="rround" data-act="rest-step" data-id="15" aria-label="15 seconds more"><b>+15</b><small>sec</small></button></div>'
    + '<div class="rchips" data-hs="rest" role="group" aria-label="Rest presets">' + presets.map((v) => '<button class="rchip num" data-act="rest-val" data-id="' + v + '" aria-pressed="' + (m.val === v) + '">' + (v ? restTxt(v) : "Off") + "</button>").join("") + "</div>"
    + '<div class="rapply"><div class="rap-h"><b>Apply to</b><span class="num">' + hit + " of " + sets.length + " set" + (sets.length === 1 ? "" : "s") + "</span></div>"
    + '<div class="seg seg3 rscope">' + scopeBtn("one", "This set") + scopeBtn("kind", isWarm ? "Warm-ups" : "Working") + scopeBtn("all", "Every set") + "</div>"
    + '<div class="rsets">' + tiles + "</div></div>"
    + '<p class="rnote">' + ic("info", "s") + "<span>" + (m.tpl ? "Rests belong to " + esc(rc.name) + ", so every template and workout with it uses them." : "Saved to " + esc(rc.name) + ": every workout with it starts with these rests.") + "</span></p>"
    + '<button class="btn btn-accent btn-big" data-act="rest-save">Save rest</button></div>';
}

// ---------- workout sheets ----------

function settypeBody(m) {
  const f = findRow(app.draft, m.id);
  const o = (k, label, type, sub, tone) => mi({ act: "settype-pick", id: m.id, attrs: ' data-type="' + type + '"', k, tone: "k " + tone, title: label, sub, right: f.row && f.row.type === type ? ic("check", "s tick") : "" });
  return head("Set type") + '<div class="modal-body">' + grp(o("W", "Warm-up", "W", "Not counted in totals or goals", "gold"), o("1", "Working set", "N", "", ""), o("D", "Drop set", "D", "Not compared with last time", "grey"), o("F", "Failure", "F", "Working set taken to failure", "red"))
    + grp(mi({ act: "delrow", id: m.id, icon: "trash", tone: "red", title: "Delete set", danger: true })) + "</div>";
}

function wmenuBody() {
  const { draft, state } = app;
  const coachRow = D.coachOn(state) ? grp(mi({ act: "coach-toggle", icon: "coach", tone: "gold", title: "Coach", sub: "Experimental. Off returns sets not yet done to last time’s numbers; weight you added with Apply stays.", right: sw(draft.coachOn) })) : "";
  return head("Workout", esc(draft.name)) + '<div class="modal-body">'
    + grp(mi({ act: "deload-wk", icon: "deload", tone: "grey", title: "Deload session", sub: "Each exercise deloads its own way: compounds keep their weight, isolation goes about 10% lighter, all at about half the sets. None of it counts toward records or trends.", right: sw(draft.deload) }))
    + coachRow
    + grp(mi({ act: "picker", icon: "plus", title: "Add exercise", chev: true }), mi({ act: "reorder", icon: "grip", tone: "grey", title: "Reorder exercises", chev: true }), mi({ act: "minimise", icon: "minimise", tone: "grey", title: "Minimise", sub: "Keeps the workout running in the bar" }))
    + grp(mi({ act: "cancel-wk", icon: "xcircle", tone: "red", title: "Cancel workout", danger: true })) + "</div>";
}

function exmenuBody(m) {
  const { draft } = app;
  const ex = exById(draft, m.id);
  if (!ex) return "";
  const blocks = C.blocksOf(draft.exercises), bi = blocks.findIndex((b) => b.includes(ex)), inSS = !!(ex.superset && blocks[bi].length > 1);
  const nDone = ex.rows.filter((r) => r.done).length, hasDone = nDone > 0;
  const dq = deloadPlanOf(ex);
  const i = draft.exercises.indexOf(ex), next = draft.exercises[i + 1];
  const ssRow = inSS
    ? mi({ act: "ex-ss", id: ex.id, icon: "order", tone: "grey", title: "Superset", sub: "Paired with " + esc(blocks[bi].filter((e) => e !== ex).map((e) => e.name).join(", ")) + ". Tap to unpair.", right: sw(true) })
    : next && !next.swappedTo && !(next.superset && draft.exercises[i + 2] && draft.exercises[i + 2].superset === next.superset)
      ? mi({ act: "ex-ss", id: ex.id, icon: "order", tone: "grey", title: "Superset with the next exercise", sub: esc(next.name) + ": one set of each, then rest", right: sw(false) }) : "";
  return head(ex.name, esc(equipLabel(ex.equipment)) + " · " + nDone + " of " + plural(ex.rows.length, "set") + " done") + '<div class="modal-body">'
    + grp(mi({ act: "note-open", id: ex.id, icon: "pencil", title: ex.note ? "Edit note" : "Add note", sub: "Notes carry to next time", chev: true }),
      mi({ act: "sub-open", id: ex.id, icon: "swap", title: "Substitute", sub: hasDone ? "Sets done stay under " + esc(ex.name) + "; the rest move" : "Replaces it for today", chev: true }),
      mi({ act: "lift", id: ex.exerciseId, icon: "chart", title: "History and records", chev: true }))
    + grp(mi({ act: "deload-ex", id: ex.id, icon: "deload", tone: "grey", title: "Deload this exercise", sub: (dq.type === "isolation" ? "Isolation" : "Compound") + " lift: " + esc(dq.how.split(".")[0].toLowerCase()) + ", about half the sets. Kept out of records and trends.", right: sw(ex.deload) }))
    + grp('<div class="mpos col"><div class="mpos-h"><span class="mic grey">' + ic("order", "s") + '</span><span class="mtx"><b>Position</b><span>' + (inSS ? "Superset: moves as a pair · " : "") + "Tap where it should go</span></span></div>"
      + '<div class="poschips" role="group" aria-label="Position of ' + esc(ex.name) + '">' + blocks.map((_, k) => '<button class="poschip num" data-act="ex-moveto" data-id="' + ex.id + '" data-pos="' + k + '" aria-pressed="' + (k === bi) + '" aria-label="Position ' + (k + 1) + '">' + (k + 1) + "</button>").join("") + "</div></div>",
      ssRow,
      mi({ act: "reorder", icon: "grip", tone: "grey", title: "Reorder all exercises", sub: "Drag to arrange the whole workout", chev: true }))
    + grp(mi({ act: "ex-remove", id: ex.id, icon: "trash", tone: "red", title: "Remove exercise", danger: true })) + "</div>";
}

function reorderBody(m) {
  const list = m.tpl ? app.ui.tdraft.exercises : app.draft.exercises;
  const bl = C.blocksOf(list);
  const nm = (e) => (m.tpl ? nameOf(e.exerciseId) : e.name);
  const metaOf = (blk) => {
    const ns = blk.map((e) => (m.tpl ? e.sets : e.rows.filter(isWork).length));
    const d = m.tpl ? 0 : blk.reduce((a, e) => a + e.rows.filter((r) => isWork(r) && r.done).length, 0);
    const t = ns.length > 1 ? (ns.every((n) => n === ns[0]) ? ns[0] + " sets each" : ns.join(" + ") + " sets") : ns[0] + " set" + (ns[0] === 1 ? "" : "s");
    return t + (d ? " · " + d + " done" : "");
  };
  const picked = m.pick !== null && m.pick !== undefined;
  return head("Reorder exercises", "Drag the handle, or tap a number") + '<div class="modal-body"><ol class="rolist" data-rolist data-tpl="' + (m.tpl ? 1 : 0) + '">'
    + bl.map((blk, k) => '<li class="ro' + (m.pick === k ? " picked" : "") + '" data-k="' + k + '"><button class="ro-n num" data-act="ro-pick" data-id="' + k + '" aria-label="' + (m.pick === k ? "Cancel moving " : picked ? "Move here, position " + (k + 1) + ": " : "Pick to move: ") + esc(blk.map(nm).join(" and ")) + '">' + (k + 1) + "</button>"
      + '<div class="ro-t">' + (blk.length > 1 ? '<span class="ro-ss">Superset</span>' : "") + "<b>" + blk.map((e) => esc(nm(e))).join("<br>") + "</b><span>" + metaOf(blk) + "</span></div>"
      + '<span class="ro-h" data-drag="' + k + '" aria-hidden="true">' + ic("grip") + "</span></li>").join("")
    + "</ol>" + (picked ? '<p class="muted rnote">Now tap the number where it should go.</p>' : "")
    + '<button class="btn btn-accent btn-big" data-act="close-modal" style="margin-top:14px">Done</button></div>';
}

function pickerBody(m) {
  const { state, draft, ui } = app;
  const q = ui.pickQ.trim().toLowerCase(), subEx = m.sub ? exById(draft, m.sub) : null;
  const items = state.exercises.filter((e) => !e.archived && (!q || e.name.toLowerCase().includes(q)) && !(subEx && e.id === subEx.exerciseId))
    .slice().sort((a, b) => a.name.localeCompare(b.name))
    .map((e) => { const h = D.exposures(state, e.id); return '<li><button class="li" data-act="pick" data-id="' + esc(e.id) + '"><span class="t"><b>' + esc(e.name) + "</b><span>" + esc(equipLabel(e.equipment)) + (h.length ? " · last " + fmtShort(h[0].date) : " · no sessions yet") + "</span></span>" + ic(subEx ? "swap" : "plus", "s") + "</button></li>"; }).join("");
  const title = subEx ? "Substitute " + subEx.name : m.mode === "tpl" ? "Add to template" : "Add exercise";
  return head(title) + '<div class="modal-body">' + (subEx ? '<p class="muted" style="margin:0 0 10px;font-size:13px">' + (subEx.rows.some((r) => r.done) ? "Sets you finished stay under " + esc(subEx.name) + ". Only sets not yet done move to the new exercise, which is planned from its own last time." : "The new exercise is planned from its own last time, or logs a baseline.") + "</p>" : "")
    + '<label class="search">' + ic("search", "s") + '<span class="sr">Search exercises</span><input data-key="pickq" type="search" placeholder="Search or name a new one" value="' + esc(ui.pickQ) + '" autocomplete="off"></label>'
    + '<button class="btn btn-quiet" data-act="create-ex" style="width:100%;margin-top:10px;justify-content:flex-start">' + ic("plus", "s") + " Create exercise" + (q ? " “" + esc(ui.pickQ.trim()) + "”" : "") + "</button>"
    + '<ul class="list" style="box-shadow:none;border:1px solid var(--line)">' + (items || '<li class="li muted">No match. Create it above.</li>') + "</ul></div>";
}

function confirmBody(m) {
  return head(m.title) + '<div class="modal-body"><p style="margin:0 0 16px;color:var(--ink-2)">' + esc(m.body) + '</p><div class="actions"><button class="btn ' + (m.danger ? "btn-danger" : "btn-accent") + '" data-act="' + m.act + '" data-id="' + esc(m.id || "") + '">' + esc(m.ok) + '</button><button class="btn btn-quiet" data-act="close-modal">' + esc(m.cancel) + "</button></div></div>";
}

function histmenuBody(m) {
  return head("Workout") + '<div class="modal-body">' + grp(mi({ act: "hist-edit", id: m.id, icon: "pencil", title: "Edit workout", chev: true })) + grp(mi({ act: "hist-delete", id: m.id, icon: "trash", tone: "red", title: "Delete workout", danger: true })) + "</div>";
}

const SHEET = new Set(["settype", "wmenu", "exmenu", "histmenu", "rest", "lifts", "reorder", "backup"]);
const TALL = new Set(["picker", "edit", "importPreview", "inferTpl"]);

export function modalHTML() {
  const m = app.ui.modal;
  if (!m) return "";
  let body = "";
  switch (m.kind) {
    case "settype": body = settypeBody(m); break;
    case "wmenu": body = app.draft ? wmenuBody() : ""; break;
    case "exmenu": body = app.draft ? exmenuBody(m) : ""; break;
    case "rest": body = restBody(m); break;
    case "lifts": body = liftsBody(m); break;
    case "reorder": body = reorderBody(m); break;
    case "picker": body = pickerBody(m); break;
    case "tplpreview": body = tplPreviewBody(app, m); break;
    case "confirm": body = confirmBody(m); break;
    case "histmenu": body = histmenuBody(m); break;
    case "edit": body = editBody(m); break;
    case "createEx": body = createExBody(m); break;
    case "importUnit": body = importUnitBody(m); break;
    case "importPreview": body = importPreviewBody(m); break;
    case "inferTpl": body = inferBody(m); break;
    case "backup": body = backupBody(m); break;
    default: body = "";
  }
  if (!body) return "";
  const cls = "modal" + (SHEET.has(m.kind) ? " msheet" : "") + (TALL.has(m.kind) ? " tall" : "");
  const label = { settype: "Set type", wmenu: "Workout options", exmenu: "Exercise options", rest: "Rest", lifts: "Your lifts", reorder: "Reorder exercises", picker: "Choose an exercise", tplpreview: "Template", confirm: m.title, histmenu: "Workout", edit: "Edit workout", createEx: "Create exercise", importUnit: "Weight unit", importPreview: "Import preview", inferTpl: "Create templates", backup: "Backup" }[m.kind];
  return '<div class="scrim" data-act="close-modal"></div><div class="' + cls + '" role="dialog" aria-modal="true" tabindex="-1" aria-label="' + esc(label || "Dialog") + '">' + body + "</div>";
}

export function toastHTML() {
  const t = app.ui.toast;
  if (!t) return "";
  return '<div class="toast' + (app.ui.modal ? " top" : "") + '" role="status"><span>' + esc(t.text) + "</span>" + (t.undo ? '<button data-act="toast-undo">Undo</button>' : "") + "</div>";
}
