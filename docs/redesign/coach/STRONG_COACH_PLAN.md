# Strong + Coach plan

**Status:** ACCEPTED — owner answered the §8 decisions on 2026-11-20 and accepted D-031 (§7) on 2026-12-04. Implementation is in progress by milestone; see `docs/ROADMAP.md`.
**Date:** 2026-11-19
**Author:** Claude (orchestrator). Tested by replay on the owner's history; reviewed in council by Astra (GPT-6 Astra), rounds recorded in §9.
**Implementation handoff:** [`../prompts/OPUS_STRONG_COACH_HANDOFF.md`](../prompts/OPUS_STRONG_COACH_HANDOFF.md)

## The brief

Erik, 2026-11-19: an app that "works like the application Strong, but includes dynamic coaching to steer me in the gym. The app should notify me when I am underperforming, should provide suggestions on load and volume per exercise, and should notify me when it's time to deload or time to increase work, and if I'm not progressing as I should, calibrate to get me on track." And: "you can remove ANYTHING on the old app if it doesn't serve our purposes any longer. If the UI design on the new app is anchored in any way to the old app, then you need to defend why you kept the old design."

One user, iPhone home-screen PWA, workout data on the device only.

## 0. What the plan is built on

Numbers are aggregates from his Strong history (849 sessions, 2021-08-19 to 2026-07-07), computed locally. "Now" means 2025-06 onward.

| # | Finding | Consequence |
| --- | --- | --- |
| F1 | He logs in Strong, not in this app. The coach built so far (engine 1.1.0) is hidden behind a gate and counts only sessions that already carry a coach prescription, so none of his history feeds it. | Replacing Strong on the gym floor comes first, and Strong history must count as evidence. |
| F2 | Engine 1.x's "+1 rep" double progression misses its own targets 37% of the time against 12% for "repeat last time"; 84% of the excess is the +1 rule on sets 2-4. | Per-set +1 targets are removed. |
| F3 | He progresses by load, in runs (38% chance of another raise right after a raise). A rep gained last time predicts nothing. The next load step is over 10% of the working load on 41% of exposures. | Load suggestions follow his pattern and only fire when the step is small enough to survive. |
| F4 | Sets 2+ repeat last time's reps at that position 90% of the time. A whole-exercise goal, "one more total rep than last time", is met 64-66% when last time is comparable. A +1 ask on set 1 alone is met 41% now. | Placeholders are last time's numbers; the ask is one exercise-level goal. |
| F5 | The first exposures after a break, or of a lift rotated back in, produce about half of all "below last time" signals. | Restarts are handled before anything is called underperformance. |
| F6 | None of the performance signatures tested predicted the light weeks he took (those weeks are inferred from the log, not marked). Each decline-based trigger tried fired 9-12 times a year, never before one of them, and the dip cleared unaided. His own spacing is 8 / 13 / 17 weeks. | The app does not claim to detect when he needs a deload. It can remind him on his own cadence and flag rare multi-lift decline. This is said plainly. |
| F7 | A lift goes 6 exposures without a best about 0.6 times per lift per year. After such stalls, raising load was followed by a best within 4 exposures in 5 of 7 cases, doing nothing in 5 of 13, adding a set in 1 of 10. Small numbers, observational, and counted under an earlier definition of "best"; M2 recomputes them under §2.1's progress event. | "Off track" is 6 exposures without progress; the first remedy is a load push where the step allows it. |
| F8 | RPE is flat at 8 now; it separates nothing except the extremes. | RPE is recorded, and used only at the extremes. |
| F9 | Literature: rep and load progression are equivalent for hypertrophy; no study validates a plateau definition or an order of fixes; the only deload trial found no benefit from a planned week off; adding sets to a plateaued trained lifter is weakly supported; HRV-guided lifting showed no benefit. | Every rule is labelled by where it comes from. The coach reports performance, not muscle growth. |
| F10 | History can validate predictions (goals, expected reps, how often a notice fires). It cannot validate advice he never followed. | Prediction rules are gated by replay on data the rules have not seen; interventions run as recorded experiments. |
| F11 | The value in the codebase sits in six pure modules; the UI layer (nine global scripts, whole-page re-render, 1,169 assertions against source text) is what is wrong and what resists change. | New front end on the existing data, reached by extracting commands first. |

