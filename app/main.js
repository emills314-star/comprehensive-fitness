// Strong Coach: boot, persistence, the render loop and event delegation (prototype render / tick / events).
// Views are HTML strings; clicks are delegated by data-act, typing by data-key. Nothing here holds synthetic data.

import * as C from "./lib/commands.js";
import { emptyState, isWorkingType } from "./lib/model.js";
import * as push from "./lib/push.js";
import * as store from "./lib/store.js";
import { A } from "./ui/actions.js";
import { adoptEpoch, app, commitDraft, draftPending, reloadForOwner, flushDraft, markDraftSaved, markStateSaved, postDraftState, setRender, toast, unsavedState, view } from "./ui/ctx.js";
import { exercisesView, liftView } from "./ui/exercises.js";
import { finishHTML } from "./ui/finish.js";
import { fw, mmss } from "./ui/format.js";
import { historyView } from "./ui/history.js";
import { homeView } from "./ui/home.js";
import { ic } from "./ui/icons.js";
import { modalHTML, toastHTML } from "./ui/modals.js";
import { settingsView } from "./ui/settings.js";
import { startView, teditHTML } from "./ui/start.js";
import { checkHTML, coachHTML, exById, miniHTML, nextUp, ringOff, sheetHTML } from "./ui/workout.js";

