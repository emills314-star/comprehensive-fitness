# Decision engine

## Strong Coach preview engine (`app/lib/coach.js`) - PARTIALLY IMPLEMENTED LOCALLY, off by default, 2026-12-04

Governing rules: [`redesign/coach/STRONG_COACH_PLAN.md`](redesign/coach/STRONG_COACH_PLAN.md) §2 (contract `comprehensive-fitness-coach/2.0.0`), handoff §3, [D-031](redesign/DECISION_LOG.md) and [D-033](redesign/DECISION_LOG.md). This is the engine of the new app at `/app/` only; the old app's `coach-engine.js` below is unchanged.

**Gate status.** The M2 replay gates of plan §5 (G1-G3 on unseen data, then G4) have **not run**, so nothing here is validated. The engine ships as a preview, `PARAMS.version` `strong-coach-preview/0.1.0`, behind Settings > "Coach preview" (Experimental), **off by default**. With it off, placeholders and Previous are last time's numbers and no notice, status, goal or add-weight line is computed for display. Every threshold is a named constant in the frozen `PARAMS` table, each marked A (plan starting value), P (personal, computed from his history at Start and frozen into the draft) or ASSUMPTION; none is approved.

**Always active, coach on or off (his own taps):** the coach pick (template rotation: never-done templates first in template order, then the least recently done; the weekday signal only adds to the reason line), the deload switches on an exercise and on the session, and the D-033 deload prescription they produce. An applied reactive deload or deload week, once applied, still marks the next workout if the preview is later turned off.

**Built (preview on):**

- Plan §2.1 terms: regimes, breaks, return exposures, `carry`, `beats` and progress events.
- §2.2 plan at Start: placeholders from last time, goal lines "Beat last time: N total reps", "Match last time" (with the reason) and "Baseline".
- §2.3 add weight, rules R1 and R2, at most a 10% step; a coarser step gives "Jump to X when set 1 reaches N".
- §2.4 re-anchoring of the next untouched slotted row, with "Check this entry" above the band. It sits behind `PARAMS.reanchorEnabled`, which is `true` in the preview and must stay off in any non-preview release until G3 passes.
- §2.5 lift status Progressing / Holding / Stalled / New, without the context check.
- D-033 deload prescriptions and both deload suggestions (below).
- The light-week reminder, "Stalled: push the load", and at most 3 home notices, most severe first.

**Deferred (M3/M4), not built and never shown:** set notices, the off-day notice, the context check and Declining, experiments and the rest of the Stalled ladder, volume notices, the recovery week, ratings and the 4-weekly review.

**Deloads (D-033) - IMPLEMENTED LOCALLY; every number is an ASSUMPTION.**

- **Type** (`movementOf`): bodyweight or assisted equipment is `bodyweight`; otherwise compound or isolation.
- **Kept sets:** `ceil(n/2)` of the n working sets (at least 1); the rest are shown as optional.
- **Targets:** compound keeps the load, set 1's reps minus 3; isolation goes about 10% lighter, rounded down to the load step, minus 2 reps; bodyweight keeps the bodyweight, minus 3 reps.
- **Reactive suggestion, per exercise:** the lift is Stalled with 6+ sessions since its best and its last 2 regime exposures below that best on set 1. Apply marks the lift as a deload at its next Start.
- **Planned suggestion:** the light-week reminder, whose Apply makes every workout in the next 7 days a deload session.
- Deload exposures stay out of every comparison, record, PR and trend.

**Readings where the plan is silent (ASSUMPTION, each an interpretation by the build, pinned by `scripts/test-app-coach.js` or `test-app-commands.js`):**