## 1. Product

Strong's structure. Four tabs: **Coach** (home) | **History** | **Start** (centre) | **Exercises**. Settings is a gear on the home tab.

- **Home:** the next workout with the coach's plan for it (per exercise: load x reps x sets, one line when it differs from last time) and Start/Resume as the primary action; up to three notices, each with its numbers and Apply / Not now; from M4, the lift board (Progressing / Holding / Stalled / Declining).
- **Start:** "Start empty workout", template grid. The template editor is the logger's table with rep band, rest and load step per exercise.
- **Workout:** a sheet that minimises to a bar above the tabs. Per exercise: name, coach goal line, `SET | PREVIOUS | LB | REPS | RPE | ✓`, "+ Add set" under the table, swipe to delete, tap the set number for warm-up / drop / failure. Targets are placeholders; ✓ on an empty field accepts them. Rest timer bar with lock-screen alert. Exercise picker with search and "create exercise". Supersets, notes that carry to next time.
- **Finish:** duration, sets, volume, PRs; "Next time" per lift; "Update the template?" when the workout differed from it.
- **History:** workout cards (date, duration, volume, PRs, best set per exercise), edit, delete. Calendar comes later.
- **Exercises:** searchable library; per lift: coach status with its evidence, e1RM chart, records, history.
- **Visual system:** designed new — tokens, type scale, light and dark, system fonts. Nothing visual is carried from the old app.

### What is kept from the old app, and why

| Kept | Defense |
| --- | --- |
| The set table with Previous, tap-to-accept, per-field provenance, RPE never prefilled | It is Strong's table. Provenance separates an accepted target from a typed result, which makes "below the target" measurable from the first workout. |
| Plate arithmetic and the equipment drawing (`loaded-bar.js`) | It turns "add weight" into which plates go on. He chose it on 2026-11-01 for that job. It appears as a plate strip on the exercise being worked and on add-weight lines (§8.1); the full-screen focus mode goes. |
| Rest timer, completion controller, Web Push path | Strong behaviour; the iOS handling was learned on his phone. |
| Deload marks, injury skip, one-tap "worse than usual" | Each is a coach input that costs one tap. |
| PR detection, history editing, backup and restore, Strong CSV import | Logger essentials, and the only recovery path with no cloud copy. |
| Storage contract: same origin, the IndexedDB record, backup format | His history has to survive. |

### What goes

The two-tab shell; hiding navigation during a workout; the Loaded Bar full-screen focus mode (§8.1); the workout letter grade (stored grades stay readable); the rolling hypertrophy score; the exception arbitration engine, pain/illness advisory card and readiness sheet; the reconcile strip; "Next mathematical target"; contract-language copy on screen; the fixed light theme; the engine 1.x progression rules, deterioration episodes and added-set state; the open-ended activation gate (replaced by §5); silent mid-session suspension (replaced by §2.9); `prescription-engine.js` after identity stamping; `research_database/` tooling; pipeline analytics (the Strong normaliser stays for replay); Capacitor wrappers and `www/`; `api/sync/*`; decoders for old on-device state after a one-time upgrade and export (decoders for old backup files stay, §8.9).

## 2. Coach rules (contract `comprehensive-fitness-coach/2.0.0`)

**(P)** = a personal parameter computed from his history at Start and frozen into the stored prescription. **(A)** = a starting value fixed by the replay gates. Source tags: [data] his history, [lit] literature, [conv] coaching convention.

### 2.1 Terms