const root = document.getElementById("app");
const sel = (v) => (window.CSS && CSS.escape ? CSS.escape(v) : String(v).replace(/["\\]/g, "\\$&"));

// ---------- theme ----------

function applyTheme(t) {
  if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
  else document.documentElement.removeAttribute("data-theme");
}

// ---------- render ----------

function mainHTML() {
  const { ui } = app;
  if (ui.page === "settings") return settingsView();
  if (ui.page === "lift") return liftView();
  if (ui.tab === "history") return historyView();
  if (ui.tab === "start") return startView(app);
  if (ui.tab === "exercises") return exercisesView();
  return homeView(app);
}

function tabbar() {
  const tb = (id, label, icon) => {
    const cur = app.ui.tab === id && !app.ui.page;
    return '<button class="tab" data-act="tab" data-id="' + id + '"' + (cur ? ' aria-current="page"' : "") + ">" + (id === "start" ? '<span class="plus">' + ic("plus") + "</span>" : ic(icon)) + "<span>" + label + "</span></button>";
  };
  return '<nav class="tabbar" aria-label="Main">' + tb("coach", "Coach", "coach") + tb("history", "History", "history") + tb("start", "Start", "plus") + tb("exercises", "Exercises", "dumbbell") + "</nav>";
}

let renders = 0;
let opener = null; // selector of the control that opened the current sheet (focus returns there on close)
let modalWasOpen = false;

function render() {
  if (!app.booted) return;
  renders++;
  applyTheme(app.state.settings.theme);
  const ae = document.activeElement;
  const key = ae && ae.dataset ? ae.dataset.key : null;
  let range = null;
  try { if (key) range = [ae.selectionStart, ae.selectionEnd]; } catch { /* not a text input */ }
  // The focused field keeps exactly what is being typed across a re-render (e.g. "12." while a toast shows).
  const typed = key && typeof ae.value === "string" ? ae.value : null;
  const keep = (q) => { const n = root.querySelector(q); return n ? n.scrollTop : 0; };
  const sTop = keep(".sheet-body"), mTop = keep(".modal-body"), fTop = keep(".full-body");
  const abt = !key && ae && ae !== document.body && ae.dataset && ae.dataset.act ? '[data-act="' + sel(ae.dataset.act) + '"]' + (ae.dataset.id !== undefined ? '[data-id="' + sel(ae.dataset.id) + '"]' : "") : null;
  const hs = {};
  root.querySelectorAll("[data-hs]").forEach((e) => { hs[e.dataset.hs] = e.scrollLeft; });
  const now = Date.now();
  root.innerHTML = mainHTML() + tabbar() + miniHTML(now) + sheetHTML(now) + finishHTML() + teditHTML(app) + modalHTML() + toastHTML();
  root.querySelectorAll("[data-hs]").forEach((e) => {
    if (hs[e.dataset.hs] !== undefined) { e.scrollLeft = hs[e.dataset.hs]; return; }
    const on = e.querySelector('[aria-pressed="true"]');
    if (on) e.scrollLeft = Math.max(0, on.offsetLeft - (e.clientWidth - on.offsetWidth) / 2);
  });
  const put = (q, v) => { const n = root.querySelector(q); if (n) n.scrollTop = v; };
  put(".sheet-body", sTop); put(".modal-body", mTop); put(".full-body", fTop);
  document.body.classList.toggle("lock", !!((app.draft && !app.draft.minimized) || app.ui.modal || app.ui.summary || app.ui.tdraft));

  const modalOpen = !!app.ui.modal;
  if (app.ui.focusKey) {
    const el = root.querySelector('[data-key="' + sel(app.ui.focusKey) + '"]');
    app.ui.focusKey = null;
    if (el) { el.focus({ preventScroll: false }); try { el.select(); } catch { /* not selectable */ } }
  } else if (!app.ui.focusSel && key && root.querySelector('[data-key="' + sel(key) + '"]')) {
    const el = root.querySelector('[data-key="' + sel(key) + '"]');
    if (typed !== null && el.value !== typed) el.value = typed;
    el.focus({ preventScroll: true }); try { if (range) el.setSelectionRange(range[0], range[1]); } catch { /* not a text input */ }
  } else if (app.ui.focusSel) {
    // An Escape path names where focus goes next (Terra r4): the picker's Create exercise, the workout bar.
    let b = null; try { b = root.querySelector(app.ui.focusSel); } catch { /* bad selector */ }
    if (b) b.focus({ preventScroll: true });
  } else if (modalWasOpen && !modalOpen && opener) {
    // A closed sheet returns focus to what opened it, even when a field inside it had focus (Terra r2).
    let b = null; try { b = root.querySelector(opener); } catch { /* bad selector */ }
    if (b) b.focus({ preventScroll: true });
  } else if (abt) {
    let b = null; try { b = root.querySelector(abt); } catch { /* bad selector */ }
    if (b) b.focus({ preventScroll: true });
  }
  app.ui.focusSel = null;
  if (!modalOpen) opener = null;
  modalWasOpen = modalOpen;
  // A sheet that just opened takes focus, so Tab starts inside it.
  const dlg = root.querySelector('.modal[role="dialog"]') || root.querySelector('.full[role="dialog"]') || root.querySelector('.finish[role="dialog"]')
    || root.querySelector('.sheet[role="dialog"]'); // the open workout takes focus too (Terra r6)
  if (dlg && !dlg.contains(document.activeElement)) {
    // The workout sheet focuses its minimise button, never a field (that would open the phone keyboard).
    const first = dlg.matches(".sheet") ? dlg.querySelector('button[data-act="minimise"]') : dlg.querySelector('[data-act="close-modal"].icon-btn') || dlg.querySelector("input, textarea, button:not([disabled])");
    if (first) first.focus({ preventScroll: true });
  }
  if (app.ui.scrollTo) {
    const target = app.ui.scrollTo;
    app.ui.scrollTo = null;
    if (target === "editor-end") { const b = root.querySelector(".full-body"); if (b) b.scrollTop = b.scrollHeight; }
    else { const n = root.querySelector(target); if (n) n.scrollIntoView({ block: "start" }); }
  }
  tick();
}
setRender(render);

/** Update one exercise's coach lines and placeholders without rebuilding its inputs (keeps focus and keyboard). */
function patchExercise(exId) {
  const d = app.draft;
  const ex = d && exById(d, exId);
  if (!ex) return;
  const v = view(), vx = v && v.exercises[d.exercises.indexOf(ex)];
  const c = root.querySelector('[data-coach="' + sel(ex.id) + '"]');
  if (c) c.innerHTML = coachHTML(ex, vx);
  ex.rows.forEach((r, i) => {
    const vr = vx && vx.rows[i], t = r.done ? null : vr && vr.placeholder, base = r.prev || r.issued;
    const mv = !!(!r.done && vr && vr.moved && t && base);
    const l = root.querySelector('[data-key="' + sel(r.id + ":load") + '"]'), p = root.querySelector('[data-key="' + sel(r.id + ":reps") + '"]');
    if (l) { l.placeholder = t && t.load !== null && t.load !== undefined ? fw(t.load) : ""; l.classList.toggle("moved", mv && t.load !== base.load); }
    if (p) { p.placeholder = t && t.reps !== null && t.reps !== undefined ? String(t.reps) : ""; p.classList.toggle("moved", mv && t.reps !== base.reps); }
    const row = root.querySelector('[data-row="' + sel(r.id) + '"] .row');
    if (row) row.classList.toggle("done", !!r.done);
  });
  const nt = root.querySelector('[data-notice="' + sel(ex.id) + '"]');
  if (nt) nt.innerHTML = checkHTML(ex, vx);
}

// ---------- timers ----------

// Rest-end chime in the foreground. iOS only lets audio play from a context that a tap unlocked,
// so the context is created and resumed on the first touch; until then the chime is silent.
let audio = null;
function unlockAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audio) audio = new Ctx();
    if (audio.state === "suspended") audio.resume().catch(() => undefined);
  } catch { audio = null; }
}
document.addEventListener("pointerdown", unlockAudio, { passive: true });
// Over music or an audiobook in headphones: for the chime only, the page asks for a "transient" audio session
// (Safari's Audio Session API), which briefly lowers the other audio instead of mixing quietly under it, then
// goes back to "auto" so the idle page never holds the session. ASSUMPTION, NEEDS REVIEW on iPhone: where the
// API is missing the chime mixes in as before; silent mode still mutes it.
let duckTimer = 0;
function duckOthers() {
  try {
    const session = navigator.audioSession;
    if (!session || !("type" in session)) return;
    session.type = "transient";
    clearTimeout(duckTimer);
    duckTimer = setTimeout(() => { try { session.type = "auto"; } catch { /* leave it */ } }, 1500);
  } catch { /* no audio session API */ }
}
function chime() {
  try {
    if (!audio || audio.state !== "running") return;
    duckOthers();
    const t = audio.currentTime;
    [0, 0.22, 0.44].forEach((offset, i) => {
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.type = "sine";
      osc.frequency.value = i === 1 ? 1320 : 880;
      gain.gain.setValueAtTime(0.0001, t + offset);
      gain.gain.exponentialRampToValueAtTime(0.4, t + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.2);
      osc.connect(gain).connect(audio.destination);
      osc.start(t + offset);
      osc.stop(t + offset + 0.22);
    });
  } catch { /* audio unavailable */ }
}