1. **Movement type.** Bodyweight or assisted equipment means bodyweight. Otherwise the user's own setting on the exercise wins, then the research database's `movement_pattern` (a snapshot of 146 names taken 2026-12-04 and embedded in `coach.js`, where multi-joint patterns are compound), then a keyword heuristic. The snapshot does not follow later database changes. D-033 asks for the database as the source of truth, "not a hard-coded list" (NEEDS REVIEW: accept the snapshot, or add a check that it matches the database). A fly counts as isolation even though the database files it under `horizontal_push`.
2. **Equipment tag.** "Last time" ignores the equipment tag when it picks the exposure, but a changed tag makes that exposure not comparable ("Match last time").
3. **Breaks.** A gap of 7+ days in all training ends at the first workout after it. A week holding a deload-marked session ends on the following Monday. Only a session-level deload counts as a break; an exercise deload does not.
4. **Status "new"** while the current regime has only its baseline exposure.
5. **After a return,** add-weight can come back only through R2.
6. **"Once per load run"** is judged from the saved `coach.addWeight` records on stored workouts.
7. **Re-anchoring** moves only the next untouched slotted row. The "Check this entry" band uses within-regime pairs at most 14 days apart; with fewer than 8 samples the threshold is expected reps + 8.
8. **Deload targets.** Rows at set 1's load aim at set 1's reps minus the margin. For isolation lifts, reps are first carried to the load × 0.9, rounded down to the step, and the margin is subtracted after.
9. **Consumption.** An applied reactive deload and an applied push-the-load are consumed at Finish of the workout that used them.
10. **Quiet periods.** Suggestions are quiet in a layoff of 7+ days, right after a deload of that lift, and during an applied deload week. A slipping lift gets the deload suggestion instead of push-the-load.
11. **Planned deload timing.** The light-week reminder fires at a fixed 10 weeks since the last break (never within 21 days after one); his own spacing is shown in the notice but does not set the trigger. Plan §2.6 and D-033 say "his usual spacing" (NEEDS REVIEW).
12. **Dismissal ("Not now").** On the day it is dismissed, a notice collapses to a "hidden for now" row with Undo. From the next day it is gone for good. A later trigger can still raise a new notice, because the key changes with a new best for a lift and with a new break for the light week. NEEDS REVIEW: the "next day" test compares the UTC date of the stored `decidedAt` instant with the local date.
13. **Deleting sets.** In a workout every set can be deleted; only the template editor protects the last working set.
14. **Template match.** Strong imports without a `templateId` match their template by name for the coach pick.
15. **Units.** A unit change starts a new regime, and a last time logged in another unit gives a baseline.

**Not built from D-033:** an injury record. The new app has no injury skip, so D-033's "never fire on injury exposures" has nothing to apply to yet (NEEDS REVIEW if injury skips return).

## Coach integration rules - PARTIALLY IMPLEMENTED locally, shadow only

The adapter evaluates and stores session prescriptions in shadow mode; the resolver exposes no coaching while the activation gate is closed. Opening it requires calibration, a 2-3 week shadow period, independent review of calibrated parameters, and Erik's explicit opt-in. Parameters remain **ASSUMPTION** until reviewed. Logging remains usable when evaluation fails.

Progression history requires proven comparable completed work, exact variant/resistance and compatible role/target version. Unproven legacy or Strong records are not silently adopted as coach evidence. **NEEDS REVIEW:** the owner must decide how Strong/pre-coach history can be adopted. Increment units must be established by the owner on the role or routine, not inferred from display units; unknown or ambiguous roles remain factual.

Load, reps and RPE track source and touched state independently. Accepting a visible coach target records `accepted_target`; accepting a factual Previous/routine placeholder records `prefill_previous`; typing records its own source. Clearing preserves blank versus zero and clears that field's source. RPE is never automatically prefilled. Reconcile writes only eligible untouched placeholder targets, never actuals or completed/edited rows.

A deload exposure is identified by a session mark, exercise mark, or deload-typed set. The same exposure predicate excludes it from Previous and coaching evidence, PR candidates, record baselines and trends; retrospective marks suppress record presentation without rewriting stored grades or prescriptions.

**NEEDS REVIEW before activation:** mid-session start-condition changes suspend the affected scope for the rest of the session instead of rebasing. Session deload changes, readiness changes and overriding an exception suspend the session; exercise deload changes, substitution, working-row removal and role changes suspend the exercise. Evaluation failure also suspends its affected scope. A suspended scope retains its frozen audit prescription, exposes no coach targets, reasons or revisions, and never blocks factual logging. This is stricter than coach contract sections 6.1 and 7 for mid-session changes; see D-029.