- **Exposure:** one exercise in one submitted workout, non-deload working sets only. Strong-imported workouts count. **Position** = order among working sets.
- **Identity for comparison:** exercise identity + resistance type + equipment tag (optional per-exercise label, e.g. which machine; substitution already creates a separate identity).
- **Last time:** the most recent exposure with the same identity. When the lift appears on more than one routine day, the most recent exposure on today's routine day if it is at most 21 days old.
- **Regime:** ends when set-1 load moves more than 20%, or set-1 reps move 5 or more with load moving 10% or more. Set count never ends a regime. Nothing is compared across a regime boundary. The first exposure of a regime is a baseline.
- **Break:** a deload week or a gap of 7 or more days in all training. **Return exposure:** a lift's first exposure after a break, or after more than 21 days without that lift.
- **Comparable:** last time exists in the regime, is at most 14 days old, today is not a return exposure, the equipment tag matches, the exercise is no more than 1 place later in the session than last time (A), superset status matches, and the session is not marked "different gym".
- **Slots:** at Start each planned working row is paired with one of last time's rows (its slot), by position. A row keeps its slot for the whole workout whatever is added, deleted or retyped around it; display numbering is separate. A row with no partner (an added set, or a first exposure) is unscored. Totals and goals use slotted rows only, so adding or dropping a set neither creates nor destroys progress.
- **Expected reps of a row:** last time's reps in its slot, carried to the load actually on the row when that differs (see `carry`). "Below", "down" and "total" always compare with expected reps, never with raw reps at a different load.
- **Expected reps after a load change** (`carry`, (P)): last reps at that position + his median rep change for a step of that size on this lift (pooled across lifts when the lift has fewer than 5 such steps; Epley only when there is no step history at all). Clamped to at least 1.
- **Beats:** set (L, r) beats set (L0, r0) when L ≥ L0, r is at least the carry-expected reps of (L0, r0) at load L, r is at least the bottom of his set-1 rep band when L > L0, and either L > L0 or r > r0.
- **Progress event:** each regime keeps one **best** set 1, starting as the set 1 of its first exposure. A later set 1, not on a return exposure, that beats the current best is a progress event and becomes the new best. So a heavier load with collapsed reps is not progress, a rep gained after such a collapse is not progress until it catches up with the old best, and a lower load never is.
- **RPE** drives exactly two things: typed RPE 10 on last time's set 1 blocks an add-weight line; typed RPE of 7 or less on a set stops that set raising a below notice.

### 2.2 Plan at Start, per exercise

| Situation | Placeholders | Goal line |
| --- | --- | --- |
| Comparable, same load, at least as many sets planned as last time | last time's load and reps in each slot | "Beat last time: N total reps" where N = last total over slotted rows + 1 |
| Comparable but fewer sets planned than last time | last time's load and reps | "Match last time" (measured: with fewer sets the Beat goal is met only 34%) |
| Not comparable (return, stale, context changed) | last time's load and reps | "Match last time" |
| He changes the load himself (typed, any size inside the regime) | reps re-derived by `carry` as soon as the load is typed | "At 205: about 7 reps on set 1" |
| First exposure or new regime | none (Previous still shows) | "New range: logging a baseline" |
| Deload-marked or "worse than usual" | last time's load and reps | none; no add-weight line |

Added sets with no last-time row take the previous position's reps times his relative drop for that position (P).

Sets: the template's count, plus or minus an open volume experiment (§2.6). The plan always states the count.

### 2.3 Add weight [data]

A line on the exercise ("Add weight: 185 → 195, +5 a side") with Apply; not a notice. Shown when all hold: today is comparable (so never on a return exposure, a stale comparison or changed equipment); the next step on his equipment is at most 10% of the load; last time's set-1 RPE was not 10; no line has been shown yet during the current unbroken run of exposures at this load; and either (R1) last time was itself a raise that kept set-1 reps within 1 of the exposure before it, or (R2) last time's set 1 reached `raiseReps` (P: median set-1 reps on the exposures just before his own raises on this lift; fallback the top of his set-1 band) for the first time at this load. After Apply, placeholders become carry-expected reps and the goal is "Hold the new weight: R reps on set 1", R = carry-expected reps − 1, never below 1.

