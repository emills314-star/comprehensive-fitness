// Click handlers (prototype `A`), keyed by data-act. Every change goes through app/lib/commands and is saved
// through commitState / commitDraft. Handlers may return a Promise; main.js renders after each one.

import * as C from "../lib/commands.js";
import { addExercise as addCatalogExercise, exerciseById, isWorkingType } from "../lib/model.js";
import { lastTime } from "../lib/history.js";
import * as push from "../lib/push.js";
import * as store from "../lib/store.js";
import { equipmentFromName } from "../lib/strong-csv.js";
import { announceCleared, app, commitDraft, commitState, draftSaved, dropPendingDraft, epochCurrent, postDraftState, reloadState, render, resetToEmpty, settle, toast, warnPush } from "./ctx.js";
import * as D from "./data.js";
import { templateDiffs } from "./finish.js";
import { short, todayStr } from "./format.js";
import * as I from "./importer.js";
import { restCtx } from "./modals.js";
import { inventory } from "./plates.js";
import { editorDraft, editorExercise, editorToTemplate } from "./start.js";
import { exById, findRow } from "./workout.js";

const isWork = (r) => isWorkingType(r.type);
const now = () => Date.now();
const id = (t) => t.dataset.id;
const setDraft = (fn) => { if (app.draft) commitDraft(fn(app.draft)); };
const setSettings = (patch) => commitState({ ...app.state, settings: { ...app.state.settings, ...patch } });

/** After the next render: scroll this element into view (or the editor to its end). */
function scrollAfter(selector) { app.ui.scrollTo = selector; }

function minimiseOpen() { if (app.draft && !app.draft.minimized) commitDraft(C.setMinimized(app.draft, true)); }
function expand() { if (app.draft && app.draft.minimized) commitDraft(C.setMinimized(app.draft, false)); }

function freeLetter(list) {
  const used = new Set(list.map((e) => e.superset).filter(Boolean));
  return "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find((l) => !used.has(l)) || null;
}

async function startTemplate(templateId) {
  if (app.draft) { app.ui.modal = null; expand(); toast("A workout is already open"); return; }
  if (!epochCurrent()) {
    // Another tab replaced the data from a backup: this tab's templates and lifts are out of date (Astra final check).
    app.ui.modal = null;
    await reloadState();
    toast("Your data was replaced in another tab. Check the workout and start again.");
    render();
    return;
  }
  const d = C.startWorkout(app.state, { templateId, now: now() });
  app.ui.modal = null; app.ui.planTpl = null; app.ui.dlNo = {}; app.ui.noteOpen = {}; app.ui.swapOpen = {};
  commitDraft(d);
  await draftSaved();
  if (!epochCurrent() && app.draft && app.draft.id === d.id) {
    // A backup replace began while this workout was opening: close it again, before anything is logged.
    commitDraft(null);
    await reloadState();
    toast("Your data was replaced in another tab. Start the workout again.");
    render();
  }
}

// ---------- exercise picker ----------

function pickExercise(exerciseId, ctx) {
  const m = ctx || app.ui.modal || {};
  app.ui.modal = null;
  const e = exerciseById(app.state, exerciseId);
  if (!e) return;
  if (m.mode === "tpl") {
    const d = app.ui.tdraft;
    const lt = lastTime(app.state, exerciseId, { today: todayStr() });
    d.exercises.push(editorExercise(app.state, { exerciseId, warmups: 0, sets: lt ? lt.sets.length : 3, band: e.band || null, step: null, tag: "", superset: null, note: "" }));
    toast(e.name + " added to the template");
    scrollAfter("editor-end");
    return;
  }
  if (!app.draft) return;
  if (m.sub) {
    const old = exById(app.draft, m.sub);
    const before = app.draft;
    const next = C.substituteExercise(app.state, app.draft, m.sub, exerciseId, { now: now() });
    if (next === before) return;
    commitDraft(C.setMinimized(next, false));
    toast((old ? old.name : "Exercise") + " → " + e.name);
    const nx = next.exercises.find((x) => x.exerciseId === exerciseId && !before.exercises.includes(x));
    if (nx) scrollAfter('[data-ex="' + nx.id + '"]');
    return;
  }
  const next = C.addExercise(app.state, app.draft, exerciseId, { now: now() });
  commitDraft(C.setMinimized(next, false));
  toast(m.created ? "Created " + e.name : e.name + " added");
  const nx = next.exercises[next.exercises.length - 1];
  if (nx) scrollAfter('[data-ex="' + nx.id + '"]');
}

