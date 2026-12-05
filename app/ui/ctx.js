// The running app: persisted state, the open workout (draft), UI state, and the commit paths that save them.
// Views read `app`; actions change it only through commitState / commitDraft so every change is saved.

import * as C from "../lib/commands.js";
import * as store from "../lib/store.js";
import { emptyState } from "../lib/model.js";
import * as push from "../lib/push.js";

export const app = {
  state: null,
  draft: null,
  view: null, // cached C.viewDraft(app.draft)
  booted: false,
  ui: {
    tab: "coach", page: null, liftId: null, liftTab: "overview", liftDate: null,
    modal: null, toast: null, q: "", pickQ: "", tdraft: null, planTpl: null, summary: null,
    noteOpen: {}, swapOpen: {}, dlNo: {}, restOverAt: 0, histLimit: 30,
    updateReady: false, pushMsg: null, pushBusy: false, version: "strong-coach-v44", storageWarned: false
  }
};

const hooks = { render: () => {} };
export function setRender(fn) { hooks.render = fn; }
export function render() { hooks.render(); }

/** The derived display of the open workout (placeholders, goals); recomputed after every draft change. */
export function view() {
  if (!app.draft) return null;
  if (!app.view) app.view = C.viewDraft(app.draft);
  return app.view;
}

// ---------- toast ----------

let toastTimer = 0;
export function toast(text, undo) {
  app.ui.toast = { text, undo: typeof undo === "function" ? undo : null };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { app.ui.toast = null; render(); }, 4000);
}

// ---------- saving ----------

let stateChain = Promise.resolve();
let savedState = null;
/** The state, when its latest change has not finished saving yet (for the emergency save on leaving). */
export function unsavedState() { return app.state && app.state !== savedState ? app.state : null; }
/** The state as loaded at boot is already saved. */
export function markStateSaved(s) { savedState = s; }
let ownerReload = false;
/** This page lost the app to another tab (e.g. it was suspended): reload once, which waits for the app lock again. */
export function reloadForOwner() {
  if (ownerReload) return; // the refused page-exit saves of that reload must not start another one
  ownerReload = true;
  try { location.reload(); } catch { /* not a browser */ }
}
function warnStorage(result) {
  if (result && result.notOwner) { reloadForOwner(); return; }
  if (result && result.ok === false && !result.stale && !app.ui.storageWarned) {
    app.ui.storageWarned = true;
    toast("Not saved: " + (result.error || "storage failed"));
    render();
  }
}

/** Replace the persisted state and save it (saves run in order; the newest state is what lands). */
export function commitState(next) {
  if (!next || next === app.state) return stateChain;
  app.state = next;
  if (app.draft) app.view = null;
  const snapshot = app.state;
  // Resolves to the save result ({ok, ...}), so Finish can wait for history to be on disk (Astra final review).
  stateChain = stateChain.then(() => store.saveState(snapshot)).then((r) => { if (r && r.ok) { savedState = snapshot; announce("state"); } return r; },
    () => ({ ok: false, error: "storage failed" }))
    .then((r) => { warnStorage(r); return r; });
  return stateChain;
}

let draftTimer = 0;
let draftChain = Promise.resolve();
let savedDraft = null;
/** Has the open workout (or its removal) changed since its last successful save? */
export function draftPending() { return app.draft !== savedDraft; }
/** The draft as loaded at boot is already saved. */
export function markDraftSaved(d) { savedDraft = d; }
export function flushDraft() {
  clearTimeout(draftTimer);
  draftTimer = 0;
  const snapshot = app.draft;
  draftChain = draftChain.then(() => store.saveDraft(snapshot)).then((r) => { if (r && r.ok) { savedDraft = snapshot; announce("draft"); } return r; },
    () => ({ ok: false, error: "storage failed" }))
    .then((r) => { warnStorage(r); return r; });
  return draftChain;
}

// ---------- other tabs ----------
// Two open tabs share one stored workout. After each save a tab announces it; the others reload
// what was saved, so a stale tab never writes its older copy over a newer edit (Terra r1).

const TAB_ID = Math.random().toString(36).slice(2);
let channel = null;
try { channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("strong-coach-sync") : null; } catch { channel = null; }
// ---------- catalog epoch (Astra final check) ----------
// Replacing the data from a backup writes a new epoch to "sc:epoch" before anything else. A tab remembers the epoch
// of the state it holds; starting a workout from an older epoch is refused, and a workout started while a replace
// was being written is closed again, so no open workout can refer to lifts the restored catalog lacks.
let stateEpoch = store.getLocal("epoch") || "0";
export function adoptEpoch() { stateEpoch = store.getLocal("epoch") || "0"; }
export function epochCurrent() { return (store.getLocal("epoch") || "0") === stateEpoch; }
export function newEpoch() { const e = Date.now().toString(36) + Math.random().toString(36).slice(2, 8); store.setLocal("epoch", e); return e; }
/** Wait until the open workout's last save is on disk. */
export function draftSaved() { return draftChain.catch(() => undefined); }
/** Reload the stored state into this tab (after another tab replaced it). */
export async function reloadState() {
  await stateChain.catch(() => undefined);
  const r = await store.loadState();
  if (r.state) { app.state = r.state; savedState = r.state; app.view = null; }
  adoptEpoch();
}

