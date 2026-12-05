// Strong CSV import (pick file, ask the unit when the file does not say, preview, decide, apply), template
// suggestions from recent workouts, and backup export/import. File contents stay in memory: never in the DOM.

import { exportBackup, parseBackup } from "../lib/backup.js";
import * as C from "../lib/commands.js";
import { newId, validateState } from "../lib/model.js";
import { applyImport, inferTemplates, parseStrongCsv, planImport } from "../lib/strong-csv.js";
import * as store from "../lib/store.js";
import { adoptEpoch, app, commitState, newEpoch, render, toast } from "./ctx.js";
import { esc, fmtStart, todayStr } from "./format.js";
import { ic } from "./icons.js";
import { head, sw } from "./parts.js";

const MAX_CSV_BYTES = 32 * 1024 * 1024;

/** Opens the system file picker; resolves with the chosen File or null. */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => resolve(input.files && input.files[0] ? input.files[0] : null), { once: true });
    input.addEventListener("cancel", () => resolve(null), { once: true });
    input.click();
  });
}

// ---------- Strong import ----------

export async function importStrong() {
  const file = await pickFile(".csv,text/csv");
  if (!file) return;
  if (file.size > MAX_CSV_BYTES) { toast("That file is too large to be a Strong export"); render(); return; }
  let text;
  try { text = await file.text(); } catch { toast("Could not read that file"); render(); return; }
  previewStrong(text, null, file.name);
}

/** Parse and plan. With no unit in the file and none chosen yet, ask for it first. */
export function previewStrong(text, unit, fileName) {
  let parsed;
  try {
    parsed = parseStrongCsv(text, { unit: unit || undefined, newId });
  } catch (error) {
    const msg = String(error && error.message || error);
    if (!unit && /lb or kg/.test(msg)) { app.ui.modal = { kind: "importUnit", text, fileName }; render(); return; }
    app.ui.modal = null; toast(msg); render(); return;
  }
  let preview;
  try { preview = planImport(app.state, parsed, { now: Date.now() }); } catch (error) { app.ui.modal = null; toast(String(error.message || error)); render(); return; }
  app.ui.modal = { kind: "importPreview", text, fileName, preview, unitChosen: !!unit, decisions: {}, error: null };
  render();
}

export function importUnitBody(m) {
  return head("Which unit are the weights in?", esc(m.fileName || "Strong export")) + '<div class="modal-body">'
    + '<p class="muted" style="margin:0 0 14px">This Strong file does not say whether its weights are pounds or kilograms. Pick the unit you used in Strong. Weights are kept exactly as logged; nothing is converted.</p>'
    + '<div class="seg two" role="group" aria-label="Weight unit"><button data-act="imp-unit" data-id="lb" aria-pressed="false">Pounds (lb)</button><button data-act="imp-unit" data-id="kg" aria-pressed="false">Kilograms (kg)</button></div></div>';
}

const ASK_TEXT = {
  several_incoming_workouts_share_a_start: () => "The file has more than one workout starting at this time.",
  several_stored_workouts_share_a_start: () => "More than one stored workout starts at this time.",
  same_day_workout_logged_in_app: () => "You logged a workout with some of the same lifts in this app that day.",
  same_start_different_name: (a) => "Stored as “" + a.storedName + "”; the file calls it “" + a.incomingName + "”.",
  unit_changed: () => "The file’s weight unit differs from the stored copy.",
  exercise_list_changed: () => "The file’s exercise list differs from the stored copy.",
  correction_removes_a_coach_referenced_set: () => "The file removes a set the coach compares against."
};

