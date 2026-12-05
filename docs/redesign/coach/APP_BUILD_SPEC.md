# Strong + Coach app: production build spec (M1 + coach preview)

**Status:** IMPLEMENTED 2026-12-04; DEPLOYED 2026-12-05 (`f71d9c7`, PR #12). Terra's 17 QA rounds are done (the last clean); Astra's final review, re-review and final check (`artifacts/astra/final/`) found issues that are addressed locally at v43, which Astra confirmed ready for the owner's deploy decision (`artifacts/astra/final/CONFIRM_V43.md`). Lock-screen rest alerts are verified on the iPhone (2026-12-05); Erik's phone acceptance is open. This was the integration contract the build workstreams shared; where the code differs, see "Differences from the code" at the end.
**Date:** 2026-12-04
**Governs:** the new app under `app/`.
**Approved design:** `redesign/strong-coach-prototype/index.html` (approved by Erik 2026-12-04), with its `NOTES.md` and `screenshots/`.
**Rules:** `STRONG_COACH_PLAN.md`, `../prompts/OPUS_STRONG_COACH_HANDOFF.md` §3, D-031, D-032 and D-033 in `../DECISION_LOG.md`.

## 1. Shape of the build

- **A separate installable app at `/app/`, on the same origin.** It has its own manifest (`id` and `scope` are both `/app/`), its own service worker (`/app/sw.js`, scope `/app/`) and its own storage. The old app at `/` stays exactly as it is, for rollback. Swapping the root entry is a later, separately authorized step (M5).
- **Storage (D-032).**
  - IndexedDB database `strong-coach`, object store `kv`, keys `state` and `draft`.
  - localStorage keys use the `sc:` prefix and nothing else.
  - The app never opens the IndexedDB database `comprehensive-fitness`. It never reads or writes un-prefixed localStorage keys, and never calls `localStorage.clear()` or `indexedDB.deleteDatabase` on anything except `strong-coach`.
- **Code.**
  - Native ES modules, no build step.
  - Views are HTML-string renders with delegated `data-act` handlers, carried over from the approved prototype. Preact was only the plan's candidate renderer; HTML strings keep the approved markup and CSS byte-for-byte where possible.
  - Vercel's CSP must hold: `script-src 'self'` with no inline scripts and no inline handlers; `img-src 'self'`, so no `data:` images (inline `<svg>` markup is fine); inline `<style>` is allowed.
- **Pure modules** live in `app/lib/` and import nothing from the DOM. Node tests load them with `await import()` from `scripts/test-app-*.js`, which `npm test` picks up automatically. Those tests are CommonJS files and must exit non-zero on failure.
- **Data.** The app has no synthetic data. On first run it is empty and offers "Import from Strong" and "Start empty workout". Test fixtures are synthetic. No agent reads `personal_fitness_data/`, `private-personal-data/` or `www/private-personal-data/`.
- **`www/` and Capacitor are untouched.** `app/` is not added to `www/`; Capacitor goes in M5.

## 2. Stored state (`strong-coach-state` v1)

Loads are stored as numbers in the workout's own `unit` (`"lb"` or `"kg"`), and the app never converts stored history. Dates are local calendar dates (`YYYY-MM-DD`) plus ISO instants. Order everything by local date, then by start instant, then by id.

```js
state = {
  schema: "strong-coach-state", version: 1,
  settings: {
    units: "lb", defaultRest: 120, theme: "system" | "light" | "dark",
    coach: false,                  // coach preview; off by default (see §5)
    plates: { lb: { bar: 45, have: { "45": true, ... } }, kg: { bar: 20, have: {...} } },
    restAlerts: false,             // lock-screen alert when a rest ends (Web Push)
    reminderDays: 0                // 0 = off; otherwise 3..7 days without a finished workout
  },
  exercises: [{
    id, name, equipment: "barbell" | "dumbbell" | "cable" | "machine" | "bodyweight" | "assisted" | "other",
    movement: "compound" | "isolation" | null,   // null -> classified (see coach.movementOf)
    step: number | null, band: [lo, hi] | null, custom: bool, source: "strong" | "app", archived: false
  }],
  templates: [{
    id, name, createdAt, updatedAt,
    exercises: [{ exerciseId, warmups, sets, band: [lo, hi] | null, step: number | null, tag: "", superset: null | "A".."Z", note: "" }]
  }],
  workouts: [{   // submitted, oldest first
    id, name, templateId: null | id, date, startedAt, finishedAt, durationSec, unit,
    source: "app" | "strong", externalId: null | "strong:<start>|<name>", editedAt: null | iso,
    deload: bool, note: "",
    exercises: [{
      id, exerciseId, name, deload: bool, note: "", superset: null | "A", tag: "",
      sets: [{ id, type: "W" | "N" | "D" | "F", load: number | null, reps: number | null, rpe: number | null,
               slot: null | int, issued: null | { load, reps }, provenance: "typed" | "accepted" | "imported" }]
    }]
  }],
  rests: { [exerciseId]: { warm: [sec...], work: [sec...] } },   // rest belongs to the exercise, per set position
  coach: {
    notices: [{ id, kind, key, state: "open" | "applied" | "dismissed", createdAt, decidedAt }],
    deloadNext: { [exerciseId]: true },   // applied reactive deloads, consumed at the next start
    deloadWeekUntil: null | "YYYY-MM-DD"
  },
  importAudit: [{ at, added, updated, skipped, asked, kept, superseded: [/* full prior copies of updated workouts */] }]
}
```

Draft, the active workout, stored under the separate key `draft` (one row = one set line):

```js
draft = { id, name, templateId, startedAt, unit, minimized, deload, coachOn,
  exercises: [{ id, exerciseId, name, deload, note, noteCarried, superset, tag,
    rows: [{ id, type, slot, prev: {load,reps}|null, issued: {load,reps}|null, load: "", reps: "", rpe: "",
             done: false, doneAt: 0, ordinal: 0, ov: null | overrideId }],
    overrides: [{ id, kind: "addWeight" | "loadChange", rows: [rowId], before: [{rowId, issued}] }] }],
  rest: null | { exerciseId, rowId, endsAt, base, adj } }
```

`type` codes are as Strong uses them: `W` warm-up, `N` normal working, `D` drop, `F` failure. `N` and `F` count as working sets.

## 3. Module ownership and interfaces

| Workstream | Owns | Interfaces it exports |
| --- | --- | --- |
| **Core** | `app/lib/model.js`, `app/lib/commands.js`, `app/lib/history.js`, `app/lib/coach.js`, `scripts/test-app-model.js`, `test-app-commands.js`, `test-app-history.js`, `test-app-coach.js`, `tests/fixtures/app/*.json` | see §3.1 |
| **Platform** | `app/lib/store.js`, `app/lib/strong-csv.js`, `app/lib/backup.js`, `app/lib/push.js`, `app/sw.js`, `app/manifest.webmanifest`, `app/icons/*`, `api/_lib/reminder-endpoint.js` (served at `/api/push/reminder` through a `vercel.json` rewrite to `schedule.js`) and the minimum changes to `api/push/deliver.js`, `api/_lib/*`, `scripts/test-app-store.js`, `test-app-strong-csv.js`, `test-app-backup.js`, `test-app-push-reminder.js`, `tests/fixtures/app/strong-synthetic.csv` | see §3.2 |
| **UI** (after Core and Platform) | `app/index.html`, `app/styles.css`, `app/ui/*.js`, `app/main.js`, `tests/ui/app-*.spec.js` | — |
| **Integrator** (orchestrator) | `docs/*`, `sw.js` root, `package.json`, `vercel.json`, this file | — |

A workstream that needs a change in a file it does not own reports it instead of making it.

### 3.1 Core (pure functions; state in, new state or value out; never mutate the input)

- `model.js`: `emptyState()`, `validateState(s) -> {ok, errors}`, `newId(prefix)`, `localDate(instant)`, `compareWorkouts(a, b)`, `exerciseById(s, id)`, `addExercise(s, {name, equipment}) -> {state, exercise}` (rejects a duplicate name, case-insensitive).
- `commands.js`, workout commands on a draft (each returns a new draft):
  - Start and stop: `startWorkout(state, {templateId | null, now}) -> draft` (builds rows from last time's sets; applies rests, deloadNext and deloadWeek), `discardWorkout`.
  - Sets: `addSet`, `deleteSet`, `setType`, `patchSet(field, value)` (sanitizes: reps are an integer from 0 to 999; load is ≥ 0 with at most one decimal point; RPE is from 1 to 10 in steps of 0.5), `completeSet` (an empty field accepts the placeholder and records `provenance: "accepted"`), `uncompleteSet`.
  - Exercises: `addExercise`, `removeExercise`, `substituteExercise`, `moveExercise`, `setSuperset`, `setNote`, `setExerciseDeload`, `setSessionDeload`.
  - Overrides: `applyAddWeight`, `undoOverride`.
  - Rest timer: `startRest`, `adjustRest(±15)`, `clearRest`.
  - Finishing: `finishWorkout(state, draft, now) -> {state, workout, summary}` (atomic; deload exposures marked; incomplete rows dropped; rests saved back per exercise), `workoutToTemplate(state, draft)`.
  - History and templates: `editWorkout`, `deleteWorkout` (returns an undo token), `restoreWorkout`, and template CRUD with the prototype's validation (a name is required; bands are whole numbers with lo ≤ hi; step > 0; at least 1 working set; the last working set cannot be deleted).
- `history.js`:
  - `exposures(state, exerciseId)`: non-deload working sets, newest first, with dates.
  - `lastTime(state, exerciseId, {templateId, today})`: plan §2.1, with the routine-day rule.
  - `prs(state, workout)`: e1RM (Epley), heaviest load, most reps at a load, best volume. Deload exposures are excluded.
  - `liftRecords(state, exerciseId)`, `summary(state, workout)`: the Finish screen data — per exercise compared with last time, PRs, skipped lifts reported as "Not done", and a headline that never claims "every lift" when lifts were skipped.
  - `historyCards(state)`, `volume(workout)`, `bestSet(sets)`.
- `coach.js` (plan §2.1-2.5, handoff §3.1-3.5, D-033). Everything it returns is advisory and must never throw into the logger: wrap it, and fall back to last time's numbers.
  - `planFor(state, exerciseId, ctx) -> {placeholders[], goal: {type: "beat" | "match" | "baseline" | "hold" | "none", n, text}, comparable, reasons[], addWeight | null}`
  - `carry`, `beats`, `progressEvents`, `liftStatus(state, exerciseId) -> {status: "progressing" | "holding" | "stalled" | "new", since, best, observation}`
  - `reanchor`
  - `movementOf(exercise)`, `deloadPlanFor(exercise, nWorking) -> {keep, loadFactor, repsShort, how}`, `deloadTarget`
  - `recommendTemplate(state, today) -> {templateId, why, never}`
  - `notices(state, today)`: light-week reminder (plan §2.6), reactive deload (D-033), and "Stalled: push the load" (plan §2.6). Volume, context check, off-day, set notices, experiments and the 4-weekly review are deferred to M3/M4 and must not be shown.
  - Every threshold is a named constant in a frozen `PARAMS` table that matches handoff §3.5. Values from D-033 are labelled ASSUMPTION.

### 3.2 Platform

- `store.js`: `openStore()`, `loadState()`, `saveState(state)`, `loadDraft()`, `saveDraft(draft | null)`, `clearAppData()` (deletes only the `strong-coach` database and `sc:` keys), `storageEstimate()`. Saves are atomic per key. On an IndexedDB failure it falls back to `sc:state` in localStorage and reports the failure; it never touches the old app's record.
- `strong-csv.js`:
  - `parseStrongCsv(text, {unit}) -> {workouts, exercises, warnings}`. It handles Strong's quoting, the `Set Order` codes (`W`, `D`, `F`, numbers), RPE, weight-unit headers and duration strings, and skips distance or time-only sets with a counted warning.
  - `planImport(state, parsed) -> preview` uses the reconciliation rules of plan §3. The root `strong-reconciliation.js` (UMD) may be ported or wrapped; the rules must match.
  - `applyImport(state, preview, decisions) -> state` is atomic and records `importAudit`.
  - `inferTemplates(state, {days: 120}) -> template[]` builds one template per workout name from the newest workout of each name done in the window; the user confirms in the UI.
- `backup.js`: `exportBackup(state) -> {filename, text}` (format `strong-coach-backup`, version 1, the whole state), `parseBackup(text) -> {ok, state, error}` (refuses a newer version whole, with the reason).
- `push.js` (browser): `pushSupported()`, `enablePush(state)` (permission, then subscribe, then `/api/push/register`; the installation id and secret go under `sc:` keys), `scheduleRest({workoutId, exerciseId, setId, exerciseName, endsAt})`, `cancelRest()`, `scheduleReminder(days)` and `cancelReminder()` (replaced on every Finish), `disablePush()`. Every call fails soft: the in-app timer and the foreground sound and vibration still work.
- `api/_lib/reminder-endpoint.js` (`/api/push/reminder`, rewritten to `schedule.js` to stay within the Hobby 12-function limit): authorized like `schedule.js`. Schedules or replaces one reminder per installation through QStash (`notBefore` = now + days, capped at 7). The body is a fixed text line (for example "It's been 4 days since your last workout.") and carries no workout content (D-027). Delivery reuses `deliver.js` with a `kind` field. Tests mock Redis and QStash the way the existing push tests do.
- `app/sw.js`: precaches every file under `app/` that the module graph imports. A test fails if an imported module is missing from the list. Network-first for `/api/`. It handles `push` and `notificationclick` (opening `/app/`). An update waits while a workout is open: the page posts its state and the worker does not `skipWaiting` while a draft exists. `CACHE_NAME` is `strong-coach-v<N>`.

## 4. UI (from the approved prototype)

- **Tabs:** Coach, History, Start, Exercises. The workout sheet minimizes to a bar. Lift pages and Settings are reached from those tabs.
- **Everything in the prototype stays:**
  - Workout: rest per exercise, the rest picker and ring, and the plate strip.
  - Coach: the coach pick and plan chips, the lift status card and the lifts sheet.
  - Finish: the hero, PR cards and every lift.
  - Deload: the deload menu items and the suggestion cards.
  - History: undo on delete.
  - Templates: the template editor.
  - Keyboard and accessibility behaviour.
- **Synthetic data and demo hooks are removed.**
- **Added for real use:**
  - First-run import.
  - Settings: units; plates; default rest; theme; coach preview switch; rest alerts; reminder days; export backup (file download plus the share sheet); import backup; import from Strong with a preview; clear this app's data.
  - An exercise picker with create.
- **Placeholders when the coach is off:** last time's numbers.

## 5. Coach visibility

Plan §5 shows coach targets only after the M2 replay gates pass on unseen data. That replay has not run. The coach therefore ships as a preview that is **off by default**, labelled "Experimental", and turned on by Erik in Settings.

| Coach off (the default) | Coach preview on |
| --- | --- |
| Placeholders and Previous are last time's numbers. | Blue coach numbers, goal lines and the add-weight line. |
| The coach pick (rotation) still shows. It is a scheduling convenience, not a load rule. | Lift status and the lifts sheet. |
| Deload switches and D-033 deload prescriptions work, because each is his own tap. | Notices and deload suggestions. |

## 6. Done when (local)

- `npm test` and `npm run check:public` pass.
- The Playwright UI specs for `app/` pass.
- The D-032 test passes: the old record is seeded, the new app is booted, imported into, used to save and cleared, and the old record and the un-prefixed localStorage are then byte-identical.
- Every interactive surface has been screenshotted and reviewed in Terra rounds until no true issue remains, followed by Astra's final review.
- Deployed 2026-12-05; iPhone install and lock-screen rest alerts with sound are verified. Phone acceptance of a real workout, backup round-trip and suspension stays open.

## 7. Differences from the code (recorded 2026-12-04)

Additions the build made. The spec text above is unchanged; the code is the record of current behaviour.

- **Draft, per exercise:** `equipment`, `deloadPlanned` (set by an applied deload week or reactive deload), `added`, `swappedFrom` and `swappedTo` (a substituted exercise keeps its completed rows under the original identity), `tplSets`, `lock` (comparability frozen once a working set is done), `plan` (the coach plan frozen at Start, without placeholders and goal, which are re-derived), and `ovSeq`.
- **Draft, per row:** `rest` (seconds after this set), `checkOk` ("Check this entry" confirmed), `unscored`, `added` and `provenance`.
- **Overrides** also carry `from`, `to`, `R` and `tapped`; a load change can carry `range` (a change over 20%).
- **Stored workout exercises** may carry a `coach` record when the workout was logged with the coach on: `kase`, `goal`, `lastWorkoutId`, `addWeight` (`from`, `to`, `rule`, `state` offered or applied) and `overrides`. The once-per-load-run rule for add weight reads these records.
- **`coach.notices` entries** also carry `exerciseId` and `consumedAt`. An applied reactive deload or push-the-load is consumed at Finish.
- **`importAudit` entries** also carry the reconciliation `version`.
- **Extra exports.** `commands.js` adds `confirmEntry`, `setRowRest`, `setExerciseRests`, `setCoach` (the per-workout Coach switch), `setMinimized`, `viewDraft`/`viewExercise`, `applyNotice`/`dismissNotice`/`undoNotice`, `homeNotices` and `coachPick`. `coach.js` adds `deriveExercise`, `loadOverride`, `addWeightIssued`, `pendingPushes`, `breakPoints`, `isReturnToday` and `stepFor`. `planFor` also returns `kase` (`baseline`, `match` or `beat`).
- **Reminder days:** the Settings choices are Off, 3, 4, 5 and 7 (6 is not offered). `/api/push/reminder` accepts 1-30 and caps at 7.
- **Rest alerts** are private by default. `push.scheduleRest` sends the exercise name only with `includeName: true`, which no UI path sets.
- **Lock-screen rest card (v44, IMPLEMENTED LOCALLY; NEEDS REVIEW on iPhone):** when the page hides during a rest, `push.showRestCard` shows a silent local notification with the end time, the next set (`nextUp`) and work sets done, under the rest alert's tag `fitness-rest-<workoutId>`; `clearRestCard` closes it when the page is visible again or the rest is cleared. The worker words the rest alert from the card of the same workout, so the lock screen names the next set while nothing workout-derived reaches the server (D-027). ASSUMPTION: iOS lets a hiding page show a notification and honours `silent`; if not, the card may be missing or chime.
- **Foreground sound:** when a rest ends with the app visible it plays a short two-tone chime (Web Audio, unlocked by the first tap) and vibrates where supported. Audibility on the iPhone with the ringer switch off is not verified (NEEDS REVIEW).
- **`PARAMS.reanchorEnabled`** is `true` in the preview. Plan §2.4 ships re-anchoring only if G3 passes.
- **Old-app backups** are refused by `parseBackup`, with a pointer to Strong import.
- **Lint:** `app/**/*.js` (except `app/sw.js`) and `*.mjs` are parsed as ES modules. `app/package.json` holds `{"type":"module"}`.