function tick() {
  const d = app.draft;
  if (!d || !app.booted) return;
  const now = Date.now();
  const el = mmss(now - Date.parse(d.startedAt));
  root.querySelectorAll("[data-elapsed]").forEach((n) => { n.textContent = el; });
  if (!d.rest) return;
  const left = d.rest.endsAt - now, total = Math.max(1000, d.rest.endsAt - d.rest.startedAt);
  if (left <= 0 && !app.ui.restOverAt) {
    app.ui.restOverAt = now;
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch { /* no vibration */ }
    if (document.visibilityState === "visible") chime();
    if (document.visibilityState === "visible") push.cancelRest("ended").catch(() => undefined);
    render();
    return;
  }
  if (app.ui.restOverAt && now - app.ui.restOverAt > 5000) {
    app.ui.restOverAt = 0;
    commitDraft(C.clearRest(d));
    render();
    return;
  }
  root.querySelectorAll("[data-rest-time]").forEach((n) => { n.textContent = left > 0 ? mmss(left) : "Go"; });
  root.querySelectorAll("[data-rest-bar]").forEach((n) => { n.style.width = Math.max(0, Math.min(100, (left / total) * 100)) + "%"; });
  root.querySelectorAll("[data-rest-ring]").forEach((n) => { n.setAttribute("stroke-dashoffset", left > 0 ? ringOff(left, total) : 0); });
}
setInterval(tick, 500);

// ---------- events ----------

let suppressClick = 0;
let actDown = 0;

function selectorOf(t) {
  return '[data-act="' + sel(t.dataset.act) + '"]' + (t.dataset.id !== undefined ? '[data-id="' + sel(t.dataset.id) + '"]' : "");
}

