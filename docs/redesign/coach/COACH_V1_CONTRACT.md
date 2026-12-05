# Comprehensive Fitness Coach v1 Contract

**Status:** PARTIALLY IMPLEMENTED — owner-approved direction; engine and adapter run in shadow behind a closed activation gate (D-029); §5A, §5B and the §8 context rule were added on 2026-11-12 (D-030); deload targets amended on 2026-12-04 (D-033, below). D-031 supersedes the engine 1.x progression rules of §4-5 for new work.
**Date:** 2026-10-31; amended 2026-11-12 and 2026-12-04
**Decision:** D-028, D-030 and D-033 in [`../DECISION_LOG.md`](../DECISION_LOG.md)
**Review:** Astra (GPT-6 Astra) reviewed a draft on 2026-10-31 (approve with changes); its changes are incorporated.
**Supersedes:** only the clauses D-028 names. Everything else in [`../final/`](../final/) stays authoritative.

**Amendment 2026-12-04 (D-033): deload targets.** A deload no longer repeats the last non-deload result. It keeps about half the working sets, `ceil(n/2)` and at least 1, and the rest are optional. Each kept set aims at set 1's reps minus a margin, by exercise type:

- **Compound:** the same load, about 3 reps short.
- **Isolation:** about 10% lighter, rounded down to the load step, about 2 reps short.
- **Bodyweight** (bodyweight or assisted equipment): about 3 reps short.

The coach may suggest a deload, and Erik accepts or declines it:

- **Planned, for the session:** when the time since his last deload reaches his usual spacing.
- **Reactive, for one exercise:** 6+ sessions without a new best, with the last 2 below that best.

Every number is an ASSUMPTION. The exclusion rules below (§3 "Deload exposures") are unchanged: deload exposures stay out of every comparison, record and trend. The clauses below that say deload targets "repeat the last non-deload result" are superseded by this amendment; everything else in them stands. Implementation status is in [`../../DECISION_ENGINE.md`](../../DECISION_ENGINE.md) (the Strong Coach preview engine, `app/lib/coach.js`); `coach-engine.js` still implements the old rule.

Every number marked **(A)** is an ASSUMPTION: a starting parameter that the replay harness and shadow period must calibrate, and an independent review must approve, before the coach is shown to Erik as live guidance. Tests may pin these values; passing tests does not approve them.

## 1. Purpose

For each workout Erik starts, the coach sets the load, target reps, and number of working sets for each exercise variant in the routine, and revises the not-yet-performed sets of an exercise after each completed set. Its goal is continual progressive overload for hypertrophy inside targets Erik owns.

It does not choose exercises, plan weeks or mesocycles, manage weekly muscle volume, or produce scores.

## 2. What Erik owns and the coach never changes

- The routine and its exercise variants.
- Each variant's role-specific rep range, target-RPE band, normal working-set count, rest default, and load increment with its unit.
- Every actual value he logs. A coaching target becomes an actual value only when he taps ✓ without typing that field (recorded per field as `accepted_target`).

The coach writes only a per-session prescription layer, stored separately from the routine and from actual observations (§7).

## 3. Inputs and eligibility

1. **Stable targets**, frozen per role at session start: normal set count `S`, rep range `[rMin, rMax]`, target-RPE band `[eMin, eMax]`, increment `Δ` with explicit unit, rest default.
2. **Comparable history:** retain at least the `4` **(A)** most recent completed exposures of the exact variant identity, plus every predecessor a comparison needs. Compare fixed role positions (set 1 with set 1), normalized physical loads (unit-converted), and compatible target versions. Skipped or extra positions are excluded from comparisons. Warm-ups are excluded.
3. **RPE provenance:** `typed` (entered by Erik in the app or imported from Strong, where he types it) or `unknown` (legacy app values that may have come from a prefill). Only `typed` RPE is evidence. Unknown RPE is never evidence of easy effort.
4. **Current session:** sets completed so far, with per-field provenance.
5. **Resolver output:** the canonical exception action, if any (§6).
6. **Readiness:** Erik's optional "Worse than usual" tap.
7. **Fitbit recovery:** display and shadow only in v1 (§8).
8. **Deload marks (Erik, 2026-10-31):** a "This was a deload" toggle on each exercise (the existing `exercise.isDeload`, `app-views.js:1155`) and a new one on the session (`session.isDeload`, which marks every exercise in it). Sets typed `deload` count the same way.
9. **Injury skips (Erik, 2026-10-31):** an "Injured — skip" action on the planned workout records a skipped session with reason `injury` (§7). Erik does not train while injured, so injury is recorded per skipped session, never per exercise.