Switching an already prescribed active session to Off records the session suspension `coach_off`. Returning to Shadow does not replay that session's off-mode facts; coaching resumes only on a fresh session Start. In effective Show mode, factual-only, invalid, failed or suspended rows do not fall back to local target placeholders, equipment loads or RPE hints. Previous and typed logging remain usable. Shadow/off continue to use factual local placeholders.

A reason line requires a verified change or an active visible revision, subject to the resolver gate and scope. Certain progression codes establish change against prior actuals; otherwise compatible previous-plan anchors or row counts supply comparison evidence. A count-only change can show a reason when compatible metadata exists; insufficient metadata suppresses it. See [Roadmap](ROADMAP.md).

## Bounds flag, suggested next action and recovery context - IMPLEMENTED LOCALLY in shadow, 2026-11-12 (D-030)

Engine `1.1.0` (contract `comprehensive-fitness-coach/1.1.0`) adds three advisory outputs to the stored prescription. None of them can move a target, anchor, revision, code, reason or carried state; tests pin that separation. All thresholds are **ASSUMPTION**.

- **Outside-your-normal flag** (contract §5A). At session start the engine freezes, per working role, a `vs_last` baseline (same position against the previous comparable exposure, load-adjusted) and one `set_drop` baseline per adjacent position pair, each from the 30 most recent values with a minimum of 8. After each completed set it evaluates that set on one metric only (`vs_last` when computable, otherwise `set_drop`) against `center ± 3 × max(spread, 1 rep, 15% of expected reps)`. Deload, injury-reentry and layoff-reentry sessions, suppressed or factual-only exercises, and a low result logged with typed RPE under the band minimum are never flagged. Reps-only work is compared only at the same recorded load or assistance.
- **This-session suggestion** (§5B). Driven only by the most recently completed set: a `below` flag whose result does not predict the next row's target gets one advisory proposal for that row (a lighter grid load, at most 15% down) or, when no load qualifies, "treat the remaining sets as optional"; an `above` flag asks to keep the plan and check the entry; otherwise the suggestion restates an active §5 revision or stays silent.
- **Next-session preview** (§5B). When every planned working row of an exercise is completed or skipped, and again at Finish, the adapter stores what the session-start rules would prescribe for the next session of that lift if the workout ended now. It uses the same exposure facts the app's history builder will supply after submission, keeps recorded injury skips, carries state from the current prescription without storing the advanced state, and adds `considerDeload` when deterioration is active and either this session was flagged below or an earlier reduction was followed by another bad comparison. The coach never marks a deload itself. A preview failure never suspends coaching or blocks logging or submission. If the routine's targets for the exercise were edited during the workout (or the routine holds the same variant twice), no preview is stored, because the next Start will not see the same targets.
- **Recovery context** (§8). `prescribeSession` accepts optional daily wearable observations and returns only `recoveryShadow`: per-marker statuses against the prior 28 days and whether a candidate "hold increases" rule would have fired. It changes nothing else, including the input digest, and stores no raw wearable value. No data source feeds it yet (**PLANNED**: Google Health step).

Flags and suggestions pass through the same activation, resolver and suspension gates as targets; with between-set changes switched off, flags and this-session suggestions are withheld and the next-session preview remains. **NEEDS REVIEW for Erik:** a back-off is a suggestion he acts on by typing the load, not an automatic change; thresholds await a fresh Strong export; D-029's suspension question also governs these outputs.

Calibration evidence (local replay over the pipeline history through 2026-07-07, aggregates only): 836 of 849 sessions evaluated, zero oscillations, zero bound violations, leakage checks pass; a baseline was ready for 7,988 of 11,266 working sets; 3.1% of evaluated exposures carried a flag and 1.4% a `below` flag. The harness's preview-agreement figure (40%) is a modelling artifact: 416 of its 454 mismatches are sets without typed RPE, where the harness treats the reps Erik did as the target he was given. In the app, end-to-end tests assert the preview equals the next real start, including sets without RPE, user-added sets, assisted work and an injury return.