Lifts whose next step is over 10% get no line. The ask stays on reps, and the lift page shows the rep count at which the jump is survivable (carry-expected set 1 at or above the bottom of his band) and points to the equipment setting for a smaller step. Bodyweight and assisted lifts are reps-only.

Measured on his history under two nearby variants of this rule, not this exact text: 1.6 lines a week with 50% matching a raise he made within one exposure, or 2.0 a week at 44% with the looser return rule; either way they anticipate about a third of his raises. It is an assist, not the driver. A line he follows is an intervention, so every line's issue, acceptance and result are stored and shown in the 4-weekly review.

### 2.4 During the workout

- **Re-anchoring:** when a completed set differs from its expected reps, the next untouched slotted row moves by half that difference: shown(k) = round(expected(k) + ½ × (actual(k−1) − expected(k−1))), halves rounding up, moved at most 3 reps either way. "Expected" is always the row's own expected reps (§2.1), never an already re-anchored number. A value above his band asks "Check this entry" and moves nothing until confirmed. The uncapped rule measured 89.6% within ±1 rep against 83.0% for last-time alone, with mean error level (1.07 against 1.08); the cap is unmeasured. Re-anchoring ships only if G3 passes on unseen data; otherwise rows keep their expected reps.
- **Underperforming, set:** the existing band test (a set outside his own normal for that lift and position; about 1 exposure in 100). The notice shows the numbers, proposes a lighter load for the next set (at most 15% down) or "treat the rest as optional", with Apply and Undo.
- **Underperforming, session ("off day"):** judged as each exercise finishes, over comparable exercises only: at least 2, and at least half of those finished, each with fewer total reps than expected over slotted rows (A). A load raise that lands on its expected reps is therefore not "down". A nearby variant (two comparable lifts down, same load) measured 2.1% of sessions; this exact rule is measured in M2. Text: "Off day. For the rest of the session match last time; the last set of each exercise is optional." No deload is suggested from one session.

### 2.5 Lift status (at Finish and on open)

Inside the current regime, counting only non-return, non-deload exposures:

- **Progressing:** fewer than 3 exposures since the last progress event.
- **Holding:** 3 to 5. Holding is normal and is never shown as a failure.
- **Stalled:** 6 or more (A) [data: his 75th percentile].
- **Context check:** set 1 at the same load is down by the larger of 2 reps or 20% against the median of the last 3 comparable exposures (after a break, of post-break exposures once 2 exist), in 2 comparable exposures running. The coach asks one question — "Bench has been 2+ reps under your recent level twice. What's going on?" — with four answers: *On purpose* (re-baseline, silent), *Something changed* (order, equipment, rest, time; those exposures stop counting, silent), *Not sure* (ask again only if it happens a third time), *It's getting harder* (the lift becomes **Declining**).

### 2.6 Program decisions

Each is an **experiment**: its reference (best set 1 of the last 6 exposures) and its pass test are frozen when it starts, and it is reviewed only at the end of its window: 4 comparable exposures (6 for a set change). An early progress event changes the lift's status on the board but closes nothing. Outcomes, decided once at review: *worse* when the window's last exposure is below the reference (more than one rep under the reference carried to that load); otherwise *worked* when the window held a progress event against the frozen reference; otherwise *no change*. *Abandoned* when he reverts the change, the window is not completed within 8 weeks, or its starting workout is deleted. A change of rep band records "new baseline", never "worked"; it is judged later, on whether the new regime produces a progress event within 6 exposures after its first.