export function importPreviewBody(m) {
  const p = m.preview, c = p.counts;
  // Which workouts a bucket touches, by stored name and Strong start time (Terra r2: a count alone hides them).
  const named = (title, list) => {
    if (!list || !list.length) return "";
    const items = list.slice(0, 20).map((x) => {
      const w = x.storedId && app.state.workouts.find((y) => y.id === x.storedId);
      return "<li><b>" + esc(w ? w.name : "Workout") + '</b> <span class="muted num">' + esc(fmtStart(x.start)) + "</span></li>";
    }).join("");
    return '<h2 class="h2">' + esc(title) + '</h2><ul class="card imp-warn">' + items + (list.length > 20 ? '<li class="muted">and ' + (list.length - 20) + " more</li>" : "") + "</ul>";
  };
  const row = (label, n, sub) => '<div class="setrow"><span>' + label + (sub ? '<span class="sub">' + sub + "</span>" : "") + '</span><b class="num">' + n + "</b></div>";
  const nameOf = (id) => { const w = p.parsed.workouts.find((x) => x.id === id); return w ? w.name : "Workout"; };
  const asks = p.ask.map((a) => {
    const d = m.decisions[a.start] || "keep";
    return '<div class="card imp-ask"><b>' + esc(nameOf(a.incomingIds[0])) + '</b><span class="muted num">' + esc(fmtStart(a.start)) + "</span><p>" + esc((ASK_TEXT[a.reason] || (() => "Needs your decision."))(a)) + "</p>"
      + '<div class="seg two" role="group" aria-label="Decision for ' + esc(fmtStart(a.start)) + '"><button data-act="imp-decide" data-id="' + esc(a.start) + '" data-v="keep" aria-pressed="' + (d === "keep") + '">Keep what’s here</button><button data-act="imp-decide" data-id="' + esc(a.start) + '" data-v="add_as_new" aria-pressed="' + (d === "add_as_new") + '">Add the file’s copy</button></div></div>';
  }).join("");
  const warn = (p.warnings || []).map((w) => '<li>' + esc(w.message) + (w.count > 1 ? ' <span class="muted num">(' + w.count + ")</span>" : "") + "</li>").join("");
  const nothing = !c.add && !c.update && !c.ask;
  return head("Import from Strong", esc(m.fileName || "")) + '<div class="modal-body">'
    + '<div class="card imp-unit"><span>' + ic("weight", "s") + "Weights in <b>" + esc(p.unit) + "</b> · " + (m.unitChosen ? "you chose this" : "read from the file") + "</span>" + (m.unitChosen ? '<button class="linkbtn" data-act="imp-unit-change">Change</button>' : "") + "</div>"
    + '<h2 class="h2">What happens</h2><div class="card" style="padding:4px 16px">'
    + row("New workouts", c.add, "Added")
    + row("Updated", c.update, "Corrected in Strong since the last import")
    + row("Identical", c.identical, "Already here, left alone")
    + row("Skipped", c.skippedEdited, "You edited them in this app, so the file does not overwrite them")
    + row("Asked", c.ask, "Need your decision below")
    + row("Kept", c.missingFromFile, "In the app but not in the file. Nothing is deleted")
    + row("New exercises", c.newExercises, "") + "</div>"
    + named("Skipped: edited in this app", p.skippedEdited) + named("Updated from the file", p.update)
    + (warn ? '<h2 class="h2">Warnings</h2><ul class="card imp-warn">' + warn + "</ul>" : "")
    + (asks ? '<h2 class="h2">Your decision</h2>' + asks : "")
    + (m.error ? '<div class="hint warn" role="alert">' + esc(m.error) + "</div>" : "")
    + '<div style="display:grid;gap:10px;margin-top:18px">' + (nothing ? '<p class="muted" style="margin:0">Nothing new to import.</p><button class="btn btn-quiet btn-big" data-act="close-modal">Close</button>'
      : '<button class="btn btn-accent btn-big" data-act="imp-apply">Import</button><button class="btn btn-quiet btn-big" data-act="close-modal">Cancel</button>') + "</div></div>";
}

export function applyStrong() {
  const m = app.ui.modal;
  if (!m || m.kind !== "importPreview") return;
  const wasEmpty = !app.state.workouts.length;
  let next;
  try { next = applyImport(app.state, m.preview, m.decisions, { now: Date.now(), newId, validate: validateState }); } catch (error) { m.error = String(error.message || error); return; }
  // A first import sets the unit for new workouts to the file's (loads themselves are never converted).
  if (wasEmpty && m.preview.unit && next.settings.units !== m.preview.unit) next = { ...next, settings: { ...next.settings, units: m.preview.unit } };
  const audit = next.importAudit[next.importAudit.length - 1] || {};
  commitState(next);
  app.ui.modal = null;
  toast("Imported: " + (audit.added || 0) + " new, " + (audit.updated || 0) + " updated");
  offerTemplates();
}

// ---------- templates from recent workouts ----------

export function offerTemplates(force) {
  const list = inferTemplates(app.state, { today: todayStr(), newId });
  if (!list.length) { if (force) toast("Every recent workout already has a template"); return; }
  app.ui.modal = { kind: "inferTpl", items: list.map((t) => ({ tpl: t, on: true })) };
}

export function inferBody(m) {
  const nameOf = (id) => { const e = app.state.exercises.find((x) => x.id === id); return e ? e.name : "Exercise"; };
  const n = m.items.filter((x) => x.on).length;
  return head("Create templates from your recent workouts") + '<div class="modal-body"><p class="muted" style="margin:0 0 10px;font-size:13px">One template per workout name, from the last time you did it. Untick any you don’t want.</p><div class="mgroup">'
    + m.items.map((x, i) => '<button class="mi" data-act="infer-toggle" data-id="' + i + '" role="checkbox" aria-checked="' + x.on + '"><span class="mtx"><b>' + esc(x.tpl.name) + "</b><span>" + x.tpl.exercises.length + " exercise" + (x.tpl.exercises.length === 1 ? "" : "s") + ": " + esc(x.tpl.exercises.map((e) => nameOf(e.exerciseId)).join(", ")) + "</span></span>" + sw(x.on) + "</button>").join("")
    + '</div><div style="display:grid;gap:10px;margin-top:18px"><button class="btn btn-accent btn-big" data-act="infer-go"' + (n ? "" : " disabled") + ">Create " + n + " template" + (n === 1 ? "" : "s") + '</button><button class="btn btn-quiet btn-big" data-act="close-modal">Not now</button></div></div>';
}