async function run(name, t, e) {
  const fn = A[name];
  if (!fn) return;
  if (!app.ui.modal) opener = selectorOf(t);
  const hadModal = app.ui.modal;
  let result;
  try { result = fn(t, e); } catch (error) { toast("Something went wrong: " + String(error && error.message || error)); }
  // When the sheet opened, by the event clock (not Date, which a test clock can freeze).
  // A sheet that opened, or replaced another (menu → picker, menu → confirm), starts the double-tap window (Terra r11).
  if (app.ui.modal && app.ui.modal !== hadModal && (!hadModal || app.ui.modal.kind !== hadModal.kind) && e && e.timeStamp) { app.ui.modalAt = e.timeStamp; app.ui.modalXY = [e.clientX || 0, e.clientY || 0]; }
  render();
  if (result && typeof result.then === "function") {
    try { await result; } catch (error) { toast("Something went wrong: " + String(error && error.message || error)); }
    render();
  }
}

// Escape closes the top sheet; Tab and Shift+Tab stay inside an open sheet, the template editor or the Finish screen.
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && app.ui.modal) {
    e.preventDefault();
    // Create exercise opened from the picker goes back to the picker, not past it (Terra r3).
    const m = app.ui.modal;
    app.ui.modal = m.kind === "createEx" && m.from ? m.from : null;
    if (app.ui.modal) app.ui.focusSel = '[data-act="create-ex"]';
    render();
    return;
  }
  // Escape on the open workout minimises it (it keeps running in the bar); nothing is discarded.
  // The template editor ignores Escape so unsaved edits are never lost to a stray key.
  if (e.key === "Escape" && app.draft && !app.draft.minimized && !app.ui.summary && !app.ui.tdraft) {
    e.preventDefault();
    app.ui.focusSel = '.mini[data-act="expand"]';
    run("minimise", root.querySelector('[data-act="minimise"]') || document.body, e);
    return;
  }
  if (e.key !== "Tab") return;
  const dlg = root.querySelector('.modal[role="dialog"]') || root.querySelector('.full[role="dialog"]') || root.querySelector('.finish[role="dialog"]') || root.querySelector('.sheet[role="dialog"]');
  if (!dlg) return;
  const f = [...dlg.querySelectorAll("button:not([disabled]), input:not([disabled]), textarea, [tabindex]:not([tabindex='-1'])")].filter((el) => el.offsetParent !== null || getComputedStyle(el).position === "fixed");
  if (!f.length) return;
  const i = f.indexOf(document.activeElement);
  if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
  else if (!e.shiftKey && (i === -1 || i === f.length - 1)) { e.preventDefault(); f[0].focus(); }
});

root.addEventListener("click", (e) => {
  actDown = 0;
  if (Date.now() < suppressClick) { e.preventDefault(); return; }
  const t = e.target.closest("[data-act]");
  if (!t || !root.contains(t) || t.disabled) return;
  // The second tap of a double tap must not act inside the sheet the first tap just opened: it would close it,
  // or pick whatever lies under the finger (Terra r9/r10). Only a tap at the same spot is held back. Keyboard clicks (detail 0) are never held back.
  if (app.ui.modal && app.ui.modalAt && e.detail !== 0 && e.timeStamp - app.ui.modalAt < 400 && app.ui.modalXY && Math.hypot(e.clientX - app.ui.modalXY[0], e.clientY - app.ui.modalXY[1]) < 30 && t.closest('[role="dialog"]:not(.sheet), .scrim')) {
    e.preventDefault();
    // The held-back tap may have taken focus out of the sheet on its way down; put it back (Terra r11).
    const dlg = root.querySelector('.modal[role="dialog"]');
    if (dlg && !dlg.contains(document.activeElement)) { const first = dlg.querySelector('[data-act="close-modal"].icon-btn') || dlg.querySelector("button:not([disabled]), input, textarea"); if (first) first.focus({ preventScroll: true }); }
    return;
  }
  run(t.dataset.act, t, e);
});

