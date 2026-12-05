// Coach tab (prototype homeView): the plan card with the coach pick, lift status and notices (coach preview only),
// recent workouts. On first run it is a welcome card with "Import from Strong" and "Start empty workout".

import { exerciseById } from "../lib/model.js";
import * as D from "./data.js";
import { durTxt, esc, fmtDate, fmtLong, initials, loadTxt, short, todayStr } from "./format.js";
import { ic } from "./icons.js";
import { chip, evPill } from "./parts.js";

export function agoTxt(n) { return n === null || n === undefined ? "not done yet" : n === 0 ? "done today" : n === 1 ? "last done yesterday" : "last done " + n + " days ago"; }

/** The template the plan card and Start hero show: the open workout's, his pick, else the coach's pick. */
export function planTpl(state, draft, ui, today) {
  const tpls = state.templates || [];
  if (!tpls.length) return null;
  if (draft && draft.templateId) { const t = D.templateById(state, draft.templateId); if (t) return t; }
  if (ui.planTpl) { const t = D.templateById(state, ui.planTpl); if (t) return t; }
  const p = D.pick(state, today);
  return (p.templateId && D.templateById(state, p.templateId)) || tpls.find((t) => t.exercises.length) || tpls[0];
}

export function pageTop(title, today, extra = "") {
  return '<header class="top"><div style="flex:1"><p class="kicker">' + esc(fmtLong(today)) + "</p><h1>" + esc(title) + "</h1></div>" + extra + "</header>";
}

export function updateChip(ui) { return ui.updateReady ? '<button class="pillbtn" data-act="update-apply">' + ic("aup", "s") + "Update ready</button>" : ""; }

function planPicker(state, t, today) {
  const rec = D.pick(state, today);
  const recT = rec.templateId ? D.templateById(state, rec.templateId) : null;
  if (!recT) return "";
  const isRec = t.id === recT.id;
  const order = (rec.cycle || []).map((id) => D.templateById(state, id)).filter(Boolean);
  state.templates.forEach((x) => { if (!order.includes(x)) order.push(x); });
  if (order.length < 2) return "";
  const chips = order.map((x) => '<button class="ppick" data-act="plan-pick" data-id="' + esc(x.id) + '" aria-pressed="' + (x.id === t.id) + '">' + (x.id === recT.id ? ic("coach", "s") : "") + esc(x.name) + "</button>").join("");
  let why;
  if (isRec) {
    const text = String(rec.why || "").replace(/^Coach pick:\s*/, "");
    why = '<p class="pwhy">' + ic("coach", "s") + "<span><b>Coach pick:</b> " + esc(text) + "</span></p>";
  } else {
    why = '<p class="pwhy">' + ic("info", "s") + "<span>You picked " + esc(t.name) + ". The coach suggests <b>" + esc(recT.name) + "</b>, next in your cycle.</span>"
      + '<button class="pback" data-act="plan-pick" data-id="">Use ' + esc(recT.name) + "</button></p>";
  }
  return '<div class="ppicks" data-hs="plan" role="group" aria-label="Choose a workout">' + chips + "</div>" + why;
}

export function diffPill(d) { return d ? '<span class="cpill ' + d.tone + '">' + esc(d.label) + "</span>" : ""; }

function planCard(app, t, today) {
  const { state, draft } = app;
  const pv = D.preview(state, t.id, today);
  const on = D.coachOn(state);
  const rows = pv ? pv.draft.exercises.map((ex, idx) => {
    const v = pv.view.exercises[idx];
    const diff = D.planDiff(ex, v, on);
    const band = D.bandOf(state, t.id, ex.exerciseId);
    return '<li class="pc-row"><span class="pc-n num">' + (idx + 1) + '</span><div class="pc-t"><div class="pc-name">' + esc(ex.name) + (ex.superset ? '<span class="ss-tag">Superset</span>' : "") + "</div>"
      + (diff ? '<div class="pc-diff">' + diffPill(diff) + "<span>" + esc(diff.text) + "</span></div>" : "") + '</div><div class="pc-nums num">' + D.planNums(ex, v, band, (l) => loadTxt(l, ex.equipment)) + "</div></li>";
  }).join("") : "";
  const deloadWeek = state.coach && state.coach.deloadWeekUntil && today <= state.coach.deloadWeekUntil;
  const ago = D.lastDoneDays(state, today)[t.id];
  const cta = draft ? '<button class="btn hbtn" data-act="expand">' + ic("play", "s") + ' Resume · <span class="num" data-elapsed></span></button>'
    : '<button class="btn hbtn" data-act="start" data-id="' + esc(t.id) + '">' + ic("play", "s") + " Start " + esc(short(t.name)) + "</button>";
  const n = t.exercises.length;
  return '<section class="plancard"><div class="pc-head"><p class="hk">' + (draft ? "In progress" : deloadWeek ? "Next workout · deload week" : "Next workout") + '</p><div class="hn">' + esc(t.name) + '</div><div class="hm">' + n + " exercise" + (n === 1 ? "" : "s") + (n ? " · about " + D.tplMins(state, t) + " min" : "") + " · " + agoTxt(ago) + "</div>"
    + (draft ? "" : planPicker(state, t, today)) + cta + "</div>"
    + (rows ? '<ol class="pc-list">' + rows + "</ol>" : "") + "</section>";
}