**Deload exposures** are excluded from every comparison the coach makes: they are never "the last exposure" for seeding or progression, never count toward the two-exposure progression test or the plateau window, never count as deterioration, and never reset or extend a deterioration episode. The next normal session is compared with the last non-deload exposure. Deload sessions do not count as gaps.

**Injury-skipped days** never count as deterioration or a missed-training signal. The first session back is coded `injury_reentry`: targets repeat the last non-deload result (no progression), its result is excluded from deterioration comparisons, and progression resumes after `1` **(A)** completed exposure. If the injury gap exceeds the layoff threshold, the layoff rule below applies as well.

**Eligibility gates.** No automated progression when:

- fewer than `2` **(A)** comparable exposures exist (seed only, §4.1);
- the last exposure is more than `28` days **(A)** old: the first session back repeats the last result (or a seed) and progression resumes after one new completed exposure;
- the set role is ambiguous: factual Previous values only;
- the resistance is `bodyweight` or `assisted_bodyweight`: v1 progresses reps only, never load or assistance arithmetic, and the add-set rule still applies. `external` and `bodyweight_plus_load` (on the added load) get load arithmetic. `duration`, `distance`, and any unknown resistance type are `factual_only` (Previous values, no target). The resistance vocabulary is the app's (`app-foundation.js` resistance types); there is no band type.

**Holding means repeating the physical load.** Any rule that holds or repeats (seed, hold, readiness, injury, layoff, deload) repeats the previous physical load exactly, unrounded. Rounding to an available increment happens only when a rule authorizes a change, and the 10% increase cap and 5% reduction cap are checked against the unrounded previous load. When the previous load is off the increment grid, an increase goes to the highest grid load in (load, load + Δ] and a decrease to the lowest grid load in [load − Δ, load); only if no grid load exists there does the rule hold, and the reason names the actual blocker (anchor bound, increase cap, reduction cap, or no available load).

## 4. Session-start prescription

Computed once when the workout starts. Order of evaluation per exercise: eligibility → deterioration → progression → set count → readiness → resolver.

### 4.1 Seed

Working set `k` is seeded from set `k` of the same role in the most recent comparable exposure. With no comparable set: the routine's explicit default load and reps for that role; otherwise no load target and reps = `rMin`. Logging stays fully available.

### 4.2 Deterioration (evaluated first)

At the same physical load, the same fixed set position lost ≥ `2` **(A)** reps in each of the last `2` **(A)** consecutive comparisons, or the exercise's average typed RPE rose ≥ `1` **(A)** in each of them. Comparisons are by set position, never by totals across different set counts.

- First detection, including a cold start where no prior episode state exists: hold load and reps (`deteriorating_hold`).
- Still present one exposure later: one load reduction of `Δ`, provided `Δ` ≤ `5%` **(A)** of the load; otherwise hold and record `increment_too_coarse`. **At most one automatic reduction per deterioration episode.** The episode resets after `2` **(A)** stable comparable exposures.

### 4.3 Progression (double progression), when no deterioration is active

1. **Add load** — in each of the last `2` **(A)** comparable exposures, every working set reached `rMax` at the same load, with typed RPE ≤ `eMax` where RPE is typed (missing RPE does not block; reaching `rMax` is enough). Load = last load + `Δ`, rounded to an available increment in its stored unit, provided `Δ` ≤ `10%` **(A)** of the load; otherwise hold and record `increment_too_coarse`. Target reps after an increase = Epley-predicted reps at the new load from the set's last result, clamped to `[rMin, rMax]`.
2. **Add reps** — otherwise, each set below `rMax` whose last typed RPE was ≤ the band midpoint `(eMin + eMax) / 2` **(A)**, or whose RPE is unknown and which met its previous target, gets last reps + `1`, capped at `rMax`. Other sets hold. Load holds.

Targets always stay inside `[rMin, rMax]`.

### 4.4 Number of working sets

Default: `S`. The coach may change it by one set for this session, never more:

- **Add one set (`S + 1`)** is a monitored experiment, not an established plateau remedy. Eligible only for straight or back-off roles. Trigger: no improvement in best working-set e1RM (external load) or best reps (other resistance) across the last `4` **(A)** comparable exposures, no deterioration episode, last exposure's typed RPE ≤ `eMax`, no readiness or exception action. The extra set copies the last working set's target. Once added, the count stays `S + 1` for `3` **(A)** exposures and is then reassessed; it never toggles on one fluctuation. Ceiling `S + 1`. A deload session pauses the experiment without consuming or cancelling it. Only a deterioration episode or "Worse than usual" ends it early, with the reason recorded; a new experiment then needs a fresh plateau window that excludes the ended experiment's exposures.
- **Remove one set (`S − 1`, minimum 1)** when a deterioration episode is active, or Erik tapped "Worse than usual". Safety and readiness reductions take priority over an add.

Removing or adding applies to the last working set of the role and never touches warm-up or drop sets.

### 4.5 Readiness

"Worse than usual" holds every increase (load, reps, added set) and always applies §4.4's removal, including together with injury reentry, layoff reentry, or a deload. "Better than usual" changes nothing in v1.

### 4.6 Sessions where increases are blocked

A session is increase-blocked when a deterioration episode is active, readiness is "Worse than usual", an exception was overridden to continue, or it is an injury reentry, layoff reentry, or deload session. The prescription records the reason, and §5 may lower but never raise any row in an increase-blocked session.

## 5. After each completed set

When set `k` of an exercise is completed, the coach may revise **only** later working sets of that exercise that are untouched (not completed, skipped, or edited). Edited rows are frozen.

- **Anchors:** each row's session-start target. A row may move at most one increment or one rep from its anchor during the session **(A)**, within `[rMin, rMax]` and load caps.
- **Increases** require typed RPE on set `k` and set `k` performed at its prescribed physical load. Rule: reps ≥ target + `2` **(A)** and typed RPE ≤ `eMax − 1` **(A)** → the next untouched same-role row moves up one step (reps + 1, or load + `Δ` if its reps are already `rMax` and `Δ` ≤ `10%` **(A)**). Missing RPE never triggers an increase.
- **Decreases**: reps ≤ target − `2` **(A)**, or typed RPE ≥ `eMax + 1` **(A)** → the next untouched same-role row moves down one step (reps − 1, floor `rMin`; at `rMin`, load − `Δ` if `Δ` ≤ `5%` **(A)**, else hold and record `increment_too_coarse`).
- **No reversal:** after any downward revision, no upward revision for that exercise in this session.
- **Optional last set:** reps < `rMin − 2` **(A)** at typed RPE ≥ `9.5` **(A)** → the last untouched working set is marked optional with a reason. It is not deleted; it can be completed or skipped normally.
- **Top/back-off coupling:** in v1, back-off rows are revised only by their own completed back-off sets; a top-set result does not move back-off loads.
- **Mechanics:** completion events are idempotent (re-completing or editing a completed set re-evaluates once, from the anchor). A corrected result supersedes the earlier evaluation: between-set state is rebuilt from the anchors by replaying the current facts, superseded revisions stay only as audit records, and revision ids stay unique across corrections. A row's target is frozen once it is completed, skipped, or edited, and replay never changes a frozen row. Undo restores the previous target and locks that row against further revision. A setting turns between-set revision off.
- **Event order (engine 1.0.4 and later):** replay processes freezes and completions in the order they happened, not in table order. A row that was already completed, skipped or edited before a completion is never a destination for that completion's revision; a row that froze after receiving a revision keeps it, and the revision is not redirected. A frozen target below its anchor is a standing reduction: its no-reversal restriction applies from the event at which that reduction was issued and survives a correction that removes its original cause, while an increase issued before the reduction stands.

## 5A. Normal bounds and the outside-your-normal flag (D-030)

A flag marks a completed working set whose rep count is outside Erik's own normal range for that exact lift, in either direction. A flag is information plus a suggestion (§5B). It never changes a target, an anchor, a §5 revision, a progression or deterioration decision, or a stored observation.

**Baselines, frozen at session start.** For each working role of an exercise, from the comparable history of §3 (deload exposures are already excluded; a comparison whose later exposure is an injury or layoff reentry is skipped), the coach builds two samples in rep units:

- `vs_last` — for each pair of consecutive comparable exposures and each fixed position present in both: actual reps minus expected reps. Expected reps are the earlier set's reps carried to the later set's physical load by the Epley relation; they equal the earlier reps when the loads match. Pairs whose loads differ by more than `10%` **(A)** are skipped. Reps-only resistance (bodyweight, assisted) has no load arithmetic: a pair is compared only when both sets recorded the same load or assistance, or neither recorded one.
- `set_drop` — one sample per adjacent fixed-position pair `(k − 1, k)` of the role: inside each comparable exposure where both positions were completed at the same physical load, `reps(k) − reps(k − 1)`. Pairs are never pooled: a lift whose second set always falls four reps behind its first has that as its normal for the pair `(1, 2)` and something else for `(2, 3)`.

Each sample keeps its `30` **(A)** most recent values and needs at least `8` **(A)**; with fewer, that sample has no baseline and never flags, and no other sample substitutes for it. A baseline is `center` = median and `spread` = `1.4826` × median absolute deviation; a `set_drop` baseline also records its position `k`.

**Evaluation, by replay after each change.** Every completed, non-skipped working set with a positive integer rep count is evaluated on exactly one metric:

- `vs_last` when it can be computed: the same-position set of the last comparable exposure exists (the reference, stored at session start), the performed load is within `10%` **(A)** of the reference load, and a `vs_last` baseline exists. Expected reps are the reference reps carried to the performed load.
- otherwise `set_drop`, when position `k − 1` of the same role was completed in this session at the same physical load and a `set_drop` baseline exists for that pair. Expected reps are the reps of position `k − 1`.
- otherwise the set is not evaluated.

The set's band is `center ± 3` **(A)** `× max(spread, 1 rep` **(A)**`, 15%` **(A)** `of its expected reps)`. A value strictly outside the band is flagged `below` or `above`. The relative floor keeps high-rep sets, where a few reps either way is ordinary, from flagging constantly.

One metric per set is deliberate: a set that drops unusually from the set before it is also low against last time, so evaluating both would raise two flags for one event and roughly double the false-alarm rate.

**Never flagged:** an exercise or session that is a deload, an injury reentry or a layoff reentry; suppressed or factual-only exercises; warm-up, drop, deload-typed or ambiguous rows; and a `below` value whose typed RPE is under the band minimum `eMin` (a deliberately easy set is not a loss of performance). Unknown RPE does not block a flag: load and reps are facts.

Flags are recomputed from the current facts on every replay, so correcting a set changes or removes its flag. Flagged exposures stay in later baselines (the median and MAD are robust to them) and count in §4 exactly as any other exposure.

**Calibration note (ASSUMPTION).** A local estimate over the pipeline's Strong history through 2026-07-07 (aggregates only, a simplified role model) put a first draft of this rule (both metrics per set, band `± 2.5 × max(spread, 1)`) at a flag on about 23% of exposures, which is noise. With the rule above, the replay harness (the engine's own role and position rules, same history) flags 131 of 4,241 evaluated exposures (3.1%), 60 of them (1.4%) with a `below` flag; a baseline was ready for 7,988 of 11,266 working sets. Its deviation histogram shows a width of 2.5 instead of 3 would roughly double those rates. These numbers must be re-read on a fresh Strong export before the gate opens.

**Stored precision.** Flag decisions use unrounded values. Stored baseline statistics are rounded to 4 decimals and stored flag values to 2; the validator recomputes each flag from the stored baselines and facts with unrounded arithmetic and requires the stored, rounded flag to equal the recomputed, rounded one (see "Validation" in §5B).

## 5B. Suggested next action (D-030)

Each exercise carries a `nextAction` with a suggestion for the rest of this session and one for the next session. Suggestions are advisory text plus, at most, one concrete proposal. They never move a target; only §4 and §5 do.

**This session** — recomputed on every replay. The *latest* set is the completed working set with the highest completion ordinal in the exercise. First match wins:

1. `none` — targets are suppressed or factual-only, or no untouched working row remains.
2. The latest set carries a `below` flag and an untouched later row of its role exists. Take the *next* such row and ask whether the latest actual result predicts reaching that row's current target reps at its current target load: a direct rep comparison for reps-only resistance or equal loads, the Epley relation otherwise.
   - Attained → rule 4 or 5. The flag is still shown, but nothing needs to change.
   - `back_off_load` — not attained, the resistance has load arithmetic and an owner-set increment: the proposal is the highest grid load below that row's current target load at which the predicted reps reach its target reps, provided the reduction is at most `15%` **(A)** of that row's current target load. The proposal names that one row only; other rows keep their existing guidance.
   - `remaining_optional` — not attained and no admissible proposal (reps-only resistance, no increment, or the cap is exceeded): the remaining untouched rows of that role are suggested as optional.
3. `confirm_or_continue` — the latest set carries an `above` flag: keep the plan; the text says the next session will reflect it and that a mistyped entry can be corrected.
4. `follow_revision` — an active §5 revision or optional mark sits on an untouched row: the suggestion restates that revision's reason.
5. `continue_as_planned` — otherwise. No text is shown.

**Next session** — a provisional preview meaning "if this workout ended now". It is `null` until every planned working row of the exercise is completed or skipped (editing a row does not count), or the workout is finished. It is what §4 would prescribe if this lift's next session came next and nothing else changed:

- The session-start rules run over the comparable history plus this session's exposure, assuming usual readiness and, for the next session, no deload mark, no new injury skip and no layoff. Injury skips already on record stay on record, so an injury-return exposure remains excluded from deterioration exactly as at a real Start.
- This session's exposure contains only its completed, non-skipped eligible rows at their fixed positions, under one stable exposure identity. All normal exclusions apply: a deload-marked exercise or session contributes no exposure. With no such rows there is no preview.
- Deterioration and added-set state start from the current stored prescription and advance once over this exposure. State produced by a preview is never stored as carried state and never feeds a later preview or the real next prescription.
- Any later change to the exercise's facts discards the preview; it is recomputed when the condition holds again, and at finish.

It records the resulting codes, set count and per-row targets, whether this session carried `below` or `above` flags, and `considerDeload`.