export function createInferred() {
  const m = app.ui.modal;
  let s = app.state, made = 0;
  for (const x of m.items) {
    if (!x.on) continue;
    const r = C.createTemplate(s, x.tpl, { now: Date.now() });
    if (r.template) { s = r.state; made++; }
  }
  commitState(s);
  app.ui.modal = null;
  if (made) { app.ui.tab = "start"; app.ui.page = null; }
  toast(made ? "Created " + made + " template" + (made === 1 ? "" : "s") : "No templates created");
}

// ---------- backup ----------

let pendingExport = null; // {filename, text, mime}: kept out of the DOM
let pendingBackup = null; // parsed backup state waiting for "Replace"

export function startExport() {
  try { pendingExport = exportBackup(app.state, { now: Date.now() }); } catch (error) { toast(String(error.message || error)); return; }
  app.ui.modal = { kind: "backup", filename: pendingExport.filename, bytes: pendingExport.text.length };
}

function exportFile() { return new File([pendingExport.text], pendingExport.filename, { type: pendingExport.mime }); }
export function canShareFile() {
  try { return !!(pendingExport && navigator.canShare && navigator.share && navigator.canShare({ files: [exportFile()] })); } catch { return false; }
}

export function backupBody(m) {
  const s = app.state;
  const kb = Math.max(1, Math.round(m.bytes / 1024));
  return head("Export backup", esc(m.filename)) + '<div class="modal-body"><p class="muted" style="margin:0 0 6px">One file with ' + s.workouts.length + " workout" + (s.workouts.length === 1 ? "" : "s") + ", " + s.templates.length + " template" + (s.templates.length === 1 ? "" : "s") + " and " + s.exercises.length + " exercise" + (s.exercises.length === 1 ? "" : "s") + ' · <span class="num">' + kb + " KB</span>. Keep it somewhere other than this phone.</p>"
    + '<div style="display:grid;gap:10px;margin-top:14px">' + (canShareFile() ? '<button class="btn btn-accent btn-big" data-act="backup-share">' + ic("share", "s") + " Share or save to Files</button>" : "")
    + '<button class="btn ' + (canShareFile() ? "btn-quiet" : "btn-accent") + ' btn-big" data-act="backup-save">' + ic("download", "s") + " Download file</button></div></div>";
}

export function saveExport() {
  if (!pendingExport) return;
  const url = URL.createObjectURL(new Blob([pendingExport.text], { type: pendingExport.mime }));
  const a = document.createElement("a");
  a.href = url; a.download = pendingExport.filename; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  app.ui.modal = null;
  toast("Backup downloaded");
}

export async function shareExport() {
  if (!pendingExport) return;
  try {
    await navigator.share({ files: [exportFile()], title: pendingExport.filename });
    app.ui.modal = null; toast("Backup shared");
  } catch (error) {
    if (error && error.name === "AbortError") return;
    toast("Sharing failed. Use Download file instead.");
  }
  render();
}

export async function importBackupFile() {
  if (app.draft) { toast("Finish or cancel the open workout first"); render(); return; }
  const file = await pickFile(".json,application/json");
  if (!file) return;
  let text;
  try { text = await file.text(); } catch { toast("Could not read that file"); render(); return; }
  const r = parseBackup(text, { validate: validateState });
  if (!r.ok) { toast(r.error); render(); return; }
  pendingBackup = r.state;
  const n = r.state.workouts.length;
  app.ui.modal = { kind: "confirm", title: "Replace this app’s data?", body: "The backup" + (r.exportedAt ? " from " + r.exportedAt.slice(0, 10) : "") + " has " + n + " workout" + (n === 1 ? "" : "s") + ". It replaces every workout, template and setting in this app. The old Comprehensive Fitness data is not touched.", ok: "Replace with backup", act: "backup-go", cancel: "Keep current data", danger: true };
  render();
}

/**
 * Replace with backup. Rechecked here, not only when the file was picked: a workout may have opened meanwhile
 * (in this tab or announced by another), and replacing the catalog under it is refused. A failed save keeps the
 * current data in memory too (Astra final review).
 */
export async function applyBackup() {
  if (!pendingBackup) return;
  const next = pendingBackup, before = app.state;
  pendingBackup = null;
  app.ui.modal = null;
  // The stored draft is checked too, before and after the write: a workout opened in another tab meanwhile blocks
  // the replace, and one opened while it was being written undoes it (Astra re-review).
  const openElsewhere = async () => { const d = await store.loadDraft(); return !!d.draft; };
  if (app.draft || await openElsewhere()) { toast("Finish or cancel the open workout first"); render(); return; }
  // From here a workout starting in any tab sees a new epoch and refuses, or closes itself again (see ctx.js).
  newEpoch();
  adoptEpoch();
  const saved = await commitState(next);
  if (!saved || !saved.ok) {
    if (app.state === next) app.state = before;
    toast("Backup not restored: " + ((saved && saved.error) || "storage failed") + ". Your data is unchanged.");
  } else if (app.draft || await openElsewhere()) {
    const back = await commitState(before);
    toast(back && back.ok ? "Backup not restored: a workout was opened meanwhile. Finish or cancel it first." : "A workout was opened while the backup was restored. Check your data before finishing it.");
  } else toast("Backup restored");
  render();
}