// ---------- rest picker ----------

// Materialise every position of this kind first, so a later set keeps its own value instead of
// inheriting the new one through "past the end the last value repeats".
function restSet(r, kind, i, v, count) { const a = r[kind]; const n = Math.max(i + 1, count || 0); for (let k = 0; k < n; k++) if (a[k] === undefined) a[k] = C.restAt(r, kind, k); a[i] = v; }

function saveRest(m) {
  const c = restCtx(m);
  if (!c) return;
  if (m.tpl) {
    const x = app.ui.tdraft.exercises[m.i];
    x.rests = { warm: x.rests.warm.slice(), work: x.rests.work.slice() };
    if (m.scope === "one") restSet(x.rests, c.kind, c.idx, m.val, c.kind === "warm" ? x.warmups : x.sets);
    else (m.scope === "all" ? ["warm", "work"] : [c.kind]).forEach((k) => { x.rests[k] = Array.from({ length: Math.max(1, k === "warm" ? x.warmups : x.sets) }, () => m.val); });
    return;
  }
  const r = C.setRowRest(app.state, app.draft, m.id, m.val, m.scope, { now: now() });
  commitState(r.state);
  commitDraft(r.draft);
  toast("Rest saved for " + c.name);
}

function doReorder(tpl, from, to) {
  if (tpl) {
    const d = app.ui.tdraft, b = C.blocksOf(d.exercises);
    const blk = b.splice(from, 1)[0];
    b.splice(Math.max(0, Math.min(b.length, to)), 0, blk);
    const before = d.exercises;
    d.exercises = [].concat(...b);
    // A validation message stays on its exercise when the order changes (Terra r5).
    if (d.bad) { const bad = {}; Object.keys(d.bad).forEach((k) => { const j = d.exercises.indexOf(before[Number(k)]); if (j >= 0) bad[j] = d.bad[k]; }); d.bad = bad; }
    toast("Order updated");
    return;
  }
  const b = C.blocksOf(app.draft.exercises);
  if (b[from]) setDraft((d) => C.moveExercise(d, b[from][0].id, to));
}

// ---------- templates ----------

function saveTemplate() {
  const d = app.ui.tdraft;
  const tpl = editorToTemplate(d);
  const v = C.validateTemplate(app.state, tpl);
  if (!v.ok) {
    d.bad = v.errors.exercises || {};
    if (v.errors.name) { toast(v.errors.name); app.ui.focusKey = "tname"; } else toast("Check the highlighted exercise");
    return;
  }
  const r = d.isNew ? C.createTemplate(app.state, tpl, { now: now() }) : C.updateTemplate(app.state, tpl, { now: now() });
  if (!r.template) { toast((r.errors && r.errors.name) || "Not saved"); return; }
  let s = r.state;
  d.exercises.forEach((x) => {
    const warm = [], work = [];
    for (let a = 0; a < x.warmups; a++) warm.push(C.restAt(x.rests, "warm", a));
    for (let a = 0; a < Math.max(1, x.sets); a++) work.push(C.restAt(x.rests, "work", a));
    s = C.setExerciseRests(s, x.exerciseId, { warm, work });
  });
  commitState(s);
  app.ui.tdraft = null;
  app.ui.modal = { kind: "tplpreview", id: r.template.id };
  toast((d.isNew ? "Created " : "Saved ") + r.template.name);
}

// ---------- finishing ----------

/**
 * Finish: the workout goes into history first; the open workout is removed and the summary shown only after that
 * save succeeded. If it failed, the open workout stays as it was and nothing is lost (Astra final review: history
 * and draft were written independently, so a failed history write with a successful draft removal lost the workout).
 * A page closed between the two writes is recovered at boot: a draft whose id is already in history is dropped.
 */
