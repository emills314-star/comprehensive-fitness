# Handoff to Claude Opus: build Strong + Coach

**Status:** READY TO PASTE — Erik answered the plan's §8 decisions on 2026-11-20 (recorded in §0 below) and asked for this handoff. Nothing here is implemented; D-031 is still his to accept after M0 drafts it.
**Date:** 2026-11-19, revised 2026-11-20. **From:** Claude (orchestrator). **Plan:** [`../coach/STRONG_COACH_PLAN.md`](../coach/STRONG_COACH_PLAN.md) — read it first; it is the product and rule contract. This file is how to build it.

---

## Paste this to start

> You are implementing the Strong + Coach plan in this repository, one milestone at a time, starting with M0. Read `AGENTS.md`, then `docs/redesign/coach/STRONG_COACH_PLAN.md`, then `docs/redesign/prompts/OPUS_STRONG_COACH_HANDOFF.md` in full before touching code. Work only on the milestone I name. At the end of each milestone stop and give me the report described in the handoff's "Reporting" section. Do not commit, push, merge, deploy or change anything on my phone unless I say so in this conversation. Start with M0.

---

## 0. What Erik has decided (2026-11-20)

These are settled. Build to them; do not reopen them or build the rejected alternative.

| Decision | Answer | What it means for the build |
| --- | --- | --- |
| Workout layout | One scroll of all exercises | No Loaded Bar focus mode. `loaded-bar.js` stays for plate arithmetic and draws a plate strip on the exercise being worked and on add-weight lines. The existing focus-mode view is deleted with the old views in M5. |
| Home | Coach plan first | Next workout with per-exercise load × reps × sets, Start/Resume as the primary action, then up to three notices. The template grid lives on the Start tab only. |
| Deloads | Reminder and experimental suggestion | M4 builds both the light-week reminder and the recovery-week suggestion, with the wording in plan §2.6. |
| Holding | Counts as normal | Holding is drawn neutral, never as a warning. No rule nudges sooner than Stalled at 6. |
| Strong habits needed to switch | Core set + supersets + update-template prompt | M1's checklist is the list in M1 step 3. He named nothing beyond it. |
| Stage C | After 12 workouts logged in the app | As plan §5. |
| Letter grade | Dropped | New workouts get no grade from M1's Finish screen on. Stored grades stay readable in History; history is never regraded. |
| Old backup files | Keep reading them | The old-backup decoders, and the part of `prescription-engine.js` that validates their snapshots, stay as an import-only module. M5 does not remove them. |

Not yet in hand: his phone backup and a fresh Strong export (the newest Strong file under `personal_fitness_data/raw/` is from 2026-07-11, which is the tuned window, not the unseen set). M0 step 1 asks for both, and M0 cannot finish without them.

## 1. Ground rules

1. **Erik's history is the asset.** It lives in one IndexedDB record on one phone, with no cloud copy. Until M0's restore and migration matrix passes on his real export, nothing that changes stored data ships.
2. **Publishing.** No commit, push, merge, deploy or baseline acceptance without Erik saying so in the current conversation (`AGENTS.md`). Run `git status` and read the staged list before any commit he authorizes.
3. **Privacy.** `personal_fitness_data/` (raw, normalized, derived, reports) never enters Git, a deployment, a doc, a test fixture, or a prompt to another service. Docs and commit messages carry aggregates only. Test fixtures are synthetic.
4. **Rules are frozen.** Plan §2 and §5 are the contract. Where a rule is silent or ambiguous, take the conservative reading (say less, change less), pin it with a test, and report it. Never retune a threshold to pass a gate; a failed gate is a finding you report.
5. **Stop and report** (do not approximate) when: a real-data migration comparison differs; a §5 gate fails on unseen data; a change would rewrite a submitted workout or a stored engine 1.x prescription; a rule in §2 cannot be implemented as written. Two authorised exceptions to "never rewrite a submitted workout": Erik's own history edit, and a Strong reconciliation he previewed and confirmed, which keeps the superseded version of each corrected workout in the import audit.
5a. **The unseen data stays unseen.** The fresh Strong export is used in M0 only for import mechanics (counts, digests, reconciliation cases). Nobody, you included, computes performance statistics on workouts after 2026-07-07 until the rules and §3.5 are frozen and M2's replay runs once.
6. **Logging never blocks.** If the coach throws, the logger shows last time's numbers and keeps working. Test this by making the engine throw.
7. **Docs travel with code.** Each milestone updates its governing docs in the same change (`AGENTS.md` documentation loop) and keeps the status labels (IMPLEMENTED / PARTIALLY IMPLEMENTED / PLANNED / ASSUMPTION / NEEDS REVIEW). D-031 is drafted in M0 as *Proposed*; Erik accepts it.
8. **Runtime rules still in force until M5 removes them:** bump `CACHE_NAME` in `sw.js` on every runtime contract change; run `npm run sync:web` after editing root web files while `www/` exists; Node 22.23.x.