## Coach engine module - PARTIALLY IMPLEMENTED, wired in shadow

Stored prescriptions from earlier engine versions (`1.0.3`, `1.0.4`) remain valid frozen records, validated against their own shape and used as proof of comparable history; they are never replayed, migrated or deleted because a newer engine is installed. An unfinished session carrying one keeps logging with coaching suspended and its targets hidden. Replay processes freezes and completions in event order: ordinals supplied by the app are relative hints, and a frozen downward target keeps its no-increase restriction from the event that issued it, including after a correction.

`coach-engine.js` is a pure, deterministic UMD module (`ComprehensiveFitnessCoach`) implementing the [coach v1 contract](redesign/coach/COACH_V1_CONTRACT.md) under [D-028](redesign/DECISION_LOG.md): `prescribeSession` (eligibility, deterioration before progression, double progression, one-set add/remove, readiness, deload, injury and layoff reentry, exception suppression, increase-blocked sessions), `reviseAfterSet` (untouched later same-role rows only, one step from the anchor, no reversal; between-set state is rebuilt from the anchors by replaying current facts, so corrected completions reconcile and completed, skipped, or edited rows stay frozen), `undoRevision`, and `validatePrescription`. Off-grid loads move to the nearest grid load within one increment, and hold reasons name the actual blocker. Every numeric parameter in `COACH_PARAMETERS_V1` is an uncalibrated ASSUMPTION. Inputs are unit-explicit and independent of app globals; held loads repeat the physical load unrounded.

History order (IMPLEMENTED LOCALLY 2026-11-20): exposures are ordered by local calendar date, then completion time, then id, and a prior session counts as history only when it provably completed before the new session started; a session's stored date is never read as UTC midnight. Details in [Architecture](ARCHITECTURE.md) "Chronology".

The module is loaded and its adapter persists shadow prescriptions; the closed gate suppresses coach UI output. `scripts/coach-replay.js` replays the private pipeline's normalized workout CSV locally, chronologically and without future data, and prints aggregates only; it is run by the integration owner, never in CI. Tests: `scripts/test-coach-engine.js`, `scripts/test-coach-replay.js` (synthetic fixtures only). The quiet-spotter boundary below describes visible behavior while the gate is closed.

## Read-only score and record selectors — IMPLEMENTED LOCALLY 2026-08-15

The Quiet Control refresh restores only canonical read-only evaluation selectors. They do not participate in workout generation or the exception resolver. A rolling summary uses the newest ten completed sessions, excludes active/cancelled/abandoned/incomplete sessions, computes the existing 0–100 hypertrophy score per distinct exact lift/resistance variant, drops missing or invalid scores, and averages valid lift scores with equal lift weight. Estimated 1RM remains the existing Epley calculation for completed external-load working sets with 1–12 repetitions. A next target is the smallest practical configured-increment or one-repetition set whose estimate exceeds the retained record; it is a mathematical threshold, not a performance promise.

## Readiness display ordering — IMPLEMENTED LOCALLY 2026-08-07

Historical August readiness displayed low-to-high as **Worse than usual → About usual → Better than usual** while retaining `meaningfully_poor`, `usual`, and `unusually_good`. The current sheet offers Worse and About usual; legacy unusually-good facts remain readable. Display order does not change thresholds or quiet-spotter behavior.

## Metadata

- **Purpose:** Current decision boundary and historical-compatibility rules
- **Last verified:** 2026-08-15
- **Status:** **PARTIALLY IMPLEMENTED LOCALLY; COACH SHADOW ONLY**
- **Related:** [Project](PROJECT.md), [architecture](ARCHITECTURE.md), [UI/UX](UI_UX.md), and [training-data map](training-prescription-data.md)

## Current decision boundary

`exception-resolver.js` is the sole current source of exception actions. It may produce one concise, advisory action when directly recorded current pain/injury or illness qualifies. Continuing to log remains possible; a user override is recorded as a workout fact.

There is no visible coach prescription or numeric readiness, fatigue, plateau, volume, research, evidence, or confidence action while the gate is closed. Shadow evaluation runs separately. The approved read-only hypertrophy score and e1RM/record selectors may render on Today or Progress, but cannot create a current action or alter a target.