// Typed values that the model cannot hold as typed (Terra r2/r3):
// - reps with a decimal ("12.5"): the field keeps showing what was typed while the model stores the
//   whole part (12), so later digits after the point never merge into it ("125"); blur shows 12.
// - RPE above 10: refused with a message; the previous value stays.
// Returns the value to store, or null when the keystroke is refused.
function typedValue(el, field, v, previous) {
  if (field === "reps" && /^[0-9]*[.,][0-9]*$/.test(v.trim())) {
    if (!app.ui.repsHinted) { app.ui.repsHinted = true; toast("Reps are whole numbers"); render(); }
    return C.sanitize("reps", v.replace(",", "."));
  }
  if (field === "rpe" && Number(v.replace(",", ".")) > 10) {
    el.value = previous;
    toast("RPE goes up to 10");
    render();
    return null;
  }
  const clean = C.sanitize(field, v);
  if (clean !== v) el.value = clean;
  return clean;
}

root.addEventListener("input", (e) => {
  const el = e.target, k = el.dataset && el.dataset.key;
  if (!k || !app.booted) return;
  const v = el.value, ui = app.ui;
  if (k === "libq") { ui.q = v; render(); return; }
  if (k === "pickq") { ui.pickQ = v; render(); return; }
  if (k === "cxname") { if (ui.modal) { ui.modal.name = v; ui.modal.error = null; } return; }
  if (k === "tname") { if (ui.tdraft) ui.tdraft.name = v; return; }
  if (k.startsWith("te:")) {
    const [, i, f] = k.split(":"), x = ui.tdraft && ui.tdraft.exercises[Number(i)];
    if (!x) return;
    if (f === "tag") x.tag = v.trim();
    else if (f === "step") x.stepIn = v.trim();
    else x[f === "lo" ? "lo" : "hi"] = v.trim();
    return;
  }
  if (k.startsWith("edit:")) {
    const [, ei, si, f] = k.split(":"), m = ui.modal;
    if (!m || m.kind !== "edit") return;
    const set = m.draft.exercises[Number(ei)].sets[Number(si)];
    const clean = typedValue(el, f, v, set[f]);
    if (clean !== null) set[f] = clean;
    return;
  }
  if (k.startsWith("note:")) { if (app.draft) commitDraft(C.setNote(app.draft, k.slice(5), v)); return; }
  const [rowId, field] = k.split(":");
  if (!app.draft || !["load", "reps", "rpe"].includes(field)) return;
  const row = app.draft.exercises.flatMap((x) => x.rows).find((r) => r.id === rowId);
  const negative = /^\s*-/.test(v);
  const clean = typedValue(el, field, v, row ? row[field] : "");
  if (clean === null) return;
  if (negative) { toast("Values can’t be negative"); commitDraft(C.patchSet(app.draft, rowId, field, clean)); render(); return; }
  commitDraft(C.patchSet(app.draft, rowId, field, clean));
});

root.addEventListener("change", (e) => {
  const k = e.target.dataset && e.target.dataset.key;
  // History edit fields are not re-rendered on blur: show the stored value (e.g. "12.5" -> "12").
  if (k && k.startsWith("edit:") && app.ui.modal && app.ui.modal.kind === "edit") {
    const [, ei, si, f] = k.split(":");
    const set = app.ui.modal.draft.exercises[Number(ei)].sets[Number(si)];
    if (set && e.target.value !== set[f]) e.target.value = set[f];
  }
  if (!k || !app.draft || k.indexOf(":") < 0 || /^(edit|note|te):/.test(k)) return;
  const [rowId, field] = k.split(":");
  const ex = app.draft.exercises.find((x) => x.rows.some((r) => r.id === rowId));
  if (!ex) return;
  // Leaving a field shows what was stored ("12.5" typed into reps -> "12").
  const stored = ex.rows.find((r) => r.id === rowId);
  if (stored && field in stored && e.target.value !== String(stored[field] ?? "")) e.target.value = String(stored[field] ?? "");
  // A blur caused by pressing a button (e.g. ✓ right after typing) must not shift the layout under the finger.
  if (Date.now() - actDown < 400) { const seen = renders, id = ex.id; setTimeout(() => { if (renders === seen) patchExercise(id); }, 450); return; }
  patchExercise(ex.id);
});