/** After Clear this app's data: reset this tab to an empty app (also run in other tabs when one clears). */
export function resetToEmpty() {
  clearTimeout(draftTimer); draftTimer = 0;
  app.state = emptyState(); savedState = app.state; app.draft = null; savedDraft = null; app.view = null;
  Object.assign(app.ui, { tab: "coach", page: null, modal: null, summary: null, tdraft: null, planTpl: null, q: "", pickQ: "", noteOpen: {}, swapOpen: {}, dlNo: {}, restOverAt: 0, histLimit: 30, pushMsg: null, liftFromWorkout: false });
  adoptEpoch();
}
/** Tell other open tabs the data was cleared, so none of them saves its old copy back (Terra r15). */
export function announceCleared() { announce("cleared"); }
function announce(what) { try { channel?.postMessage({ what, from: TAB_ID }); } catch { /* channel closed */ } }
if (channel) {
  channel.onmessage = async (e) => {
    const msg = e.data || {};
    if (msg.from === TAB_ID || !app.booted) return; // a tab waiting for the app lock reads everything when it boots
    if (msg.what === "draft") {
      clearTimeout(draftTimer); draftTimer = 0; // our pending copy is older than the one just saved
      await draftChain.catch(() => undefined);
      while (app.ui.finishing) await new Promise((resolve) => setTimeout(resolve, 100));
      const r = await store.loadDraft();
      // A workout already in history is finished: a late copy of it from another tab is not reopened.
      const done = r.draft && app.state.workouts.some((w) => w.id === r.draft.id);
      app.draft = done ? null : r.draft || null; savedDraft = app.draft;
      if (done) flushDraft();
      app.view = null;
      postDraftState(); // the worker's report for this window must follow the synced workout (Astra re-review)
    } else if (msg.what === "cleared") {
      // Saves queued before the clear are refused by the store (new generation), so draining them writes nothing.
      await Promise.all([stateChain, draftChain]).catch(() => undefined);
      store.adoptGeneration();
      resetToEmpty();
      toast("This app’s data was cleared in another tab");
    } else if (msg.what === "state") {
      await stateChain.catch(() => undefined);
      const r = await store.loadState();
      if (r.state) { app.state = r.state; savedState = r.state; app.view = null; }
      adoptEpoch();
    }
    render();
  };
}
/** Wait for every queued save (before clearing the app's data). */
export function settle() { return Promise.all([stateChain, draftChain]).catch(() => undefined); }
/** Forget a pending debounced draft save (after the app's data was cleared). */
export function dropPendingDraft() { clearTimeout(draftTimer); draftTimer = 0; }
function scheduleDraftSave() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(flushDraft, 250);
}

/** Replace the open workout. Opening or closing one saves at once and tells the service worker. */
export function commitDraft(next) {
  if (next === app.draft) return;
  // While Finish is saving the workout into history it is frozen: an edit then would not be in what was saved
  // (Astra final check). The field shows the saved value again on the next render.
  if (app.ui.finishing) { toast("Saving the workout…"); return; }
  const prev = app.draft;
  app.draft = next || null;
  app.view = null;
  if (!prev !== !next) { flushDraft(); postDraftState(); app.ui.restOverAt = 0; }
  else scheduleDraftSave();
  syncRestPush(prev, app.draft);
}

// ---------- lock-screen rest alerts ----------

// A push request that failed is said once per workout (and once per kind), never silently (Terra r2).
const PUSH_COPY = {
  rest: "Lock-screen alert not set: ",
  cancel: "A skipped rest's lock-screen alert may still arrive: ",
  reminder: "Workout reminder not set: "
};
const pushWarned = {};
export function warnPush(result, kind) {
  if (!result || result.ok || result.reason === "off" || result.reason === "none") return;
  // Rest alerts and cancels warn once per workout; a reminder is set once per Finish, so it always warns.
  const scope = (app.draft && app.draft.id) || "idle";
  if (kind !== "reminder") { if (pushWarned[kind] === scope) return; pushWarned[kind] = scope; }
  const why = result.reason === "offline" ? "no connection." : result.status === 401 || result.status === 410 ? "this phone's registration expired. Turn rest alerts off and on in Settings." : result.status ? "the server returned an error (" + result.status + ")." : "the server didn't respond.";
  toast(PUSH_COPY[kind] + why + (kind === "rest" ? " The timer still runs here." : ""));
  render();
}

function syncRestPush(prev, next) {
  const before = prev && prev.rest, after = next && next.rest;
  if (!app.state || !app.state.settings.restAlerts) return;
  if (after && (!before || before.endsAt !== after.endsAt || before.rowId !== after.rowId)) {
    if (after.endsAt <= Date.now()) return;
    const ex = next.exercises.find((e) => e.rows.some((r) => r.id === after.rowId));
    push.primeRestCard().catch(() => undefined);
    push.scheduleRest({ workoutId: next.id, exerciseId: ex ? ex.exerciseId : "", setId: after.rowId, exerciseName: ex ? ex.name : "", endsAt: after.endsAt }).then((r) => warnPush(r, "rest"), () => undefined);
  } else if (!after && before) {
    push.clearRestCard().catch(() => undefined);
    push.cancelRest("cleared").then((r) => warnPush(r, "cancel"), () => undefined);
  }
}

// ---------- service worker ----------

export async function postDraftState() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration("/app/");
    // running: false while this window only shows "open in another tab" (the worker routes pushes to a running one).
    const message = { type: "SC_DRAFT_STATE", open: !!app.draft, running: !!app.booted };
    [reg?.active, reg?.waiting, reg?.installing].forEach((w) => { try { w?.postMessage(message); } catch { /* worker gone */ } });
  } catch { /* no service worker */ }
}