Ordinary workout targets are stable routine facts owned by the named exercise variant and its set role: working-set count and roles, rep range, target-RPE band, rest default, and increment. They are not rewritten from prior performance, an exception action, research data, or any analytical calculation.

With the gate closed, factual load/rep placeholders are ordered:

1. The comparable prior working set for the exact variant and stable set position/role index.
2. An explicit routine default for that role.
3. Blank.

Warm-up, top, back-off, straight, and drop sets are not interchangeable. Warm-ups can display their same-position prior-session facts but remain excluded from progression, hypertrophy, grade, and e1RM evidence. A prior logged RPE is an actual value, not a replacement for the routine target-RPE band. Exact performance identity keeps named, custom, equipment, and resistance variants from being silently merged.

Optional readiness can be recorded before or during a workout. It is neither a start gate nor a normal-target writer. The current implementation stores readiness deviation, soreness, explicit pain/illness, affected area, and note facts, but only direct explicit pain/injury or illness is converted into a live resolver candidate. `meaningfully_poor` readiness remains a recorded fact and produces no action by itself.

## Actual-work grade

New submissions write one `comprehensive-fitness-workout-grade/2.0.0` result. The current prospective algorithm is `actual-work-rubric/1.1.0`.

Version 1.1 keeps substitutions, reorder, legitimate set-count changes, and explicit adaptations invariant: it grades the actual attempted workout, not agreement with an initial target. Logging validity uses both valid completed-work coverage and valid-RPE coverage, so missing RPE cannot be hidden by the denominator used for valid work. Stored earlier grades and algorithm versions are never rewritten or backfilled.

## Progress and units

Progress has Sessions and Exercises modes. Sessions is factual submitted-session history with stored grades. Exercises derives the canonical read-only hypertrophy score, latest exact-variant performance, trend, and external-load e1RM record/next mathematical threshold. It does not derive recommendation strength, weekly volume, fatigue, research, personal evidence, or confidence output.

Display-unit conversion is presentation-only. Raw imported/submitted unit values and their provenance are immutable. A display preference must not rewrite historical records, reinterpret raw values, refresh a historical snapshot checksum, or change the source values used by compatibility validation.

## Historical compatibility record

This section deliberately preserves the boundary for pre-M8 records; it is not a source of current generation behavior.

- Older backups may contain prescription, recommendation, research, personal-evidence, planner, mesocycle, analytical, and override fields.
- The isolated legacy decoder may read allowlisted obsolete fields only to retain workout, session, routine/template, exact-identity, and immutable historical-snapshot facts.
- Historical snapshots, including their stored versions, raw-unit provenance, and checksums, remain byte-immutable. They are not migrated, recalculated, backfilled, or used to generate a new action or target.
- Minimal catalog identity compatibility may remain to match exact variants and validate/read historical material. It is not a research, analytics, prescription, or evidence-loading path.
- Obsolete planner and analytical fields create no active state, writer, route, renderer, current export field, or normal boot input.

The former guided planning, prescription ranking, research/personal-evidence blending, family-volume, fatigue, hypertrophy, readiness scoring, and program-review descriptions are **SUPERSEDED HISTORICAL RECORDS (M1-M7)**. They document how existing historical material may be recognized, not approved live policy.

## Guardrails

- Direct pain/injury or illness is the only approved current exception input. Numeric fatigue, readiness, plateau, and deload detectors are not live.
- Missing, malformed, conflicting, or non-comparable compatibility data fails closed: preserve it where allowed, but do not fabricate an action, target, identity, or trend.
- Routine facts and submitted history remain distinct. Logging a result does not silently modify the routine.
- New decision rules require a separately approved, versioned implementation and documentation update; they must not be revived through legacy imports or local evidence artifacts.

## Review trigger

Update this document when the resolver contract, stable routine-target contract, exact-identity contract, historical snapshot validation, or unit-provenance rule changes. Update `docs/ROADMAP.md` in the integration-owned task when that work changes scope or status.