root.addEventListener("pointerdown", (e) => { if (e.target.closest && e.target.closest("[data-act]")) actDown = Date.now(); }, true);

// Swipe left on a set row to delete it.
let swipe = null;
root.addEventListener("pointerdown", (e) => {
  const rw = e.target.closest && e.target.closest(".rw");
  if (!rw || e.button > 0) return;
  swipe = { rw, row: rw.querySelector(".row"), x: e.clientX, y: e.clientY, dx: 0, active: false, id: e.pointerId };
});
root.addEventListener("pointermove", (e) => {
  if (!swipe || e.pointerId !== swipe.id) return;
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
  if (!swipe.active) {
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5 && dx < 0) { swipe.active = true; swipe.row.classList.add("dragging"); swipe.rw.classList.add("swiping"); }
    else if (Math.abs(dy) > 12) { swipe = null; return; } else return;
  }
  swipe.dx = Math.min(0, dx);
  swipe.row.style.transform = "translateX(" + swipe.dx + "px)";
});
function endSwipe() {
  if (!swipe) return;
  const s = swipe;
  swipe = null;
  if (!s.active) return;
  suppressClick = Date.now() + 350;
  s.row.classList.remove("dragging");
  if (s.dx < -150) { run("delrow", { dataset: { act: "delrow", id: s.rw.dataset.row } }); }
  else if (s.dx < -50) s.row.style.transform = "translateX(-96px)";
  else { s.row.style.transform = ""; s.rw.classList.remove("swiping"); }
}
root.addEventListener("pointerup", endSwipe);
root.addEventListener("pointercancel", endSwipe);

// Drag to reorder in the reorder sheet. Rows move under the finger; the others slide out of the way.
let drag = null;
root.addEventListener("pointerdown", (e) => {
  const h = e.target.closest && e.target.closest("[data-drag]");
  if (!h || e.button > 0) return;
  e.preventDefault();
  const li = h.closest(".ro"), list = li.parentNode, items = [...list.children];
  drag = { li, list, items, from: items.indexOf(li), to: items.indexOf(li), y: e.clientY, id: e.pointerId, rects: items.map((x) => { const r = x.getBoundingClientRect(); return { top: r.top, h: r.height }; }), gap: 8 };
  li.classList.add("lifted"); list.classList.add("dragging");
  try { h.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
  try { if (navigator.vibrate) navigator.vibrate(10); } catch { /* no vibration */ }
});
root.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  e.preventDefault();
  const dy = e.clientY - drag.y, R = drag.rects, me = R[drag.from], mid = me.top + dy + me.h / 2;
  let to = 0;
  drag.items.forEach((x, k) => { if (k !== drag.from && R[k].top + R[k].h / 2 < mid) to++; });
  drag.to = to;
  drag.li.style.transform = "translateY(" + dy + "px)";
  const shift = me.h + drag.gap;
  drag.items.forEach((x, k) => {
    if (k === drag.from) return;
    const off = drag.from < to && k > drag.from && k <= to ? -shift : drag.from > to && k >= to && k < drag.from ? shift : 0;
    x.style.transform = off ? "translateY(" + off + "px)" : "";
  });
}, { passive: false });
function endDrag() {
  if (!drag) return;
  const d = drag;
  drag = null;
  suppressClick = Date.now() + 300;
  d.list.classList.remove("dragging");
  d.items.forEach((x) => { x.style.transform = ""; x.classList.remove("lifted"); });
  const m = app.ui.modal;
  if (d.to !== d.from && m && m.kind === "reorder") { m.pick = d.from; run("ro-pick", { dataset: { act: "ro-pick", id: String(d.to) } }); return; }
  render();
}
root.addEventListener("pointerup", endDrag);
root.addEventListener("pointercancel", endDrag);