async function finishGo() {
  let draft = app.draft;
  const before = app.state, at = now();
  if (!draft || app.ui.finishing) return;
  let r = C.finishWorkout(before, draft, at);
  app.ui.modal = null;
  if (!r.workout) {
    // Show the set that needs fixing (Astra final review).
    const retired = r.rowId && app.draft.exercises.find((e) => e.swappedTo && e.rows.some((x) => x.id === r.rowId));
    if (retired) {
      // A set kept from before a swap is read-only: offer to leave it out instead (Astra final check).
      app.ui.modal = { kind: "confirm", title: "A set can't be saved", body: r.error.replace(" Fix it or uncheck it.", "") + " It was done before the swap to " + retired.swappedTo + " and can't be edited. Leave it out and finish?", ok: "Leave it out and finish", act: "drop-bad-go", id: r.rowId, cancel: "Keep going" };
      return;
    }
    if (r.rowId) { if (app.draft.minimized) commitDraft(C.setMinimized(app.draft, false)); app.ui.focusKey = r.rowId + ":" + (r.field || "reps"); }
    toast(r.error || "Not saved");
    return;
  }
  app.ui.finishing = true;
  render();
  let saved, missed = null;
  try {
    saved = await commitState(r.state);
    // The workout stayed editable while history was saving. A change accepted meanwhile (an edited set, a sync from
    // another tab) is saved too before the workout closes, never dropped (Astra re-review).
    // The workout is frozen while Finish saves (commitDraft refuses changes), so this only catches a change that
    // slipped in another way; it runs until the saved copy matches the open one.
    while (saved && saved.ok && app.draft && app.draft.id === draft.id && app.draft !== draft) {
      const newer = app.draft, r2 = C.finishWorkout(before, newer, at);
      if (!r2.workout) { missed = r2.error || "that change could not be saved"; break; }
      const s2 = await commitState(r2.state);
      if (!s2 || !s2.ok) { if (app.state === r2.state) app.state = r.state; missed = (s2 && s2.error) || "storage failed"; break; }
      r = r2; draft = newer;
    }
  } finally { app.ui.finishing = false; }
  if (!saved || !saved.ok) {
    if (app.state === r.state) app.state = before; // nothing else changed the state meanwhile
    toast("Not saved: " + ((saved && saved.error) || "storage failed") + ". Your workout is still open; try Finish again.");
    render();
    return;
  }
  const tpl = draft.templateId ? D.templateById(before, draft.templateId) : null;
  app.ui.summary = { summary: r.summary, workout: r.workout, draft, diffs: templateDiffs(before, draft), tplName: tpl ? tpl.name : null, tplAnswer: null };
  app.ui.toast = null;
  if (app.draft && app.draft.id === draft.id) commitDraft(null);
  if (missed) toast("Saved without your last change (" + missed + "). Edit it in History.");
  push.cancelRest("finished").catch(() => undefined);
  const days = app.state.settings.reminderDays || 0;
  if (days > 0) push.scheduleReminder(days).then((r) => warnPush(r, "reminder"), () => undefined);
  window.scrollTo(0, 0);
  render();
}

// ---------- notices ----------

function noticeOf(key) { return D.homeNotices(app.state, todayStr()).find((n) => n.key === key) || null; }

// ---------- history edit ----------

function editDraftOf(w) {
  return { name: w.name, date: w.date, unit: w.unit, exercises: w.exercises.map((x) => ({ name: x.name, sets: x.sets.map((s) => ({ type: s.type, load: s.load === null || s.load === undefined ? "" : String(s.load), reps: s.reps === null || s.reps === undefined ? "" : String(s.reps), rpe: s.rpe === null || s.rpe === undefined ? "" : String(s.rpe) })) })) };
}

function saveEdit() {
  const m = app.ui.modal;
  const w = app.state.workouts.find((x) => x.id === m.id);
  if (!w) { app.ui.modal = null; return; }
  for (const x of m.draft.exercises) for (const s of x.sets) {
    if (s.reps === "" || !Number.isInteger(Number(s.reps))) { toast("Every set needs whole-number reps"); return; }
    if (s.load !== "" && !(Number(s.load) >= 0)) { toast("Check the weights"); return; }
    if (s.rpe !== "" && !(Number(s.rpe) >= 1 && Number(s.rpe) <= 10)) { toast("RPE is 1 to 10, or leave it empty"); return; }
  }
  const edited = { exercises: w.exercises.map((x, ei) => ({ ...x, sets: x.sets.map((s, si) => { const e = m.draft.exercises[ei].sets[si]; return { ...s, load: e.load === "" ? null : Number(e.load), reps: Number(e.reps), rpe: e.rpe === "" || e.rpe === undefined ? null : Number(e.rpe) }; }) })) };
  const r = C.editWorkout(app.state, m.id, edited, { now: now() });
  if (r.error) { toast("Not saved: " + r.error); return; }
  commitState(r.state);
  app.ui.modal = null;
  toast("Workout updated");
}

// ---------- the handlers ----------