function welcome(app) {
  const { state, draft } = app;
  if (draft) {
    return '<section class="hero"><p class="hk">In progress</p><div class="hn">' + esc(draft.name) + '</div><div class="hm"><span class="num" data-elapsed></span> elapsed</div>'
      + '<button class="btn hbtn" data-act="expand">' + ic("play", "s") + " Resume workout</button></section>";
  }
  if (!state.workouts.length) {
    return '<section class="hero welcome"><p class="hk">' + ic("coach", "s") + ' Welcome</p><div class="hn">Strong Coach</div><div class="hm">Bring your workouts over from a Strong export, or start logging today. Everything stays on this phone.</div>'
      + '<div class="hacts col"><button class="btn hbtn" data-act="import-strong">' + ic("history", "s") + ' Import from Strong</button><button class="btn hsec" data-act="start-empty">' + ic("plus", "s") + " Start empty workout</button></div></section>";
  }
  return '<section class="hero"><p class="hk">Next workout</p><div class="hn">No templates yet</div><div class="hm">Make templates from your recent workouts, so the coach can plan the next one.</div>'
    + '<div class="hacts col"><button class="btn hbtn" data-act="infer-open">' + ic("plus", "s") + ' Create templates</button><button class="btn hsec" data-act="start-empty">Start empty workout</button></div></section>';
}

// ---------- lift status (coach preview) ----------

export const LSTAT = {
  up: { label: "Progressing", icon: "trendup", sub: "A new best within the last 2 sessions" },
  hold: { label: "Holding", icon: "flat", sub: "No new best for 3–5 sessions. Normal between bests." },
  flag: { label: "Stalled", icon: "pause", sub: "No new best for 6+ sessions. The coach may suggest one change." },
  other: { label: "Not rated yet", icon: "info", sub: "New, a new rep range, or back after a break" }
};