// Save the open workout before the page can be frozen or closed.
// Leaving the page: write the workout to localStorage synchronously (an IndexedDB write may not
// finish before the page is gone), then queue the normal save (Terra r2: immediate reload).
function saveOnLeave() {
  if (!store.isWriter()) return; // another tab owns the app: this page writes nothing
  // A state change whose IndexedDB write is still in flight gets a synchronous copy too (Terra r10).
  const pending = unsavedState();
  if (pending) store.saveStateNow(pending);
  // A workout just finished or discarded whose removal has not reached IndexedDB yet: a stamped removal copy keeps
  // the older stored draft from coming back (Astra final review).
  if (!app.draft) { if (draftPending()) store.saveDraftNow(null); return; }
  store.saveDraftNow(app.draft); flushDraft();
}
// The lock-screen rest card (push.showRestCard): shown when the page hides during a rest, closed when it
// is back. The page cannot update it while hidden, so it gives the end time, not a countdown.
function showRestCardOnHide() {
  const d = app.draft;
  if (!d || !d.rest || !(d.rest.endsAt > Date.now()) || !app.state || !app.state.settings.restAlerts) return;
  let next = null, progress = null;
  try {
    next = nextUp(d);
    const work = d.exercises.filter((e) => !e.swappedTo).flatMap((e) => e.rows.filter((r) => isWorkingType(r.type)));
    progress = { done: work.filter((r) => r.done).length, total: work.length };
  } catch { /* the card still gives the end time */ }
  push.showRestCard({ workoutId: d.id, endsAt: d.rest.endsAt, next, progress }).catch(() => undefined);
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") { saveOnLeave(); showRestCardOnHide(); }
  else { push.clearRestCard().catch(() => undefined); render(); }
});
window.addEventListener("pagehide", saveOnLeave);
window.addEventListener("beforeunload", saveOnLeave);

// ---------- service worker ----------

async function registerWorker() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  sw.addEventListener("message", (ev) => {
    const msg = ev.data || {};
    if (msg.type === "SC_VERSION" && typeof msg.cacheName === "string") { app.ui.version = msg.cacheName; render(); }
    else if (msg.type === "SC_UPDATE" && msg.status === "deferred") { toast("The update installs after this workout"); render(); }
    else if (msg.type === "SC_NOTIFICATION_CLICK" && app.draft) { commitDraft(C.setMinimized(app.draft, false)); render(); }
  });
  try {
    const reg = await sw.register("/app/sw.js", { scope: "/app/" });
    const mark = () => { if (reg.waiting && sw.controller) { app.ui.updateReady = true; render(); } };
    mark();
    reg.addEventListener("updatefound", () => {
      const w = reg.installing;
      if (w) w.addEventListener("statechange", () => { if (w.state === "installed") mark(); });
    });
    postDraftState();
    (reg.active || reg.waiting || reg.installing)?.postMessage({ type: "SC_GET_VERSION" });
  } catch { /* the app works without a service worker */ }
}

// ---------- boot ----------

function normalize(s) {
  const base = emptyState();
  if (!s || typeof s !== "object") return base;
  const settings = { ...base.settings, ...(s.settings || {}) };
  settings.plates = { lb: { ...base.settings.plates.lb, ...((s.settings || {}).plates || {}).lb }, kg: { ...base.settings.plates.kg, ...((s.settings || {}).plates || {}).kg } };
  return { ...base, ...s, settings, coach: { ...base.coach, ...(s.coach || {}) }, exercises: s.exercises || [], templates: s.templates || [], workouts: s.workouts || [], rests: s.rests || {} };
}

async function boot() {
  let state = null, draft = null, error = null;
  try { const r = await store.loadState(); state = r.state; error = r.error; } catch (err) { error = String(err && err.message || err); }
  try { const r = await store.loadDraft(); draft = r.draft; } catch { /* no draft */ }
  app.state = normalize(state); markStateSaved(app.state);
  // A draft whose workout is already in history was finished, but the page closed before the draft was removed:
  // drop it instead of offering the same workout again (Astra final review).
  if (draft && app.state.workouts.some((w) => w.id === draft.id)) { draft = null; store.saveDraft(null).catch(() => undefined); }
  if (draft && typeof draft === "object" && Array.isArray(draft.exercises) && draft.startedAt) {
    // A rest that ended while the app was closed is cleared; one still running continues.
    if (draft.rest && !(draft.rest.endsAt > Date.now() - 5000)) { draft = { ...draft, rest: null }; push.cancelRest("expired").catch(() => undefined); }
    app.draft = draft;
  }
  markDraftSaved(app.draft);
  app.booted = true;
  if (error && !state) toast("Storage problem: " + error);
  render();
  postDraftState();
  store.requestPersistence().catch(() => undefined);
  push.retryPendingRevoke().catch(() => undefined);
  window.addEventListener("online", () => { push.retryPendingRevoke().catch(() => undefined); });
  registerWorker();
  if (/(^|[?&])test=1(&|$)/.test(location.search.slice(1))) {
    window.__SC_TEST__ = Object.freeze({
      get state() { return app.state; },
      get draft() { return app.draft; },
      /** Move the running rest (and workout clock) back by `sec` seconds. */
      restAgo(sec) { if (app.draft && app.draft.rest) { const ms = sec * 1000; commitDraft({ ...app.draft, rest: { ...app.draft.rest, startedAt: app.draft.rest.startedAt - ms, endsAt: app.draft.rest.endsAt - ms } }); render(); } },
      flush() { return flushDraft(); },
      render
    });
  }
}