`considerDeload` is true when the preview's deterioration episode is active and either (a) this session carried a `below` flag, or (b) the episode's one reduction was issued **before** this exposure (it is already recorded in the current prescription's carried state) and this exposure's comparison is bad again **(A)**. A reduction first proposed by the preview itself never satisfies (b). The coach never marks a deload itself; Erik does (§3.8).

A preview is a statement about the rules, not a promise: the real next session is prescribed fresh at its own Start.

**Gates.** Flags and both suggestions pass through the same activation, resolver and suspension gates as coaching targets (§6, D-029). A suspended scope is neither re-evaluated nor shown as guidance; its stored prescription stays audit-only. **NEEDS REVIEW:** D-029's stricter mid-session suspension is itself unresolved, and these outputs inherit whatever is decided there.

**Not behind the gate (NEEDS REVIEW):** the backup file is a lossless copy of stored data, including each stored prescription with its targets, reasons, flags, suggestions and previews, and Settings shows the exported JSON in a read-only box after Export. That box has shown stored targets and reasons since the shadow integration; it is stored data, not guidance presented during a workout. Astra's final review counted it as a gate bypass. Erik decides whether the on-screen copy should omit coach fields while the coach is hidden.

**Validation.** For the current version, a stored flag and a stored this-session suggestion must equal the engine's own recomputation from the stored baselines, reference, facts and rows, so a backup or draft cannot carry a flag on a set that was not performed or a proposal other than the one the rule selects. The next-session preview is validated structurally only; it depends on history the validator does not hold.

**Routine edits.** If the routine's targets for an exercise are edited during the workout, the next Start will see a new target version and seed afresh, so no preview is stored for that exercise.

## 6. Arbitration

The canonical resolver (`exception-resolver.js`) stays the single action authority and gains a **distinct prescription channel**; exception validation (which rejects exact load/reps/sets parameters) is not weakened. Order:

1. Explicit pain/injury or illness → the existing advisory `stop_or_skip_work` wins (D-019). Coaching targets for the session are hidden while it is unresolved. If Erik continues, logging works as today, his override is recorded, and targets return without any increases.
2. Readiness "Worse than usual" → §4.5.
3. Coaching prescription (§4, §5).

No screen reads the coach module directly. Coach failure yields no targets (Previous values still show) and never blocks logging. Simultaneous reasons (e.g., add load and remove set) carry both codes; the shown line names the stricter one.

## 7. Stored contract

`session.coachingPrescription` — new, versioned, absent on historical sessions, never backfilled, validated at runtime (not only by the permissive JSON schemas) through active drafts, app-data v3, backup v3, and import allowlists, with round-trip tests:

- `contractVersion` `comprehensive-fitness-coach/1.0.0`, `engineVersion`, `parameterVersion`, `evaluationId`, `createdAt`, `inputDigest`.
- `stableTargets` per role as frozen at session start (count, range, RPE band, rest, increment + unit).
- `exercises[]`: `exerciseId`, variant identity, `plannedSetCount`, `optionalSetIds`, `codes[]` (`seed`, `add_reps`, `add_load`, `hold`, `deteriorating_hold`, `reduce_load`, `increment_too_coarse`, `add_set`, `remove_set`, `readiness_hold`, `exception_suppressed`, `layoff_reentry`, `injury_reentry`, `deload_marked`, `factual_only`), `reasonText`, comparison exposure ids, deterioration-episode state, added-set experiment state.
- `sets[]`: `setId`, role, anchor load + unit, anchor reps, target-RPE band, current target, and `revisions[]` (`revisionId`, `at`, `afterSetId`, from/to load and reps, `code`, `undone`, `locked`).

Added by D-030 (contract `comprehensive-fitness-coach/1.1.0`):

- `exercises[].bounds`: `status` (`ready`, `insufficient_history`, `not_evaluated`), `baselines[]` (`role`, `metric`, `position` (the later position of a `set_drop` pair, else null), `sampleSize`, `center`, `spread`), `reference[]` (`role`, `position`, `exposureId`, load + unit, reps) and `flags[]` (`setId`, `metric`, `direction`, `value`, `expected`, `center`, `low`, `high`, `comparedSetId` or `comparedExposureId`, `text`).
- `exercises[].nextAction`: `thisSession` (`code`, `flagSetId`, `setIds`, `proposal` = null or load + unit + reps, `text`) and `nextSession` (null, or `codes`, `plannedSetCount`, `targets[]`, `flagged`, `considerDeload`, `text`, `at`).
- `recoveryShadow` at the top level: null, or the §8 shadow result (marker statuses only, never raw wearable values).
- `revisionReplay.facts[].freezeOrder` (engine 1.0.4): the session event ordinal at which a row first became completed, skipped or edited. `completionOrder` and `freezeOrder` share one ordinal sequence inside the engine; ordinals supplied by the app are relative ordering hints for events that are new in a call, never absolute values.
- `revisionReplay.facts[].downwardIssueOrder` (engine 1.1.0), also carried on a downward undo lock: the ordinal of the event that issued the reduction a frozen row still holds, or null.

**Stored versions.** A submitted workout keeps the prescription its engine wrote. Prescriptions written by earlier engine versions (1.0.3, 1.0.4 under contract 1.0.0) remain valid stored records: they are validated against their own shape, kept as proof of comparable history and for previous-plan comparison, and are never replayed, revised, migrated or deleted because a newer engine is installed. Only a prescription of the current version can be replayed; an unfinished session that carries an older one keeps logging with its coaching suspended for that session.

Actual sets gain per-field provenance: `loadSource`, `repsSource` ∈ {`accepted_target`, `entered`, `prefill_previous`}; `rpeSource` ∈ {`typed`, `unknown`}. **The app stops populating actual RPE from targets, routine defaults, or previous sets** (today: `app-workout.js:456`, `app-workout.js:1422`, `app-foundation.js:2218`).

The submitted workout freezes this object. Rule changes never recompute it.

Deload and injury records:

- `session.isDeload` (boolean, default false) alongside the existing `exercise.isDeload`; both editable during and after the workout, and both preserved through drafts, backups, and imports. Marking a session as a deload while it is active sets coaching targets for that session to `deload_marked` (no progression; targets repeat the last non-deload result — superseded for new work by the 2026-12-04 D-033 amendment at the top).
- `skippedSessions[]` in app data: `id`, `date` (local), `routineId`, `dayId`, `reason` (`injury` in v1), optional `note`, `createdAt`. Validated and round-tripped like sessions. A skip never creates a workout, grade, or progress point and is never shown as a failure.

## 8. Fitbit recovery in v1

- **Display:** a "Last night" line on Today: sleep duration, HRV (RMSSD), resting HR, each versus Erik's own 28-day baseline (requires ≥ `14` **(A)** valid days; otherwise values only), with measurement date, time zone, and freshness. No score and no color judgement beyond "below/above your usual".
- **Source:** Google Health API data types `daily-heart-rate-variability`, `daily-resting-heart-rate`, and `sleep`, via Google OAuth (read-only scopes). The refresh token is stored encrypted in the existing Upstash Redis behind an authenticated Vercel function, with explicit revoke-and-delete. Recovery responses pass through to the phone and are not cached or logged server-side.
- **Storage:** a separate validated `wearableObservations` structure on the device (source, metric, value, unit, measurement date, time zone, fetchedAt, baseline coverage), distinct from manual `recovery` fields.
- **Shadow:** each session records what a candidate recovery rule would have done (e.g., hold increases when ≥ 2 of 3 markers fall beyond the 10th/90th percentile of the 28-day baseline **(A)**) without applying it. After 6–8 weeks of use, a separate decision approves, changes, or drops it. Recovery may never raise a target.
- **Context only (D-030):** `prescribeSession` accepts an optional `recoveryContext`: the local measurement date being evaluated and daily observations (date, sleep minutes, HRV RMSSD, resting HR), one per date. It yields only `recoveryShadow`. Each marker is classified against its values on the 28 calendar dates before the measurement date (the measurement date and later dates excluded): `no_observation` when the measurement-date value is missing, `no_baseline` with fewer than `14` **(A)** baseline values, otherwise `below`, `above` or `usual` by strict comparison with the 10th and 90th percentiles **(A)**, computed by linear interpolation at `(n − 1)p`. `candidateHold` is true when ≥ 2 of 3 markers are adverse (sleep or HRV `below`, resting HR `above`); `no_observation` and `no_baseline` are never adverse. Every target, anchor, code, reason, flag, suggestion and the input digest is identical with or without it; a test pins that invariance. An invalid context yields a null shadow and never fails the prescription. No raw wearable value is stored in the prescription; the stored marker statuses are still health information and stay on the device with the rest of the workout data.

## 9. Presentation (Strong-style set table)

Per exercise: name, then one row per set:

`SET | PREVIOUS | LB | REPS | RPE | ✓`

- **SET** shows the set-type flag (W warm-up, numbered working sets, D drop, F failure; T/B where top/back-off are used); tapping it changes the type.
- **PREVIOUS** shows the same-position set from the last comparable session (`155 × 10 @ 8`).
- **LB / REPS** show the current target as placeholder values. Tapping ✓ with an empty field accepts that placeholder; typed values replace it. Per-field provenance is recorded.
- **RPE** starts empty and is never prefilled.
- **✓** completes the set and auto-starts the rest timer with the role's rest default: countdown, ±15 s, skip, overtime, and a notification where permitted.
- **Reason line:** one line under the exercise name, only when today's target differs from last time or after a between-set revision ("Set 3: −1 rep — set 2 was RPE 9.5"). Revised rows show a subtle marker and undo.
- No cards, badges, confidence meters, or citations.
- **Deload toggles:** "This was a deload" on each exercise's menu and on the session header; deload exercises and sessions show a small "Deload" tag in the logger, workout history, and Progress, and their points are drawn distinctly and excluded from records and trends.
- **Injury skip:** on Today, the planned workout offers "Injured — skip" next to Start. It records the skip, moves Today to the next workout, and shows a quiet "Skipped · injured" entry in session history.

## 10. Evaluation gates

1. **Replay harness** (`scripts/coach-replay.js`, run locally by Claude on private data; outputs aggregates only): chronological, using only information available before each session and each set. Checks: no future-data leakage; targets within bounds; reason codes match rules; no oscillation; rep-prediction error at the load Erik actually used versus repeat-last and plain double progression. Replay checks correctness and calibration; it cannot prove a prescription is better.
2. **Shadow mode** (2–3 weeks of real workouts logged in the app): the coach computes and stores targets without showing them.
3. **Opt-in coaching (experimental activation) + five-workout field test:** acceptance rate, overshoots (target not reached at target load), overrides, and Erik's judgment. Requires independent review of calibrated parameters first.

Hypertrophy itself is not measurable by these gates; they establish that the coach is achievable, progressive, and trusted.