/** Exercises by status key (up | hold | flag | other). Only lifts that have been logged are rated. */
export function liftsBy(state, key) {
  return (state.exercises || []).filter((e) => !e.archived).filter((e) => {
    const st = D.statusOf(state, e.id);
    const k = st ? D.STATUS_KEY[st.status] || "other" : "other";
    if (k === "other") return key === "other" && D.exposures(state, e.id).length > 0;
    return k === key;
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function liftStatusCard(state) {
  const c = { up: liftsBy(state, "up"), hold: liftsBy(state, "hold"), flag: liftsBy(state, "flag") };
  const n = c.up.length + c.hold.length + c.flag.length, other = liftsBy(state, "other").length;
  if (!n && !other) return "";
  const seg = ["up", "hold", "flag"].map((k) => (c[k].length ? '<i class="' + k + '" style="flex:' + c[k].length + '"></i>' : "")).join("");
  const row = (k) => {
    const L = c[k], names = L.slice(0, 2).map((x) => esc(x.name)).join(", ") + (L.length > 2 ? " +" + (L.length - 2) : "");
    return '<button class="ls-row ' + k + '" data-act="lifts" data-id="' + k + '"' + (L.length ? "" : " disabled") + '><span class="ls-ic">' + ic(LSTAT[k].icon, "s") + '</span><span class="ls-t"><b>' + LSTAT[k].label + "</b><span>" + (names || "None right now") + '</span></span><b class="ls-n num">' + L.length + "</b>" + ic("next", "s chev") + "</button>";
  };
  return '<h2 class="h2">Your lifts ' + chip("Experimental", "exp") + '</h2><section class="lstat card"><div class="ls-h"><b class="num">' + n + (n === 1 ? ' lift' : ' lifts') + '</b><span>rated on your last sessions</span></div><div class="ls-bar" aria-hidden="true">' + seg + "</div>"
    + row("up") + row("hold") + row("flag")
    + (other ? '<button class="ls-other" data-act="lifts" data-id="other">' + other + " not rated yet " + ic("next", "s") + "</button>" : "") + "</section>";
}

// ---------- notices (coach preview) ----------

function noticeLift(state, n) { if (n.kind === "lightWeek") return "All lifts"; const e = exerciseById(state, n.exerciseId); return e ? e.name : "Lift"; }

function appliedText(state, n) {
  const name = noticeLift(state, n);
  if (n.kind === "lightWeek") return "Deload week: workouts for the next 7 days start as deload sessions.";
  if (n.kind === "deloadLift") return "The next workout with " + name + " starts it as a deload. Turn it off from the exercise’s ⋯ menu.";
  if (n.kind === "pushLoad") return "The next workout with " + name + " plans it at " + n.to + " on set 1, then the other sets at their usual reps.";
  return "Applied.";
}

export function noticeHTML(state, n) {
  const lift = noticeLift(state, n);
  if (n.state === "dismissed") return '<div class="card notice dismissed"><span class="muted" style="font-size:13px">' + esc(lift) + ': hidden for now</span><button class="linkbtn" data-act="notice-undo" data-id="' + esc(n.key) + '">Undo</button></div>';
  const facts = n.facts && n.facts.length ? '<dl class="facts">' + n.facts.map((f) => "<dt>" + esc(f[0]) + '</dt><dd class="num">' + esc(f[1]) + "</dd>").join("") + "</dl>" : "";
  const icon = n.kind === "deloadLift" ? "deload" : n.kind === "lightWeek" ? "calendar" : "spark";
  const foot = n.state === "applied"
    ? '<div class="nd-applied">' + ic("check", "s") + "<span>" + esc(appliedText(state, n)) + '</span></div><div class="actions"><button class="btn btn-quiet" data-act="notice-undo" data-id="' + esc(n.key) + '">Undo</button></div>'
    : '<div class="actions"><button class="btn btn-accent" data-act="notice-apply" data-id="' + esc(n.key) + '">' + esc(n.applyLabel || "Apply") + '</button><button class="btn btn-quiet" data-act="notice-dismiss" data-id="' + esc(n.key) + '">Not now</button></div>';
  return '<article class="card notice' + (n.state === "applied" ? " applied" : "") + '"><div class="nh"><span class="nic">' + ic(icon, "s") + '</span><div><span class="lift">' + esc(lift) + "</span><h3>" + esc(n.title) + "</h3></div></div>"
    + facts + "<p>" + esc(n.body) + '</p><div class="tags">' + (n.tags || []).map(evPill).join("") + "</div>" + foot + "</article>";
}

// ---------- the page ----------

export function homeView(app) {
  const { state, draft, ui } = app;
  const today = todayStr();
  const t = planTpl(state, draft, ui, today);
  const gear = '<button class="icon-btn round" data-act="settings" aria-label="Settings">' + ic("gear") + "</button>";
  let h = '<main class="page">' + pageTop("Coach", today, updateChip(ui) + gear);
  h += t ? planCard(app, t, today) : welcome(app);
  if (D.coachOn(state)) {
    h += liftStatusCard(state);
    const list = D.homeNotices(state, today);
    if (list.length) {
      const open = list.filter((x) => x.state !== "dismissed").length;
      h += '<h2 class="h2">Coach notices <span class="count num">' + open + "</span>" + chip("Experimental", "exp") + "</h2>" + list.map((n) => noticeHTML(state, n)).join("");
    }
  }
  const recent = D.cards(state).slice(0, 3).map((c) => '<li><button class="rrow" data-act="tab" data-id="history"><span class="tbadge sm b' + D.badgeIndex(state, c.templateId, c.name) + '">' + esc(initials(c.name)) + '</span><span class="tt"><b>' + esc(c.name) + "</b><span>" + fmtDate(c.date) + (c.durationSec ? " · " + durTxt(c.durationSec) : "") + "</span></span>"
    + (c.prCount ? '<span class="cpill gold">' + ic("trophy", "s") + c.prCount + " PR" + (c.prCount > 1 ? "s" : "") + "</span>" : "") + ic("next", "s chev") + "</button></li>").join("");
  if (recent) h += '<h2 class="h2 sp"><span>Recent workouts</span><button class="pillbtn" data-act="tab" data-id="history">See all</button></h2><ul class="rlist card">' + recent + "</ul>";
  h += '<p class="footnote">' + ic("info", "s") + "<span>The coach reports what you lifted. It does not measure muscle growth, and it cannot tell when you need rest; it can only remind you of your own pattern.</span></p>";
  return h + "</main>";
}