## 2. Where things are (verify line numbers before relying on them)

| Thing | Location |
| --- | --- |
| Coach gate constant | `app-coach.js:3` (`COACH_ACTIVATION_APPROVED`) |
| History eligibility that excludes Strong sessions | `app-coach.js:165-205` (`coachHistoryIndex`, `collectCoachHistory`) |
| Engine 1.x (keep its validator, retire its rules) | `coach-engine.js`; band flag `:615-653`; parameters `:141-184` |
| Date-only ordering defect | `coach-engine.js:829-830, 873-874`; `app-coach.js:166-170, 190, 199` |
| Missing-predecessor throw (whole-session failure) | `coach-engine.js:395-398`; `app-coach.js:364-378` |
| Backup top-level allow-list (drops unknown keys) | `backup-contract.js:19-23`, sanitizer `:656`, `:683`; quarantine `:484` |
| Strong import session key (`date|name`, skips corrected, duplicates renamed) | `app-import.js:258-261` |
| Workout commands to extract | `app-workout.js:835-1168` (`patchSetValue` `:920`, `acceptedSetObservationPatch` `:1061`, `toggleSetCompletion` `:1100`), `buildWorkoutStartPlan` `:1641`, `startTemplate` `:1682`, `applyExerciseSubstitution` `:659-815`, `submitWorkout` `app-history.js:508-533`, history edit `app-views.js:1030-1160` |
| PR detection | `app-history.js:447-501` |
| Rest timer and push client | `app-sync.js:677-940`, `rest-completion-controller.js`, `api/push/*` |
| Service-worker shell list | `sw.js:1-70` (`CACHE_NAME`, `APP_SHELL`) |
| Replay harness and the Strong normaliser it reads | `scripts/coach-replay.js`, `scripts/personal-fitness/normalize-workouts.js` |
| Identity resolution through the research catalog | `app-foundation.js:1703-1888`, `:2706-2738`; `prescription-engine.js` |
| Supporting reports (private, git-ignored, aggregates) | `personal_fitness_data/reports/coach-plan-2026-11/` — A parity, B engine audit, C history, D notifications, E evidence, F old-app ledger, G and H replay tests, and `replay-scripts/` (the scratch simulators `g_sim.js`, `g2_sim.js`; reference only, not production code) |

Behaviour tests worth keeping (they `require` pure modules or drive the app): `scripts/test-coach-engine.js`, `test-coach-replay.js`, `test-backup-contract.js`, `test-strong-rpe-contract.js`, the rest-timer controller test, `tests/ui/critical-workout-lifecycle.spec.js`. Tests that only match source text are deleted with the code they pin, in the milestone that removes that code, and each deletion is listed in the report.

## 3. Rule details the plan leaves to this file

### 3.1 Formulas