// ---------- one running copy (Astra confirmation of v39) ----------
// Only one tab or window runs the app at a time, through an exclusive Web Lock held for the page's life. Another tab
// shows a notice and boots, reading what was saved, only when the first one closes. Two copies saving at once caused
// every remaining two-tab race the reviews found (Finish, Clear, backup vs workout start); the installed iPhone app is
// a single instance anyway. A browser without Web Locks (none that can install this app) boots as before.
const APP_LOCK = "strong-coach-app";
function waitingScreen() {
  root.innerHTML = '<main class="page"><div class="empty card" style="margin:32px 16px;padding:24px;display:grid;gap:8px;text-align:center"><b>Strong Coach is open in another tab</b><span>Use it there. When that tab closes, this one opens it here.</span></div></main>';
}
// A new or restarted worker asks every window before updating; a waiting window answers too (no workout, not running).
navigator.serviceWorker?.addEventListener("message", (ev) => { if ((ev.data || {}).type === "SC_DRAFT_QUERY") postDraftState(); });
// An accepted update reloads every window onto the new release, a waiting one included: it is installed here, before
// the wait for the app lock, so a window that waits never boots the previous release's code (Astra confirmation of v41).
{
  // The first worker taking control of a page opened on first install changes nothing it runs; every later change is a
  // new release (Astra confirmation of v42: a first-install page ignored all later updates).
  let controlled = !!navigator.serviceWorker?.controller;
  let reloading = false;
  navigator.serviceWorker?.addEventListener("controllerchange", () => {
    if (!controlled) { controlled = true; return; }
    if (reloading) return;
    reloading = true;
    (app.booted ? flushDraft() : Promise.resolve()).finally(() => location.reload());
  });
}
const PAGE_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
// Taking the lock: this page becomes the writer and starts from the current clear generation and catalog epoch, which
// may have changed while it waited (Astra confirmation: a tab that waited through Clear could not save).
function own() { store.claimWriter(PAGE_ID); store.adoptGeneration(); adoptEpoch(); }
// Back from suspension or the back/forward cache: the browser may have handed the lock to another tab meanwhile.
function reassert() {
  const locks = globalThis.navigator && navigator.locks;
  if (!app.booted || !locks || typeof locks.request !== "function") return;
  if (!store.isWriter()) { reloadForOwner(); return; } // another tab owns the app now: wait for it
  // Nobody else claimed it: take the lock again if it is free (if this page still holds it, the request is a no-op).
  locks.request(APP_LOCK, { ifAvailable: true }, (lock) => (lock ? new Promise(() => {}) : undefined)).catch(() => undefined);
}
window.addEventListener("pageshow", (e) => { if (e.persisted) reassert(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reassert(); });
function start() {
  const locks = globalThis.navigator && navigator.locks;
  if (!locks || typeof locks.request !== "function") { boot(); return; }
  const hold = () => new Promise(() => { own(); boot(); }); // never resolves: the lock lasts as long as this page
  locks.request(APP_LOCK, { ifAvailable: true }, (lock) => {
    if (lock) return hold();
    waitingScreen();
    locks.request(APP_LOCK, hold).catch(() => undefined);
    return undefined;
  }).catch(() => { if (!app.booted) boot(); });
}
start();