| Notice | Trigger | What Apply does | Source |
| --- | --- | --- | --- |
| Stalled: push the load | Stalled, step ≤ 10%, RPE not 10 | next load step; expect about one rep fewer | [data, 5 of 7] |
| Stalled: rep push | Stalled, coarse step or the load push did not work | goal "+1 on set 1" for 4 exposures; the jump is proposed afterwards only if set 1 reached the survivable rep count of §2.3, otherwise the next rung is offered | [conv] |
| Stalled: change the rep band | the two above did not work | heavier/fewer or lighter/more; new regime | [conv] |
| Stalled: try a close variation | band change produced no progress event | suggestion only | [conv] |
| Volume: add a set | at the 4-weekly review: Holding or Stalled; over the last 3 exposures the last set kept at least 70% (A) of set-1 reps, counted only when every working set used the same load (lifts run as top set and back-offs are held, not judged by this ratio); not Declining; no other add-set experiment on that routine day; no open deload suggestion | +1 set on that lift for 6 exposures. If it *worked*, the coach asks "Make 4 sets the template?"; his yes edits the template (his edit, not the coach's), anything else returns to the template's count | [lit: weak] [data: 1 of 10] |
| Volume: drop a set | last set under 50% (A) of set-1 reps at the same load in 3 exposures running, or Declining, or an add-set experiment that did not work | −1 set (minimum 1) for 6 exposures, then the same template question | [conv] |
| Declining | he answered "It's getting harder" | a temporary adjustment, not an experiment: one set fewer for 2 exposures with goal Match, after which the count returns by itself. If set 1 is still below the reference then, the Stalled ladder opens at "change the rep band" | [conv] |
| Light-week reminder | weeks since his last break reaches his own spacing (default 10 (A); his 8/13/17). Never within 21 days after a break. | "10 weeks since a lighter week. Your own spacing has been 8-17. Optional: research has not shown planned deloads help." Apply marks the next week as deload: about half the sets, same loads, stop 3-4 reps short | [his habit]; [lit: unproven] |
| Recovery week (experimental) | Declining on 2 or more lifts that are trained in different sessions, within 14 days; or 2 off-days within 10 days | same week as above; the notice says this is a guess from two signals, not a detected need | [conv] |
| Back on track | a Stalled or Declining lift produces a progress event | status changes on the board; the open experiment still runs to its review | - |

**Order and budget.** In a workout: one set notice per exercise, one session notice. On home: at most three notices, most severe first (Recovery week, Declining, Stalled, Volume, Light-week reminder). At most 2 new experiments a week, longest stall first; the rest wait and are listed as waiting. One open experiment per lift.

### 2.7 Calibration ("get me on track")

1. Personal parameters (`carry`, bands, `raiseReps`, relative drop) are recomputed from rolling history at every Start.
2. Experiments record outcomes; once a lift has 3 or more outcomes of a kind, the ladder for that lift starts with what has worked for him. Reordering is the only thing outcomes change.
3. A 4-weekly review on home: each lift's status, experiments open and closed, add-weight lines issued, taken and how they went, volume review, and what the coach changed.
4. Every notice has "useful / not useful". A notice type under 50% useful over at least 8 ratings is switched off, or its threshold moved one pre-declared step toward firing less. Ratings never loosen a rule. Any other change to a rule or number is a new parameter version that goes back through §5.

An adaptive ask level (softer or harder goals by recent hit rate) was tested and removed: per lift he completes about one goal every three weeks, too few to steer by.

### 2.8 Delivery

In the app: inline in the workout, on Finish, on home. A closed-app push ("Coach check-in ready", carrying no workout content, scheduled by the phone at Finish for the next training morning) is opt-in and last.

### 2.9 Changes during a workout

The in-workout coach keeps no running state. Placeholders, goals and notices are derived each time from: last time's rows, the frozen (P) values, today's facts in completion order, and applied overrides. So editing a set, un-completing it, reloading, or completing out of order all give the same answer as if it had been entered that way first. What is stored during the workout is small and factual: each row's slot, the target it was issued, and what he did. The handoff carries the full table; the rules: a completed or retyped row keeps its slot and its issued target for good; deleting a row or changing its type frees that row's slot and renumbers the display only, so work already done is never re-compared against a different row; a row whose slot cannot be kept becomes unscored and says so; a substitution starts a fresh plan for the new identity; reordering re-evaluates comparability; Apply writes one override with an id (a back-off covers the next untouched row; add-weight covers every untouched row of the exercise), Undo removes it from rows still untouched, and a row completed under an override keeps that target for good even if the set that prompted it is later corrected; switching the coach Off returns untouched rows to last time's numbers except where he tapped Apply; a deload mark removes goals and keeps placeholders. Where no last-time row exists after a change, that exercise shows "baseline" and says why. Coach failure never blocks logging or saving.

### 2.10 What the app says about itself

It reports performance, not muscle growth. "Stalled" is shown as the observation it is ("no new best in 6 sessions"), not as a failure. It does not claim to know when a deload is needed. Recovery data is display-only. Every notice shows its numbers and its source tag.

## 3. Architecture

- **Route:** extract the workout commands (start, set and exercise mutators, finish, history edit, import) from the global scripts into modules behind the existing UI, with characterization tests; then build the new views on those commands (native ES modules; Preact + htm vendored, no build step, as the candidate renderer); then delete the old views.
- **Unchanged modules:** `loaded-bar.js`, `rest-completion-controller.js`, `api/push/*`, the persistence layer.
- **Coach:** new pure `coach-engine` 2.0 (§2.1-2.4, 2.9) and pure `coach-monitor` (§2.5-2.7). Validators for engine 1.x prescriptions stay, so stored records remain valid and are never rewritten.
- **Stored contracts, all versioned and validated:** `coachingPrescription` 2.0 per session; one `coachState` record (statuses, experiments, notice history, context answers); both added to the backup contract (a new backup version), the draft contract and the import allow-lists. Round-trip tests: new app exports and restores its own backup losslessly; new app imports every older backup version; archived engine 1.x prescriptions and records of an unknown newer version survive load, export and restore untouched and are not acted on. An older build is not expected to read a newer backup.
- **Service worker:** the precache list is generated from the module graph and a test fails when an imported module is not cached; update still waits for an open workout.
- **Strong re-import is a reconciliation, never a replacement.** Incoming workouts are matched to stored ones by Strong's start date-time. Matched and identical: skipped. Matched and different: updated in place, keeping the stored ids, unless the stored workout was edited in this app, in which case the incoming copy is skipped and listed. Same start time under a different name, or any other uncertain match: shown to him to decide. A stored workout missing from the new file is never deleted. New workouts are added. The whole import applies atomically after a preview.

## 4. Data safety (M0, before any other change reaches the phone)

1. Export a backup from the phone as it is now; keep the file, the active draft and any conflicting local copy untouched and off the device.
2. Prove the export restores: import it into a clean profile of the same build and compare counts and a content digest.
3. Rehearse every migration (identity stamping, backup version, `coachState`) on that export: identities, units, roles and every submitted workout byte-compared before and after; interrupted-write and re-run (idempotence) cases; rollback means the previous build plus the pre-migration snapshot restore to a working app.
4. Same origin and manifest scope; no reinstall.
5. Fix date-only ordering (local dates ordered as UTC midnight; same-day sessions ordered by id).
6. A fresh Strong export, reconciled on a copy first, with these cases in the matrix: a workout missing from the file, a renamed workout, a corrected workout, a workout edited in the app, and ids referenced by stored coach records staying valid.

## 5. Showing the coach (replaces the open-ended gate)

Rules are frozen before the unseen data is opened. The unseen data is his Strong log after 2026-07-07 (a fresh export). Replay runs through the shipped engine and adapter, not a separate script.

| Stage | What becomes visible | Before it is shown |
| --- | --- | --- |
| A | placeholders, goal lines, add-weight lines, expected reps after his own load change; re-anchoring only if G3 passes | D-031 accepted; G1 and G2 pass on unseen data (G3 gates re-anchoring alone); mutation and reload tests pass; an independent review of the frozen parameter table; an "experimental" label and a working Off switch |
| B | set and off-day notices | G4's rates pass on replay (tuned window and unseen export together, at least 1,000 exposures). Then an integration check, not a rate test: notices are computed silently for his first 6 workouts in the app; each one that fires is checked by hand against its numbers, and none may fire on a return, deload or non-comparable exposure. No notices in 6 workouts is a pass. |
| C | status board, Stalled ladder, context check, volume review, light-week reminder | the monitor replayed over his whole history through the shipped code gives the same statuses on every run and passes G4's monitor rates; Stage B is open; at least 12 workouts are logged in the app, so comparisons rest on app-native records |

Gates (means over the window, with the stated caps). The figures quoted in §0 and §2 come from earlier variants of these rules; only M2's replay of the frozen rules counts.
- **G1** "Beat last time" met 55-75%; slotted placeholders on sets 2+ met at least 85%. Added sets are reported as their own group (80% in the last replay) and are not gated.
- **G2** add-weight lines: at least 40% match a raise within one exposure; mean at most 3 a week and no week above 6; set 1 reaches R after a step at least 75%.
- **G3** re-anchoring: share within ±1 rep at least 3 points better than last-time alone, mean error not worse.
- **G4** set notices 0.5-3% of exposures; off-day at most 3% of sessions (both measured in M2); Stalled at most 1 per lift per year; context checks at most 1 per lift per year; no light-week reminder within 21 days after a break (measured in M4, when the monitor exists). The tuned and unseen periods are shown separately; a clearly worse unseen period holds the stage even when the pooled figure passes.
- **G5** live: the "useful / not useful" ratings and experiment outcomes of §2.7.
- **Coverage** (reported, not a gate): the share of exposures where the coach says something beyond "match last time". A nearby variant measured 65%; the comparability rules added since (equipment, order, supersets, fewer sets) will lower it. Under 55% is put to Erik as a finding, since a coach that rarely speaks does not meet the brief, but frequency is not a reason to ship.

A gate that fails stops that stage and is reported; thresholds are not retuned on the unseen data. These values are policy assumptions, not validated thresholds, until then: the one-place order tolerance, the 21-day routine-day fallback, the five-step minimum for `carry`, RPE ≤ 7 suppression, the three-exposure windows, the 70% and 50% set ratios, the 6-workout and 12-workout checks, three outcomes for ladder reordering, eight ratings, and the weekly cap on add-weight lines.

## 6. Milestones

| | Contents | Done when |
| --- | --- | --- |
| M0 | §4; D-031 drafted for the owner; docs for each later milestone updated in that milestone | restore and migration matrix pass on his real export |
| M1 | command extraction with characterization tests; clickable prototype of the new UI in the chosen layout (§8) for his approval of the visual system; then the logger at the switching checklist: import, templates and empty start, Previous, fast entry, add set, picker and custom exercises, substitute and reorder, set types, notes, supersets, rest timer with lock-screen alert, recovery after interruption, history edit, export and restore, update-template prompt | he logs a full real workout in it on his phone and prefers it to Strong |
| M2 | engine 2.0; replay through the live path; G1-G3 on unseen data; parameter review | Stage A conditions met |
| M3 | Stage A visible; Finish with "Next time"; Stage B silent, then visible | G4 review |
| M4 | monitor, experiments, home board, 4-weekly review, monitor part of G4, Stage C | Stage C conditions met |
| M5 | removal sweep (§1 "What goes"), old-view deletion, doc archive | gates pass with the old code gone |
| M6 | optional push check-in | owner asks for it |

## 7. Decisions this plan needs recorded (D-031)

Supersedes: the two-destination shell and hidden navigation (D-010, D-022); the letter grade for new workouts (D-015, D-024, D-025; "never regrade history" stays); the single resolver as coach authority and "normal sessions are silent" (D-012, D-019 in part); one action at a time and no cards; the rest-timer-only notification scope; the fixed light theme; D-029's activation gate and suspension and its exclusion of Strong history; D-030's rule that a suggestion may not change a row (Apply now does, by his tap); the engine 1.x rules of `COACH_V1_CONTRACT.md` §4-5; the ordered-classic-script architecture.

Stays: submitted history is immutable; the routine is his and the coach writes only a per-session layer and its own state; logging never blocks; no workout cloud copy; atomic validated import; the publishing and privacy rules in `AGENTS.md`.

## 8. Decisions for Erik

Answered by Erik on 2026-11-20 (decision page; no note added). Numbering is kept so earlier references still resolve.

| # | Decision | His answer |
| --- | --- | --- |
| 1 | Workout layout | One scroll of all exercises, as in Strong. Plates show as a strip on the exercise being worked. The Loaded Bar focus mode is not built. |
| 2 | Home | Coach plan first: next workout with loads, reps and sets, then up to three notices. |
| 3 | Deloads | Both: the light-week reminder on his own cadence and the experimental recovery-week suggestion. |
| 4 | Is holding steady a success? | Yes. Holding is shown as normal; "beat last time" is a stretch, not pass/fail. |
| 5 | Strong habits needed to switch | The core set plus supersets and the "Update the template?" prompt at Finish. Nothing further named. |
| 6 | Stage C timing | After 12 workouts logged in the app. |
| 7 | Letter grade | Dropped for new workouts; stored grades stay readable. |
| 9 | Old backup files | Keep reading them. Every backup version importable today stays importable; the decoders are not removed in M5. |

Still needed from him:

8. **A phone backup and a fresh Strong export** for §4 and §5. Neither has been supplied yet; M0 starts by asking for them.
10. **Acceptance of D-031** — accepted 2026-12-04.

## 9. Council record

| Step | Result |
| --- | --- |
| Replay test of draft v0 | failed 5 of 10 gates (deload triggers fired on restarts, add-weight fired on 64% of exposures, the between-set model was worse than last time's numbers); rewritten |
| Joint replay of v1 | every gate passed, but the coach was silent on 52% of exposures; return rule, off-day and status definitions fixed, ask-level loop removed |
| Astra round 1 on v1 | Revise and resubmit: 14 objections, 7 blockers |
| Astra round 2 on v2 | Revise and resubmit: 9 withdrawn, 5 sustained, 3 new; the three points Claude defended (no in-app shadow for Stage A, no per-muscle volume model, stateless derivation instead of suspension) accepted with conditions |
| Astra round 3 on this plan and the handoff | **Accept with changes**: all eight open objections withdrawn; ten handoff defects listed, all corrected in the handoff |

Astra's standing dissent, verbatim:

- "Different sessions do not make two decline signals independent. Related lifts can remain affected by the same local issue. I accept the explicitly experimental recovery suggestion, but would prefer a context check before offering a whole recovery week."
- "'Stalled after six exposures' remains a policy, not evidence of inadequate hypertrophy progress. The interface should describe the observation without implying failure." (Adopted in §2.10.)
- "A minimum speaking-coverage gate rewards frequency rather than usefulness. I would monitor coverage rather than make it a release requirement." (Adopted in §5.)
- "Pooled G4 rates can conceal poor performance on the unseen period. Show both periods separately and treat a materially worse recent result as grounds to hold activation, even when the pooled mean passes." (Adopted in §5.)

Astra's acceptance covers the direction, "not its implementation or release". The numbers in this plan come from replays of earlier rule variants; the first replay of these exact rules is M2's.