- `carryDelta(lift, stepPct)` (P): median of (set-1 reps after − set-1 reps before) over his own load changes on this lift whose size falls in the same bucket (≤ 5%, 5-10%, 10-20%, increases and decreases separately), inside one regime. Fewer than 5 samples → pooled across all lifts of the same resistance type. No pooled samples → Epley. `expectedExact = lastReps + carryDelta` is kept unrounded for evaluation records; everything shown, accepted or used as a goal is `expected = max(1, Math.round(expectedExact))` (halves up), per row. R for "Hold the new weight" = `expected − 1`, minimum 1.
- `relativeDrop(lift, k)` (P): median of reps(k) ÷ reps(k−1) at the same load over the last 10 comparable exposures; fallback pooled; used only for a position with no last-time row. Round to nearest, minimum 1.
- `band` for set notices. Kept from engine 1.1.0 §5A: the two metrics (`vs_last`, else `set_drop`), one metric per set, centre = median, spread = 1.4826 × MAD, band = centre ± 3 × max(spread, 1 rep, 15% of expected reps), at least 8 samples, last 30. Changed: history is the plan's §2.1 exposures (Strong imports included), not prescription-proven sessions; wherever 1.1.0 carried reps to another load by Epley, in the evaluation and in building the baseline, use `expectedExact`; a `below` value is suppressed when the set's typed RPE is 7 or less (1.1.0 used the role's RPE minimum); `vs_last` is evaluated only on comparable exposures and slotted rows; never on deload or return exposures.
- Set-1 rep band (for `raiseReps` fallback and "survivable jump"): 20th to 80th percentile of set-1 reps in the regime, minimum 4 exposures; otherwise the template's range.
- Slots: at Start, working row i is paired with last time's working row i (`slot = i`), stored on the row. Slots never move. `expected(row)` = last time's reps in that slot, carried by `carryDelta` to the load on the row when it differs from last time's load.
- Re-anchoring (one rule, including after a load change): `shown(k) = max(1, Math.round(expected(k) + clamp((actual(k−1) − expected(k−1)) / 2, −3, +3)))` where k−1 is the most recently completed slotted row of the exercise. `Math.round` rounds halves up, which is the variant that was measured; do not substitute another rounding. `expected` is never an already re-anchored number.
- "Down" (off-day) and "below" (set notice) compare actual reps with `expected`, summed over completed slotted rows for an exercise total.
- "Not below the reference" (experiment review): last exposure's set-1 reps ≥ carry-expected reps of the frozen reference at that load − 1.
- Break: any calendar week (Mon-Sun, local) containing a deload-marked session, or a gap ≥ 7 days between consecutive workouts. Weeks since the last break counts from the end of that week or gap.
- All dates compare as local calendar dates with completion time as tie-break (fix the UTC-midnight defect first).

### 3.2 Worked examples (make each a test)

1. **Beat.** Bench last time, 6 days ago, same routine day: 185 × 9, 7, 6. Today 3 sets planned. Placeholders 185 × 9 / 7 / 6. Goal "Beat last time: 23 total reps".
2. **Re-anchor.** Same lift; set 1 done at 185 × 7. Set 2 shows round(7 + (7 − 9) / 2) = 6. Set 2 done at 6: set 3 shows round(6 + (6 − 7) / 2) = round(5.5) = 6. Set 1 done at 10 instead: set 2 shows round(7 + 0.5) = 8.
3. **Typo.** Set 1 entered as 80 reps. Above the band: "Check this entry"; sets 2-3 do not move until he confirms or corrects.
4. **Fewer sets.** Last time 9, 7, 6; today 2 sets planned. Rows 1-2 hold slots 1-2; goal "Match last time" (no Beat goal when fewer sets are planned).
5. **Added set.** Last time 9, 7, 6; today 4 sets. Goal still 23 over slots 1-3. Row 4 has no slot: placeholder = round(6 × relativeDrop(4)), unscored.
5a. **Delete after completing.** Last time 9, 7, 6. He completes row 2 first at 7, then deletes untouched row 1. Row 2 keeps slot 2 (expected 7): it is on target, not "2 below". Slot 1 is freed; the goal becomes "Match last time" over slots 2-3; the display renumbers to 1, 2.
5b. **Raise that lands.** Last time 100 × 10, 8; today 105 × 9, 7 with carryDelta −1. Expected 9 and 7: total equals expected, so the exercise is not "down" and cannot count toward an off day.
6. **Add weight, R1.** 175 × 10, then he raised to 185 × 9 (kept reps within 1). Next exposure: step to 195 is 5.4% → line shown. Apply with carryDelta −1: placeholders 195 × 8 / 6 / 5, goal "Hold the new weight: 7 reps on set 1".
7. **Coarse step.** Cable lift, 50 → 60 is 20%: no line. Lift page: "Jump to 60 when set 1 reaches N" where N is the smallest rep count whose carry-expected reps at 60 is at or above the band floor.
8. **His own load change.** Placeholder 185 × 9; he types 205 in set 1 before completing anything. Step 10.8%, carryDelta −3: set 1 shows 6; goal line "At 205: about 6 reps on set 1"; untouched rows follow to 205 with their own carry reps, with one Undo.
9. **Progress event** (carryDelta −1 for a 5% step). Regime best 100 × 10. 100 × 11: progress, new best. 105 × 3: not progress (expected 10). 105 × 4: not progress. 105 × 10: progress, new best. After that, 100 × 13: not progress (lighter than the best). 95 × 16: never.
9a. **Fractional carry.** His six steps of this size changed set 1 by −2, −2, −2, −1, −1, −1: carryDelta −1.5. From 9 reps: `expectedExact` 7.5, shown 8, "Hold the new weight: 7 reps".
10. **Return.** First bench after a 9-day gap: "Match last time", no add-weight line, not counted toward status, and not a decline reference.
10a. **Return blocks add-weight.** He raised to 185 and kept his reps, then took 9 days off. First session back: no add-weight line (not comparable), goal "Match last time". The line can appear at the next comparable exposure.
11. **Off day.** Three comparable exercises finished; two have fewer total reps than expected over slotted rows: off-day notice. One of two: nothing.
11a. **Order.** Two pressing lifts done two places later than last time: not comparable, goal "Match last time", cannot start a context check or count toward an off day.
12. **Context check.** Median of the last 3 comparable set 1s at 185 is 9. Two comparable exposures at 185 × 7: ask. Answer "Something changed": both exposures stop counting; nothing else happens.
13. **Experiment review.** Stalled at best 185 × 9; load push to 195 starts with reference 185 × 9, carryDelta −1. Window: 195 × 7, 7, 8, 8. Progress event needs 195 × 8 or more → the third exposure is one, and the board shows Progressing from then, but the experiment stays open. At review after the fourth: a progress event occurred and the last exposure, 8, is ≥ 8 − 1 → *worked*.
14. **Early gain, then regression.** Same experiment; window 195 × 8, 6, 6, 5. A progress event occurred, but the last exposure, 5, is below 8 − 1 → *worse*. Window 195 × 7, 7, 7, 7: no progress event, last not below → *no change*.
14a. **Back-off then correction.** Set 1 logged at 4 (below the band); he applies the back-off to set 2 and completes set 2 at the lighter load; then corrects set 1 to 9. Set 2 keeps its issued target and its result; the notice is marked superseded; set 3, still untouched, is re-derived from the corrected facts.
15. **Added set that worked.** Template 3 sets; add-set experiment runs 6 exposures at 4 and passes. The coach asks "Make 4 sets the template?". Yes: the template is edited by his tap. No or ignored: the next workout plans 3.

### 3.3 Changes during a workout (each row is a test, plus reload after each)

| Event | Coach layer |
| --- | --- |
| Start | each working row gets its slot and its issued target (load, expected reps), both stored on the row in the draft |
| Complete a set (typed or accepted) | store the fact with a completion ordinal; the row's slot and issued target are now permanent; re-derive untouched later rows of that exercise; evaluate the set notice; if the exercise is finished, evaluate off-day |
| Edit a completed set | replace the fact, same ordinal; re-derive untouched rows only; recompute notices. A notice that no longer holds is marked superseded and kept in the record. Its override is removed only from rows still untouched (with a line saying so); a row already completed or typed under it keeps its issued target and provenance |
| Un-complete | remove the fact; re-derive |
| Type into an untouched row | that row is his: never re-derived afterwards; it keeps its slot and issued target |
| Type a load in set 1 before any set is completed | carry-expected reps for set 1; untouched rows follow that load with their own carry reps; one Undo. Typed later, or in another row: that row only |
| Add a set | new last position; placeholder by `relativeDrop`; outside the goal |
| Delete a set, or change working → warm-up/drop | that row's slot is freed; no other row's slot changes; only the display numbering moves. The goal is recomputed over the slots still held, and becomes "Match last time" if fewer slots are held than last time had rows |
| Change warm-up/drop → working | the row takes the lowest free slot only if every row above it is untouched; otherwise it is unscored and shows "not compared: added after you started" |
| Skip a set | excluded from totals; its position stays so later rows keep their partners |
| Substitute the exercise | work already completed stays recorded under the original identity with its coach layer intact; only the untouched rows move to the new identity, which gets its own plan from its own history, or "baseline". (Characterize what `applyExerciseSubstitution` does today with completed sets before changing it, and report the difference.) |
| Reorder an exercise | comparability re-evaluated; if it now fails and no set is completed, the goal becomes "Match last time"; once a set is completed the goal type is fixed for this workout |
| Apply add-weight | one override, with an id, covering every untouched row of the exercise (load + expected reps); Undo removes it from rows still untouched |
| Apply a back-off | one override, with an id, on the next untouched row; applying twice is a no-op; Undo is available only while that row is untouched |
| Mark exercise or session deload | goals and add-weight lines removed, notices suppressed, placeholders stay; the exposure leaves history |
| "Worse than usual" switched on | goals not yet started disappear; a goal with a completed set stays |
| Coach switched Off | untouched rows return to last time's load and reps in their slot (re-anchoring undone), except rows under an override he applied by tapping Apply, which stay; completed and typed rows are untouched; goals, lines and notices hide; records already written are kept; nothing new is computed until it is switched On |
| Reload, or the app is killed | re-derive from stored facts, frozen (P), overrides; the result must equal the pre-reload state byte for byte |
| Finish | in one atomic write with the workout: the prescription record (plan as issued, frozen (P), last-time rows copied in, overrides, notices shown, ratings) and the updated `coachState` |
| Edit a submitted workout | its stored prescription is not touched; statuses are recomputed from facts; an experiment's frozen reference never changes; an experiment whose window facts changed gets a note |
| Delete a workout, or re-import from Strong | statuses recomputed; an experiment whose starting workout is gone becomes *abandoned* |

### 3.4 Stored shapes (sketch; you finalise and version them)

- `session.coachingPrescription` contract `comprehensive-fitness-coach/2.0.0`: versions, `createdAt`, per exercise `{identity, comparable, notComparableReasons[], lastExposureId, lastRows[] (copied), params (frozen P), rows[] {slot, issued, shownAtCompletion}, goal {type, n, slots[]}, addWeight | null, overrides[], notices[] {id, type, setId, numbers, shownAt, action, rating}}`. The validator's inputs are the whole record: copied last-time rows, frozen params, slots, issued targets, the workout's set facts with completion ordinals, and overrides. It checks (a) structure and versions; (b) that the Start plan (issued targets and goal) recomputes from the copied rows and frozen params; (c) that each row's shown value at completion follows from the facts completed before it and the overrides then in force. Completed and typed rows are checked against their stored issued target, never re-derived. A mismatch quarantines the prescription, never the workout.
- `coachState` contract `comprehensive-fitness-coach-state/1.0.0`: per lift `{regimeStart, best, sinceProgress, status}` — **derived**, recomputed from facts on load, and the recomputed value wins; plus what cannot be derived and is therefore authoritative: `experiments[]` (id, lift, kind, startedAt, frozen reference, frozen pass test, window, outcome), `contextAnswers[]`, `noticeLog[]` with ratings, `dismissed[]`, `reviewLastAt`.
- Engine 1.x prescriptions: validated by the retained 1.x validator, kept, never replayed, migrated or deleted.
- Draft rows: each working row stores `slot` (or null), `issued {load, reps}` and applied override ids. These are facts, validated with the draft.
- Backup: new backup schema version that includes `coachState`. Importing an older backup yields an empty `coachState`. A backup file whose schema version is newer than the app is refused whole, with the reason shown. Inside a readable backup, a coach record whose own contract version is unknown (older engine, or newer) is kept untouched through load, export and restore, and is not acted on.

### 3.5 Frozen parameter table

Frozen as of this handoff. A change before M2's unseen replay is an amendment you report with its reason; after that replay there are none without a new parameter version through plan §5.

| Parameter | Value | Kind |
| --- | --- | --- |
| Regime break | set-1 load > 20%, or set-1 reps ≥ 5 with load ≥ 10% | A |
| Break | deload week, or ≥ 7 days without training | A |
| Return exposure | first exposure of a lift after a break or after > 21 days without it | A |
| Comparable: age / order / routine-day fallback | ≤ 14 days / ≤ 1 place later / same-day exposure ≤ 21 days old | A |
| `carryDelta` | median over the lift's last 20 same-bucket load changes; buckets ≤ 5%, 5-10%, 10-20%, up and down separately; < 5 samples → pooled last 200 for the resistance type; none → Epley | P |
| `relativeDrop` | median over the last 10 comparable exposures at the same load; fallback pooled | P |
| `raiseReps` | median set-1 reps on the exposure before each of the lift's last 10 raises; < 3 raises → top of the set-1 band | P |
| Set-1 band | 20th-80th percentile of set-1 reps over the regime's last 12 exposures; < 4 → template range | P |
| Notice band | see §3.1 | P |
| Add-weight step limit | ≤ 10% of the load | A |
| "Once per load" | one line per unbroken run of exposures at that load; leaving the load and coming back starts a new run | A |
| Re-anchoring | half the deviation, cap ±3, halves up | A |
| Back-off proposal | at most 15% below the row's load | A |
| Off day | ≥ 2 comparable exercises and ≥ half of those finished, each below expected total | A |
| Status | Progressing < 3, Holding 3-5, Stalled ≥ 6 exposures since a progress event | A |
| Context check | set 1 down by max(2 reps, 20%) vs the median of the last 3 comparable exposures, twice running | A |
| Experiment window / abandon | 4 exposures (6 for sets) / 8 weeks | A |
| Volume ratios | add ≥ 70%, drop < 50% of set-1 reps, same load, 3 exposures | A |
| Light-week reminder | 10 weeks since the last break; never within 21 days after one | A |
| Recovery week | Declining on ≥ 2 lifts in different sessions within 14 days, or 2 off-days within 10 days | A |
| Budget | 1 set notice per exercise, 1 session notice, 3 on home, 2 new experiments a week, 1 open experiment per lift | A |
| Ladder reordering | after 3 outcomes of a kind on a lift | A |
| Rating steps (only toward firing less, one step per 8 ratings under 50% useful) | notice band width 3 → 3.5 → 4; off-day ≥ 2 → ≥ 3 exercises; context check 2 → 3 exposures running; Stalled 6 → 7 → 8; light-week +2 weeks per step up to 17; or switch the notice type off | A |

## 4. Milestones

Each milestone ends with: tests green (`npm test` from PowerShell, plus the Playwright specs you touched, run outside any sandbox), docs updated, and the report in §5. Acceptance by Erik is separate from "implemented locally".

### M0 — Safety (no visible change)
1. Ask Erik for: a backup exported from his phone as it is now, and a fresh Strong CSV export. Keep both under `personal_fitness_data/raw/` and nowhere else. While you wait, steps 4 and 6 and the synthetic-fixture halves of steps 3 and 5 can proceed; the real-data comparisons cannot be substituted.
2. Restore proof: import his backup into a clean browser profile of the build his phone runs (confirm which build that is; production was deployed from `413ef7b` on 2026-11-12, unverified on the device) and compare session, exercise and set counts and a content digest with the file.
3. Migration rehearsal on that data: identity stamping (every exercise and template exercise gets a stored `performanceExerciseId`; named variants stay separate), the new backup version, an empty `coachState`. Compare identities, units, roles and every submitted workout before and after; then the same with a write interrupted midway and run twice (idempotence). Rollback is proven by loading the pre-migration snapshot in the previous build and getting a working app with the same counts and digest.
4. Fix date-only ordering and the same-day tie-break, with tests east and west of UTC.
5. Strong re-import as reconciliation (plan §3): match on Strong's start date-time; identical → skip; different → update in place keeping stored ids, unless the stored workout was edited in the app (skip the incoming copy and list it); same start time with a different name, or any uncertain match → ask him; never delete a stored workout because the file lacks it; preview, then apply atomically. Matrix cases on a copy of his data: missing workout, renamed workout, corrected workout, app-edited workout, and every id referenced by a stored coach record still resolving afterwards.
6. Draft D-031 (plan §7) as *Proposed* in `docs/redesign/DECISION_LOG.md`.
**Done when** the restore and migration matrix passes on his real export and he has the report.

### M1 — The logger he would switch to
1. Extract the commands in §2's table into ES modules that take state as an argument, behind the existing UI, with characterization tests written first against current behaviour (atomic validation, history-edit authorisation, provenance, timer ordering, draft persistence).
2. Prototype first: static, clickable, phone-sized, new visual system (tokens, type scale, light and dark, system fonts; original, not derived from the old palette or from Strong's skin). Layout and home are decided (§0): one scroll of all exercises with the plate strip, and coach plan first. The prototype exists so he can judge the visual system and the feel of set entry on his phone; cover home, Start, an open workout with the minimised bar, Finish, History and one lift page, in light and dark. Do not port logic before he approves it.
3. Build the chosen UI on the commands: four tabs, minimisable workout sheet, the set table, "+ Add set" under each table, swipe to delete, exercise picker with search and create, substitute and reorder, set types, notes that carry over, supersets, rest timer bar with lock-screen alert, start empty or from a template, template editor as the same table (rep band, rest, load step, equipment tag), Finish summary (duration, sets, volume, PRs; no letter grade) with the update-template prompt, History cards with edit and delete, Exercises library with chart and records, Settings (units, equipment, timer, export as a file, import, clear data). Placeholders are last time's numbers; no coach yet.
4. Service worker: generate the precache list from the module graph; a test fails if an imported module is not cached; an update still waits for an open workout.
**Done when** he logs a complete real workout on his phone, restores a backup, and says he would use it instead of Strong. Deferred: calendar, volume charts, Measure, push check-ins.

### M2 — Engine 2.0 and the replay gates
1. `coach-engine` 2.0 (plan §2.1-2.4, 2.9; this file §3) as a pure module with the worked examples and the event table as tests, plus a determinism test (shuffle arrival order of the same facts → identical output).
2. Adapter: history from all submitted workouts including Strong imports; plan at Start; re-derivation on every event; atomic store at Finish; engine failure isolated per exercise.
3. Replay through the adapter, not a separate script: chronological, no leakage (truncating history at any point reproduces earlier output exactly). Report G1-G3, the engine part of G4 (set notices and off-day) and coverage on 2025-06 → 2026-07-07 (the tuned window) and, separately and only once the rules are frozen, on the fresh export after 2026-07-07 (unseen). Every figure quoted in the plan came from an earlier variant of the rules, so yours replace them: also recompute the stall counts and the after-stall outcomes (plan F7) under the progress-event definition, report added sets as their own group, and report re-anchoring with and without the ±3 cap. If G3 fails, re-anchoring ships off and rows keep their expected reps.
4. Hand §3.5, as implemented, with the replay report to an independent reviewer. The tuned and unseen periods are reported side by side, never only pooled.
**Done when** Stage A's conditions in plan §5 are met (G1 and G2; G3 decides re-anchoring only), or a failed gate is reported.

### M3 — Coach in the workout
Stage A visible (goal line, add-weight line with the plate strip, expected reps on his own load change, re-anchoring if G3 passed, "experimental" label, Off switch); every add-weight line's issue, acceptance and result stored; Finish shows "Next time". Stage B per plan §5: G4 rates on replay first; then set and off-day notices computed silently for his first 6 workouts as an integration check (each fired notice checked by hand against its numbers; none on a return, deload or non-comparable exposure; zero notices is a pass); then shown, each with "useful / not useful".

### M4 — Monitor
`coach-monitor` (plan §2.5-2.7): statuses, context check, experiments with frozen references, volume review, light-week reminder, recovery-week suggestion, notice order and budget, home board, 4-weekly review. Experiments are reviewed only at the end of their window. Ratings may only switch a notice type off or move its threshold one pre-declared step toward firing less; anything else is a new parameter version through plan §5. Silent until Stage C's conditions are met (deterministic whole-history replay through the shipped monitor, G4 monitor rates, Stage B open, 12 workouts logged in the app).

### M5 — Removal
Everything under "What goes" in plan §1, each removal with the proof that stored data still loads and that every backup version importable today still imports. Decoders for old backup files, and the part of `prescription-engine.js` that validates their snapshots, stay as an import-only module (Erik's decision, §0). Archive superseded docs. Update `CLAUDE.md` (it still lists a `build:app-evidence` script that does not exist).

### M6 — Optional push check-in
Only if Erik asks: a second push kind with a content-free body, scheduled by the phone at Finish; no workout-derived text reaches the server (D-027).

## 5. Reporting (every milestone)

1. What changed, by file, and which plan sections it implements.
2. Tests: the commands you ran and their output; say which tests were not run and why. State separately what is guaranteed by structure and what is guaranteed by a test that fails without the change.
3. Every reading you chose where the plan was silent, with the test that pins it.
4. Gates: measured value, denominator, pass or fail, for each window.
5. Docs updated, or reviewed and unchanged with the reason.
6. What is not verified: his phone, lock-screen alerts, hosted behaviour, anything needing his hands.
7. Removals: each deleted test and the code it pinned.

## Appendix — council record

Draft v0 was replay-tested and failed 5 of 10 gates; v1 passed all gates but was silent on 52% of exposures. Astra (GPT-6 Astra, read-only, three rounds on one thread) then reviewed: round 1 and round 2 "revise and resubmit", round 3 "accept with changes". Its acceptance covers the direction, "not its implementation or release".

| # | Objection (round) | Outcome | Where it is answered |
| --- | --- | --- | --- |
| 1 | No recoverable migration protocol (1) | Withdrawn on condition: the matrix passes on the real export before migration | plan §4; M0 |
| 2 | Backup contract drops new coach state (1) | Withdrawn on condition: archived and unknown records survive load, export, restore | plan §3; §3.4 |
| 3 | Measurements do not validate the rules (1) | Withdrawn on condition: the frozen rules pass on unseen data | plan §5; rule 5a; M2 |
| 4 | Set-count comparison backwards (1) | Withdrawn; fewer sets → Match | plan §2.1-2.2; examples 4, 5 |
| 5 | A "best" succeeds by construction; early success closes experiments (1, 2) | Withdrawn | plan §2.1, 2.6; examples 9, 13, 14 |
| 6 | No gate before first display (1) | Withdrawn on condition: Stage A gates, experimental label; Claude's defence of no in-app shadow accepted | plan §5 |
| 7 | Deload confuses schedule, intent and need (1, 2) | Withdrawn; dissent recorded | plan §2.5-2.6, 2.10 |
| 8 | Volume buried in the ladder (1) | Withdrawn on condition: retention and same-load ratios; no per-muscle model accepted | plan §2.6; example 15 |
| 9 | Comparisons break in ordinary gym conditions; add-weight after a break (1, 2) | Withdrawn | plan §2.1, 2.3; examples 10a, 11a |
| 10 | Dropping suspension removes a correctness boundary (1, 2) | Withdrawn on condition: corrections, Undo and substitution preserve frozen targets; stateless derivation accepted | plan §2.9; §3.3; examples 5a, 14a |
| 11 | Rules not executable; two re-anchoring answers (1, 2) | Withdrawn | §3.1, 3.2, 3.5 |
| 12 | Calibration loop absent or self-referential (1) | Withdrawn on condition: rating and ladder changes are bounded and versioned | plan §2.7; §3.5 |
| 13 | Port and offline boundary understated (1) | Withdrawn on condition: characterization and offline-update tests travel with extraction | plan §3; M1 |
| 14 | Unresolved UI decisions (1) | Withdrawn; since decided by Erik | plan §8; §0 |
| N1 | Replacement import can delete or duplicate history (2) | Withdrawn on condition: the reconciliation matrix passes | plan §3, §4; M0.5 |
| N2 | Raw rep comparison penalises a successful raise (2) | Withdrawn | plan §2.1, 2.4, 2.6; example 5b |
| N3 | Six workouts cannot pass a rate gate (2) | Withdrawn | plan §5 |
| H1-H10 | Ten handoff defects (3): wrong example 9, fractional reps, frozen targets under correction/Undo/substitution, Off versus Apply, validator inputs, what "5A unchanged" keeps, outcome partition and the Declining exception, Stage A versus G3 and stale "four weeks", backup compatibility, freezing parameters before the holdout | Corrected in this file | §1.5-5a, §3.1-3.5, M2, M5 |

Standing dissent is quoted in plan §9.