export const A = {
  tab(t) { app.ui.tab = id(t); app.ui.page = null; app.ui.liftFromWorkout = false; app.ui.modal = null; minimiseOpen(); window.scrollTo(0, 0); },
  settings() { app.ui.page = "settings"; app.ui.pushMsg = null; window.scrollTo(0, 0); },
  // Back from a lift page opened inside the open workout (⋯ → History and records) reopens the workout (Terra r14b).
  back() { const w = app.ui.page === "lift" && app.ui.liftFromWorkout; app.ui.page = null; app.ui.liftFromWorkout = false; if (w) expand(); else window.scrollTo(0, 0); },
  lift(t) {
    app.ui.liftId = id(t); app.ui.page = "lift"; app.ui.liftTab = t.dataset.tab || "overview"; app.ui.liftDate = t.dataset.date || null;
    app.ui.liftFromWorkout = !!(app.draft && !app.draft.minimized);
    app.ui.modal = null; minimiseOpen();
    if (app.ui.liftDate) scrollAfter("[data-hi]"); else window.scrollTo(0, 0);
  },
  "lift-tab"(t) { app.ui.liftTab = id(t); app.ui.liftDate = null; window.scrollTo(0, 0); },
  "close-modal"() { app.ui.modal = null; }, // a double tap's second tap is held back in main.js (Terra r9/r10)
  "toast-undo"() { const t = app.ui.toast; app.ui.toast = null; if (t && t.undo) t.undo(); },

  // settings
  theme(t) { setSettings({ theme: id(t) }); },
  "coach-pref"() { const on = !app.state.settings.coach; setSettings({ coach: on }); toast(on ? "Coach preview on" : "Coach preview off"); },
  units(t) { setSettings({ units: id(t) === "kg" ? "kg" : "lb" }); },
  bar(t) {
    const u = app.state.settings.units, I0 = inventory(app.state, u), stp = u === "kg" ? 2.5 : 5;
    const plates = { ...app.state.settings.plates, [u]: { ...(app.state.settings.plates || {})[u], bar: Math.max(0, I0.bar + Number(id(t)) * stp), have: { ...I0.have } } };
    setSettings({ plates });
  },
  plate(t) {
    const u = app.state.settings.units, I0 = inventory(app.state, u), k = String(Number(id(t)));
    const plates = { ...app.state.settings.plates, [u]: { bar: I0.bar, have: { ...I0.have, [k]: !I0.have[k] } } };
    setSettings({ plates });
  },
  defrest(t) { setSettings({ defaultRest: Math.max(15, Math.min(600, app.state.settings.defaultRest + Number(id(t)))) }); },
  async "rest-alerts"() {
    if (app.ui.pushBusy) return;
    if (app.state.settings.restAlerts && push.pushStatus().enabled) {
      setSettings({ restAlerts: false }); app.ui.pushMsg = null;
      await push.disablePush().catch(() => undefined);
      return;
    }
    app.ui.pushBusy = true; app.ui.pushMsg = null; render();
    let r;
    try { r = await push.enablePush(app.state); } catch (error) { r = { ok: false, message: String(error && error.message || error) }; }
    app.ui.pushBusy = false;
    if (r.ok) {
      setSettings({ restAlerts: true });
      toast("Rest alerts on");
      if (app.state.settings.reminderDays > 0) push.scheduleReminder(app.state.settings.reminderDays).then((r) => warnPush(r, "reminder"), () => undefined);
    } else {
      setSettings({ restAlerts: false });
      app.ui.pushMsg = r.message || "Alerts could not be turned on.";
    }
  },
  remind(t) {
    const d = Number(id(t)) || 0;
    setSettings({ reminderDays: d });
    if (!d) push.cancelReminder().catch(() => undefined);
    else if (app.state.settings.restAlerts) push.scheduleReminder(d).then((r) => warnPush(r, "reminder"), () => undefined);
  },
  "data-export"() { I.startExport(); },
  "backup-save"() { I.saveExport(); },
  "backup-share"() { return I.shareExport(); },
  "data-import"() { return I.importBackupFile(); },
  "backup-go"() { return I.applyBackup(); },
  "data-clear"() {
    app.ui.modal = { kind: "confirm", title: "Clear this app’s data?", body: "This deletes every workout, template and setting in Strong Coach on this phone, and cannot be undone. Export a backup first. Your Strong app and the old Comprehensive Fitness app are not touched.", ok: "Clear this app’s data", act: "clear-go", cancel: "Keep my data", danger: true };
  },
  async "clear-go"() {
    app.ui.modal = null;
    await settle();
    dropPendingDraft();
    // Turn alerts off first, while this phone's push credentials still exist: clearing deletes the sc:push:* keys
    // that cancelling needs. This cancels a rest alert (also one started in another tab: the record is shared) and
    // the inactivity reminder, unsubscribes and revokes the server installation (Terra r16; Astra final review).
    const off = await push.disablePush().catch(() => ({ ok: false }));
    const retry = off && off.ok ? null : push.pendingRevokeIdentity();
    const r = await store.clearAppData();
    push.keepPendingRevoke(retry); // the server is told later, when the phone is back online
    resetToEmpty();
    announceCleared();
    postDraftState();
    const alertNote = off && off.ok ? "" : retry ? " Alerts are off on this phone; the server is told when you are back online, and an alert set earlier may still arrive until then." : " A lock-screen alert set earlier may still arrive.";
    toast((r.ok ? "This app’s data was cleared." : "Not everything was cleared: " + r.error + ".") + alertNote);
  },

  // import
  "import-strong"() { app.ui.modal = null; return I.importStrong(); },
  "imp-unit"(t) { const m = app.ui.modal; if (m) I.previewStrong(m.text, id(t), m.fileName); },
  "imp-unit-change"() { const m = app.ui.modal; if (m) app.ui.modal = { kind: "importUnit", text: m.text, fileName: m.fileName }; },
  "imp-decide"(t) { const m = app.ui.modal; if (m && m.decisions) m.decisions[id(t)] = t.dataset.v; },
  "imp-apply"() { I.applyStrong(); },
  "infer-open"() { I.offerTemplates(true); },
  "infer-toggle"(t) { const x = app.ui.modal.items[Number(id(t))]; if (x) x.on = !x.on; },
  "infer-go"() { I.createInferred(); },

  // coach tab
  "plan-pick"(t) { app.ui.planTpl = id(t) || null; },
  start(t) { return startTemplate(id(t) || null); },
  "start-empty"() { return startTemplate(null); },
  expand() { expand(); },
  lifts(t) { app.ui.modal = { kind: "lifts", st: id(t) }; },
  "notice-apply"(t) { const n = noticeOf(id(t)); if (n) commitState(C.applyNotice(app.state, n, { now: now() })); },
  "notice-dismiss"(t) { const n = noticeOf(id(t)); if (n) commitState(C.dismissNotice(app.state, n, { now: now() })); },
  "notice-undo"(t) { const n = noticeOf(id(t)); if (n) commitState(C.undoNotice(app.state, n, { now: now() })); },
  "update-apply"() {
    navigator.serviceWorker?.getRegistration("/app/").then((reg) => {
      if (reg && reg.waiting) reg.waiting.postMessage({ type: "SC_SKIP_WAITING", draftOpen: !!app.draft });
      else { app.ui.updateReady = false; render(); }
    }).catch(() => undefined);
  },

  // templates
  tplpreview(t) { app.ui.modal = { kind: "tplpreview", id: id(t) }; },
  "tpl-new"() { app.ui.tdraft = editorDraft(app.state, null); app.ui.modal = null; },
  "tpl-edit"(t) { const tpl = D.templateById(app.state, id(t)); if (tpl) { app.ui.tdraft = editorDraft(app.state, tpl); app.ui.modal = null; } },
  "tpl-delete"(t) {
    const r = C.deleteTemplate(app.state, id(t));
    if (!r.undo) return;
    commitState(r.state); app.ui.modal = null;
    if (app.ui.planTpl === id(t)) app.ui.planTpl = null;
    toast(short(r.undo.template.name) + " deleted", () => commitState(C.restoreTemplate(app.state, r.undo)));
  },
  "te-cancel"() { const d = app.ui.tdraft; app.ui.tdraft = null; if (d && !d.isNew) app.ui.modal = { kind: "tplpreview", id: d.id }; },
  "te-save"() { saveTemplate(); },
  "te-del"(t) {
    const d = app.ui.tdraft, i = Number(id(t)), x = d.exercises.splice(i, 1)[0];
    const e = exerciseById(app.state, x.exerciseId);
    // The other exercises keep their validation messages; Undo puts this one's back (Terra r6).
    const was = d.bad || {}, shifted = {};
    Object.keys(was).forEach((k) => { const n = Number(k); if (n < i) shifted[n] = was[k]; else if (n > i) shifted[n - 1] = was[k]; });
    d.bad = shifted;
    toast((e ? e.name : "Exercise") + " removed", () => {
      const cur = app.ui.tdraft === d ? d.exercises.indexOf(x) : -1;
      if (cur >= 0) return;
      d.exercises.splice(i, 0, x);
      const back = {};
      Object.keys(d.bad || {}).forEach((k) => { const n = Number(k); back[n >= i ? n + 1 : n] = d.bad[k]; });
      if (was[i] !== undefined) back[i] = was[i];
      d.bad = back;
    });
  },
  "te-rest"(t) {
    const x = app.ui.tdraft.exercises[Number(id(t))], dd = Number(t.dataset.d);
    x.rests = { warm: x.rests.warm.slice(), work: x.rests.work.slice() };
    for (let k = 0; k < x.sets; k++) restSet(x.rests, "work", k, Math.max(15, Math.min(600, (C.restAt(x.rests, "work", k) || 0) + dd)));
  },
  "te-restset"(t) {
    const i = Number(id(t)), j = Number(t.dataset.j), x = app.ui.tdraft.exercises[i], k = j < x.warmups ? "warm" : "work";
    app.ui.modal = { kind: "rest", tpl: true, i, j, val: C.restAt(x.rests, k, k === "warm" ? j : j - x.warmups), scope: "one" };
  },
  "te-addset"(t) { app.ui.tdraft.exercises[Number(id(t))].sets++; },
  "te-delset"(t) {
    const x = app.ui.tdraft.exercises[Number(id(t))], j = Number(t.dataset.j);
    if (j < x.warmups) x.warmups--; else if (x.sets <= 1) toast("Keep at least one working set"); else x.sets--;
  },
  "te-type"(t) {
    const x = app.ui.tdraft.exercises[Number(id(t))], j = Number(t.dataset.j);
    if (j < x.warmups) { x.warmups--; x.sets++; } else if (x.sets <= 1) toast("Keep at least one working set"); else { x.sets--; x.warmups++; }
  },
  "te-ss"(t) {
    const list = app.ui.tdraft.exercises, i = Number(id(t)), x = list[i], nx = list[i + 1];
    if (!nx) return;
    if (x.superset && nx.superset === x.superset) { x.superset = null; nx.superset = null; return; }
    const l = freeLetter(list);
    if (list[i + 2] && nx.superset && list[i + 2].superset === nx.superset) list[i + 2].superset = null;
    x.superset = l; nx.superset = l;
  },
  "te-add"() { app.ui.pickQ = ""; app.ui.modal = { kind: "picker", mode: "tpl" }; },

  // workout
  minimise() { minimiseOpen(); app.ui.modal = null; app.ui.focusSel = '.mini[data-act="expand"]'; }, // focus moves to the bar (Terra r7)
  wmenu() { app.ui.modal = { kind: "wmenu" }; },
  exmenu(t) { app.ui.modal = { kind: "exmenu", id: id(t) }; },
  "note-open"(t) { app.ui.noteOpen[id(t)] = true; app.ui.modal = null; app.ui.focusKey = "note:" + id(t); },
  "ex-remove"(t) {
    const d = app.draft, i = d.exercises.findIndex((e) => e.id === id(t)), ex = d.exercises[i];
    if (!ex) return;
    setDraft((x) => C.removeExercise(x, ex.id)); app.ui.modal = null;
    toast(ex.name + " removed", () => { if (!app.draft || app.draft.exercises.some((e) => e.id === ex.id)) return; const list = app.draft.exercises.slice(); list.splice(Math.min(i, list.length), 0, ex); commitDraft({ ...app.draft, exercises: list }); });
  },
  "coach-toggle"() { const on = !app.draft.coachOn; setDraft((d) => C.setCoach(d, on)); toast(on ? "Coach on" : "Coach off: last time’s numbers"); },
  settype(t) { app.ui.modal = { kind: "settype", id: id(t) }; },
  "settype-pick"(t) { setDraft((d) => C.setType(d, id(t), t.dataset.type)); app.ui.modal = null; },
  check(t) {
    const f = findRow(app.draft, id(t));
    if (!f.row) return;
    if (f.row.done) { setDraft((d) => C.uncompleteSet(d, f.row.id)); return; }
    const c = C.canComplete(app.draft, f.row.id);
    if (!c.ok) { toast(c.error); app.ui.focusKey = f.row.id + ":" + (/reps/i.test(c.error) ? "reps" : f.row.load === "" ? "load" : "reps"); return; }
    setDraft((d) => C.completeSet(d, f.row.id, { now: now() }));
    app.ui.restOverAt = 0;
  },
  addset(t) { setDraft((d) => C.addSet(app.state, d, id(t))); },
  delrow(t) {
    const f = findRow(app.draft, id(t));
    app.ui.modal = null;
    if (!f.row) return;
    const exId = f.ex.id, row = f.row, at = f.i;
    setDraft((d) => C.deleteSet(d, row.id));
    toast("Set deleted", () => {
      const ex = exById(app.draft, exId);
      if (!ex || ex.rows.some((r) => r.id === row.id)) return;
      const rows = ex.rows.slice(); rows.splice(Math.min(at, rows.length), 0, row);
      commitDraft({ ...app.draft, exercises: app.draft.exercises.map((e) => (e.id === exId ? { ...e, rows } : e)) });
    });
  },
  "aw-apply"(t) { setDraft((d) => C.applyAddWeight(d, id(t))); },
  "ov-undo"(t) { setDraft((d) => C.undoOverride(d, id(t), t.dataset.ov)); },
  "deload-ex"(t) {
    const ex = exById(app.draft, id(t));
    if (!ex) return;
    setDraft((d) => C.setExerciseDeload(d, ex.id, !ex.deload));
    toast(!ex.deload ? ex.name + ": deload today" : ex.name + ": normal session");
  },
  "dl-no"(t) { app.ui.dlNo[id(t)] = true; },
  "deload-wk"() { const on = !app.draft.deload; setDraft((d) => C.setSessionDeload(d, on)); toast(on ? "Deload session: kept out of records and trends" : "Deload off: normal session"); },
  "fix-entry"(t) { app.ui.focusKey = id(t) + ":reps"; },
  "confirm-entry"(t) { setDraft((d) => C.confirmEntry(d, id(t))); },
  "swap-toggle"(t) { app.ui.swapOpen[id(t)] = !app.ui.swapOpen[id(t)]; },
  "sub-open"(t) {
    // Sets done before a swap are kept read-only, so a checked set with bad numbers is fixed first (Astra re-review).
    const bad = app.draft && C.badCheckedRow(app.draft, id(t));
    if (bad) { app.ui.focusKey = bad.rowId + ":" + bad.field; toast(bad.error.replace("Fix it or uncheck it.", "Fix it or uncheck it before swapping.")); return; }
    app.ui.pickQ = ""; app.ui.modal = { kind: "picker", sub: id(t) };
  },
  picker() { app.ui.pickQ = ""; app.ui.modal = { kind: "picker" }; },
  pick(t) { pickExercise(id(t)); },
  "ex-moveto"(t) { setDraft((d) => C.moveExercise(d, id(t), Number(t.dataset.pos))); },
  "ex-ss"(t) {
    const d = app.draft, i = d.exercises.findIndex((e) => e.id === id(t)), ex = d.exercises[i];
    if (!ex) return;
    if (ex.superset) {
      let next = d;
      d.exercises.filter((e) => e.superset === ex.superset).forEach((e) => { next = C.setSuperset(next, e.id, null); });
      commitDraft(next); toast("Superset removed");
    } else {
      const nx = d.exercises[i + 1];
      if (!nx) return;
      const l = freeLetter(d.exercises);
      commitDraft(C.setSuperset(C.setSuperset(d, ex.id, l), nx.id, l)); toast("Superset with " + nx.name);
    }
    app.ui.modal = null;
  },
  "rest-edit"(t) { const f = findRow(app.draft, id(t)); if (f.row) app.ui.modal = { kind: "rest", id: f.row.id, val: f.row.rest || 0, scope: "one" }; },
  "rest-step"(t) { const m = app.ui.modal; m.val = Math.max(0, Math.min(600, m.val + Number(id(t)))); },
  "rest-val"(t) { app.ui.modal.val = Number(id(t)); },
  "rest-scope"(t) { app.ui.modal.scope = id(t); },
  "rest-save"() { const m = app.ui.modal; app.ui.modal = null; saveRest(m); },
  reorder(t) { app.ui.modal = { kind: "reorder", tpl: t.dataset.tpl === "1", pick: null }; },
  "ro-pick"(t) {
    const m = app.ui.modal, k = Number(id(t));
    if (m.pick === null || m.pick === undefined) { m.pick = k; return; }
    const from = m.pick; m.pick = null;
    if (from !== k) doReorder(m.tpl, from, k);
  },
  "rest-add"() { setDraft((d) => C.adjustRest(d, 15, { now: now() })); app.ui.restOverAt = 0; },
  "rest-sub"() { setDraft((d) => C.adjustRest(d, -15, { now: now() })); },
  "rest-skip"() { setDraft((d) => C.clearRest(d)); app.ui.restOverAt = 0; },
  "create-ex"(t) {
    const from = app.ui.modal && app.ui.modal.kind === "picker" ? { ...app.ui.modal } : null;
    const name = from ? app.ui.pickQ.trim() : "";
    app.ui.modal = { kind: "createEx", name, equipment: name ? equipmentFromName(name) : "barbell", movement: "", from, lib: t.dataset.from === "lib", error: null };
    app.ui.focusKey = "cxname";
  },
  "cx-eq"(t) { app.ui.modal.equipment = id(t); },
  "cx-mv"(t) { app.ui.modal.movement = id(t); },
  "cx-save"() {
    const m = app.ui.modal;
    const r = addCatalogExercise(app.state, { name: m.name, equipment: m.equipment, movement: m.movement || null, source: "app" });
    if (!r.exercise) { m.error = r.error; app.ui.focusKey = "cxname"; return; }
    commitState(r.state);
    if (m.from) { pickExercise(r.exercise.id, { ...m.from, created: true }); return; }
    app.ui.modal = null;
    toast("Created " + r.exercise.name);
  },
  "drop-bad-go"(t) {
    app.ui.modal = null;
    if (!app.draft) return undefined;
    commitDraft(C.deleteSet(app.draft, id(t)));
    return finishGo();
  },
  "cancel-wk"() { app.ui.modal = { kind: "confirm", title: "Cancel workout?", body: "Sets logged in this workout will be discarded.", ok: "Cancel workout", act: "cancel-go", cancel: "Keep going", danger: true }; },
  "cancel-go"() { app.ui.modal = null; commitDraft(null); toast("Workout discarded"); },
  finish() {
    let left = 0;
    app.draft.exercises.forEach((e) => { if (!e.swappedTo) left += e.rows.filter((r) => isWork(r) && !r.done).length; });
    if (!app.draft.exercises.some((e) => e.rows.some((r) => r.done && isWork(r)))) { app.ui.modal = { kind: "confirm", title: "No sets done yet", body: "Tick at least one working set to save this workout, or cancel it from the ⋯ menu.", ok: "Keep going", act: "close-modal", cancel: "Close" }; return; }
    if (left) app.ui.modal = { kind: "confirm", title: left + " set" + (left > 1 ? "s" : "") + " not done", body: "Sets without a ✓ are left out of the workout.", ok: "Finish anyway", act: "finish-go", cancel: "Keep going" };
    else return finishGo();
  },
  "finish-go"() { return finishGo(); },
  "tpl-update"() {
    const f = app.ui.summary;
    const r = C.workoutToTemplate(app.state, f.draft, { now: now() });
    commitState(r.state);
    f.tplAnswer = f.tplName ? r.template.name + " updated." : "Saved as the template “" + r.template.name + "”.";
  },
  "tpl-keep"() { const f = app.ui.summary; f.tplAnswer = f.tplName ? f.tplName + " kept as it was." : "Not saved."; },
  "finish-done"() { app.ui.summary = null; app.ui.planTpl = null; app.ui.tab = "history"; app.ui.page = null; window.scrollTo(0, 0); toast("Saved to History"); },

  // history
  "hist-menu"(t) { app.ui.modal = { kind: "histmenu", id: id(t) }; },
  "hist-edit"(t) { const w = app.state.workouts.find((x) => x.id === id(t)); if (w) app.ui.modal = { kind: "edit", id: w.id, draft: editDraftOf(w) }; },
  "edit-save"() { saveEdit(); },
  "hist-delete"(t) { app.ui.modal = { kind: "confirm", title: "Delete workout?", body: "It will be removed from History and from each lift’s records.", ok: "Delete", act: "hist-delete-go", id: id(t), cancel: "Keep", danger: true }; },
  "hist-delete-go"(t) {
    app.ui.modal = null;
    const r = C.deleteWorkout(app.state, id(t));
    if (!r.undo) return;
    commitState(r.state);
    toast("Workout deleted", () => commitState(C.restoreWorkout(app.state, r.undo)));
  },
  "hist-more"() { app.ui.histLimit += 30; }
};
