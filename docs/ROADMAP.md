# Roadmap

## Strong + Coach M1 (logger) - DEPLOYED 2026-12-05 (`f71d9c7`, PR #12); awaiting Erik's phone acceptance

The new app at `/app/` was built to [`redesign/coach/APP_BUILD_SPEC.md`](redesign/coach/APP_BUILD_SPEC.md) from the prototype Erik approved on 2026-12-04 (scope in [Project](PROJECT.md), architecture in [Architecture](ARCHITECTURE.md), screens in [UI/UX](UI_UX.md)). Nothing is committed or deployed.

- **Logger - IMPLEMENTED LOCALLY.**
  - Storage is isolated from the old app (D-032), with a browser test (`tests/ui/app-d032.spec.js`) that the old record and the un-prefixed localStorage stay byte-identical.
  - Strong import is a previewed reconciliation.
  - Also built: templates, the workout sheet, rest per exercise, Finish, History, Exercises, Settings and backup.
  - Node tests: `scripts/test-app-*.js`, all in `npm test`. Browser specs: `tests/ui/app-*.spec.js`.
  - QA: Terra ran 17 browser rounds (seven areas each, synthetic data, 320/390 px, light/dark, coach on/off); round 17 found no confirmed defects. Astra's final review (`artifacts/astra/final/REVIEW.md`) then found 2 blockers, 10 major, 4 minor and 1 nit; all were fixed locally with regression tests (Finish durability, clear generation, removal copies, backup recheck, duplicate swap-back by entry id, deload merge, push clear/reminder confirm/registration scope/revoke key, immutable caches, update query, owner-derived coach text removed and `docs/`, `redesign/` and `coach-concepts/` kept out of deployment). Astra's re-review (`artifacts/astra/final/REREVIEW.md`) confirmed 6 fixed and found 11 only partly fixed, three release-significant (a save in flight across Clear, an edit during Finish's save, a backup replace racing a workout opened in another tab). Those were fixed at `strong-coach-v38` with regression tests and Chrome probes: Clear fences in-flight writes (generation first, rechecked after the write), Finish saves edits made while it waits, backup rechecks the stored draft after writing, fallback copies never replace newer ones, swap ancestry matching only for substitutes, mixed deload entries take the normal entry whole, a failed push cleanup keeps its retry credentials across Clear, a missing cache entry is never stored, the update asks every window at decision time, every saved row is validated (weight required except bodyweight). Astra's v38 final check (`FINALCHECK.md`) confirmed 3 of those (deload merge, push retry, stale update reports) and found 8 still partial plus a minor push-identity leftover; v39 addresses them structurally: saved copies carry their clear generation (a page booting during Clear ignores pre-clear copies), emergency copies compare stamps, the workout is frozen while Finish saves, a catalog epoch makes workout start and backup replace exclusive, legacy swap-back also matches the template slot, a read-only bad set can be left out at Finish, a retry after Clear disposes of the kept push identity, and a missing cache entry triggers an update check (its mixed-release window is a documented limitation). Astra's v39 confirmation (`CONFIRM_V39.md`) confirmed legacy swap-back, the retired-row path and the push identity disposal, accepted the cache-miss window as a documented nonblocking risk, and found the two-tab races (Finish vs a peer edit, Clear vs a load already waiting, backup vs a late catalog read), a tied-stamp case, an upgrade path that hid untagged history after an earlier Clear, and a push retry erasing a newer pending revocation. v40 makes the app single-copy (an exclusive Web Lock; a second tab waits), keeps untagged pre-v39 copies on upgrade, makes a load drop its result if a Clear was adopted while it waited, keeps the existing copy on a stamp tie, and lets a push retry clear only its own revocation. Astra's v40 confirmation (`CONFIRM_V40.md`) confirmed those under continuous lock ownership and found a tab that waited through Clear unable to save, WebKit releasing the lock on suspension, and a waiting window blocking updates and catching pushes. v41 adopts the generation and epoch on taking the lock, adds an `sc:owner` claim that refuses a superseded page's writes and reloads it once on resume, and has waiting windows answer the worker as not running (pushes go only to a running window). Astra's v41 confirmation (`CONFIRM_V41.md`) confirmed the Clear takeover and epoch adoption and found a waiting window that missed an accepted update (it would boot the old release), plus a nonblocking notification click that could focus the waiting window; v42 installs the update reload before the lock wait and has a restarted worker ask windows before a click. Astra's v42 confirmation (`CONFIRM_V42.md`) confirmed both v41 fixes in two-release Chrome runs and found that a page opened on first install ignored every later update (its first-claim guard never advanced); v43 treats only the first controller change of an uncontrolled page as the first claim. Astra's v43 confirmation (`CONFIRM_V43.md`): ready for the owner's deploy decision, no release blockers; both two-release update cases pass. Accepted residuals (NEEDS REVIEW on the iPhone): a write in flight when another page claims ownership, the short interval before a new owner records itself, the damaged-cache mixed-release window, the 0.5 s notification-click query deadline, and on a desktop with two tabs the tab that clicked Update may end up showing the waiting notice while the other tab takes the app. Phone acceptance, hosted push and native iOS packaging remain unverified.
  - **Known limitations (accepted):** two tabs editing within the same 250 ms save window can lose one edit (the installed iPhone app is one instance; tabs otherwise resync over BroadcastChannel); the template editor ignores Escape by design; an RPE typed as ".5" is stored as 0.5 (polish). A lift swapped away and back after sets of the substitute were done stays as two entries in that workout; history, Previous and the coach treat them as one exposure with both entries’ sets in order. Swapping back with nothing done on the substitute rejoins (or restores) the original entry. An unsaved rest-picker change is dropped by a reload, like any unsaved sheet.
- **Coach preview - IMPLEMENTED LOCALLY, shipped OFF.** `strong-coach-preview/0.1.0` covers plan §2.1-2.5 (without the context check), the D-033 deloads and suggestions, the light-week reminder, "Stalled: push the load" and the coach pick. It appears only after Erik switches it on in Settings. D-033 is PARTIALLY IMPLEMENTED. Readings chosen where the plan is silent are listed in [Decision engine](DECISION_ENGINE.md).
- **Push backend Lua defect - FIXED, DEPLOYED 2026-12-05.** A rest alert scheduled from the installed iPhone app reached the lock screen with sound on 2026-12-05 (after the QStash token was refreshed; silent mode mutes it). Since `a8d4166` (2026-07-12) every tagged Redis Lua script was joined with `";"` and so ran as one comment; rest alerts have very likely failed in production since then. This is reasoned, not observed. The fix and its regression test (`scripts/test-push-lua-scripts.js`) are described in [`push-backend.md`](push-backend.md). The fix reaches users only with an authorized deploy; it also affects the old app's rest alerts.
- **Inactivity reminder - DEPLOYED 2026-12-05:** `/api/push/reminder`, served by `schedule.js` through a `vercel.json` rewrite (the Hobby plan allows 12 functions; the first deploy with a 13th failed). See [`push-backend.md`](push-backend.md).
- **Hosted Redis outage - FIXED 2026-12-05.** Upstash deleted the free database after 14 idle days; production now points at the active database. A weekly Vercel cron keepalive is IMPLEMENTED LOCALLY. The Redis REST token (seen in an agent screenshot) is not being rotated, by the owner's decision.
- **Debt - `MODULE_TYPELESS` and ESM tests.**
  - `app/package.json` (`{"type":"module"}`) exists so Node loads `app/` files as ES modules without the `MODULE_TYPELESS_PACKAGE_JSON` warning and reparse. It is also deployed as a static file.
  - The app tests are CommonJS scripts that load ES modules through `await import()`, a pattern no other test in the gate uses.
  - Decide by M5 whether to keep the marker, move to `.mjs`, or make the tests ES modules.
- **Deferred:**
  - **M2:** engine 2.0 replay through the live path, G1-G3 on unseen data, then parameter review. Until it passes, the coach stays a preview, and re-anchoring (`PARAMS.reanchorEnabled`) must stay off in any non-preview release unless G3 passes.
  - **M3/M4:** set and off-day notices, the context check and Declining, experiments, volume notices, the recovery week, ratings and the 4-weekly review.
  - **M5:** the root swap from `/` to the new app, removal of old code, and Capacitor packaging of `app/`.
- **Open items (need Erik):**
  - deploy authorization;
  - a hosted push smoke test after deploy: registration and a rest alert on the lock screen VERIFIED 2026-12-05; a delivered reminder NEEDS REVIEW;
  - the lock-screen rest card (v44, IMPLEMENTED LOCALLY, requested 2026-12-05): end time, next set and progress while locked, and a rest alert that names the next set; NEEDS REVIEW on the iPhone (shown on lock, quiet, replaced by the alert);
  - iPhone Home Screen install and a full real workout logged on the phone (the M1 "done when");
  - the NEEDS REVIEW items in [Decision engine](DECISION_ENGINE.md): fixed 10-week light-week trigger against "his usual spacing", the embedded movement-pattern snapshot, and the date used for dismissed notices.
- **Earlier step 2 prototype:** `redesign/strong-coach-prototype/index.html` (static, synthetic data, light and dark; "Blue & Gold" tokens and the reworked rest bar after Erik's first review on 2026-12-04), notes and seven open design questions in `redesign/strong-coach-prototype/NOTES.md`, 34 screenshots at 390x844. Published as a private page for Erik to try on his phone. Checked in Chrome via Playwright against handoff examples 2, 6, 8 and 9; no console errors, no horizontal scroll. Not in it: persistence, lock-screen alerts, template editor, import/backup, Stage B notices, substitution and reorder.
- **Approved by Erik on 2026-12-04.** Step 3 is the build above, and it includes the D-032 test. The commands were written fresh as pure modules (`app/lib/commands.js`, with tests in `scripts/test-app-commands.js`), not extracted from the old app.

## Strong + Coach M0 (safety) - IMPLEMENTED LOCALLY, 2026-12-04 (scope narrowed by D-032)

Plan: [`redesign/coach/STRONG_COACH_PLAN.md`](redesign/coach/STRONG_COACH_PLAN.md) §4; build handoff: [`redesign/prompts/OPUS_STRONG_COACH_HANDOFF.md`](redesign/prompts/OPUS_STRONG_COACH_HANDOFF.md) M0. Implemented by Claude (Opus). No visible change; nothing committed.

- **Step 1 - closed by [D-032](redesign/DECISION_LOG.md).** Fresh Strong export received 2026-12-04 and kept at `personal_fitness_data/raw/` only (859 workouts, newest 2026-11-18). The phone backup cannot be produced: the old export hangs (it re-renders Settings with the whole 15-20 MB backup in a text box). Erik confirmed nothing on the phone exists only in this app, so the new app starts from his Strong import and leaves the old stored record untouched.
- **Finding - the unseen window is small.** The fresh export holds 10 workouts after 2026-07-07 (counted for import mechanics only; nothing else was computed on them, handoff rule 5a). Plan §5 gates G1-G3 on unseen data will have small denominators; M2 reports each gate with its denominator and puts an underpowered gate to Erik rather than passing it. NEEDS REVIEW at M2.
- **Step 5 surrogate on real files - PASSES (2026-12-04).** `scripts/strong-reconciliation-rehearsal.js --seed-csv <July export> --csv <fresh export>` imports the 2026-07-11 export into a clean copy of this build, exports that build's own backup, and reconciles the fresh export against it: 424 identical, 425 updated in place, 10 added, 0 asked, 0 skipped as edited, 0 missing from the file; apply is atomic, no workout deleted, untouched workouts byte-identical, updated workouts keep their ids, a second run changes nothing. All 425 updates are notes only: Strong's export gained `Notes` and `Workout Notes` columns (and `Rest Timer` rows, which the parser skips) since July; no set value, name or exercise list differs. Under D-032 this is the real case: the phone holds nothing outside Strong.
- **Steps 2-3 restore proof and in-place migration - superseded by D-032.** The new app never migrates or rewrites the old record, so there is nothing to restore or roll back. `data-migration.js`, `scripts/migration-rehearsal.js` and their 8 synthetic tests stay until M5. **Written in M1 (2026-12-04):** `tests/ui/app-d032.spec.js` seeds the old record and keys, boots the new app, imports, logs and finishes a workout, exports a backup and clears this app's data, then asserts the old record and keys are byte-identical. `scripts/test-app-store.js` is its unit half.
- **Step 4 date-only ordering - IMPLEMENTED LOCALLY.** See [Architecture](ARCHITECTURE.md) "Chronology". `scripts/test-local-date-order.js` runs in five zones east and west of UTC.
- **Step 5 Strong reconciliation - IMPLEMENTED LOCALLY (synthetic and real files).** `strong-reconciliation.js` (unwired) plans and applies a re-import matched on Strong's start date-time: identical skipped; corrected and unedited updated in place with stored ids, the superseded version kept in the new raw-import record; edited here skipped and listed; same start with another name, several workouts at one start, a changed exercise list, a correction that would remove a coach-referenced set, or a new Strong workout on a day with an app-logged workout sharing an exercise: asked, kept by default; missing from the file: kept and listed; new: added. Apply is all-or-nothing behind the build's validator and refuses to delete a stored workout or orphan a coach-referenced id. Synthetic: `scripts/test-strong-reconciliation.js` (10 tests). Real: `scripts/strong-reconciliation-rehearsal.js` on a copy (counts, reasons and ids only, per handoff rule 5a).
- **Step 6 - done:** D-031 drafted in [`redesign/DECISION_LOG.md`](redesign/DECISION_LOG.md) and **accepted by Erik on 2026-12-04**. Phone build assumed to be the last production deploy (`413ef7b`, 2026-11-12), per Erik; not verified on the device.
- **Restore defect found in M0 - moot under D-032, kept on record:** templates reseeded by domain migration v4 carry three fields the old backup importer rejects. The new app does not restore old-app backups of that shape from the phone; old backup files remain importable through the retained decoders (plan §8.9), and M5 checks this case.
- **Readings chosen where the plan is silent (each pinned by a test):** an unprovable same-day exposure is not history; a same-day item without a completion time sorts first; "edited in the app" is any `edited` set, a set differing from its retained original values, a renamed exercise or title, an `updatedAt` after the workout's latest import, or an import time that cannot be found; a reconciliation that would change the exercise list asks rather than updates; the migration never changes `dataRevision`.

## Adaptive coach engine 1.1.0 - IMPLEMENTED LOCALLY in shadow, 2026-11-12

Requested by Erik on 2026-11-12; [D-030](redesign/DECISION_LOG.md); contract amended in [`redesign/coach/COACH_V1_CONTRACT.md`](redesign/coach/COACH_V1_CONTRACT.md) §5, §5A, §5B, §7, §8. Implemented by Codex (GPT-6.1 Sol) in six runs from briefs written by Claude; reviewed by Astra five times; each run re-verified and probed by Claude.

- **`freezeOrder` fix (engine 1.0.4) - done.** Recovered from the 2026-11-01 coach-thread scratchpad and applied to `413ef7b`. Astra's first review rejected it as incomplete; three defects were then fixed: a correction could reopen the no-increase rule while a frozen reduction still stood (now tracked from the event that issued the reduction), the app's completion order could be ignored depending on ordinal magnitudes (ordinals are now relative hints), and any engine update would have deleted every stored prescription at boot, and with it the coach's proven history (earlier versions are now kept as frozen records).
- **Outside-your-normal flag, suggested next action, next-session preview, recovery as context only - done in shadow.** See [Decision engine](DECISION_ENGINE.md).
- **App wiring - done in shadow.** Stored shape through drafts, app data, boot recovery, backup and strict import; next-session preview at exercise completion and at Finish; gated projection; text-only lines under the collar tag. The activation gate stays closed, so none of it is visible in the workout.
- **Review record (Astra, GPT-6 Astra):** (1) `freezeOrder` fix rejected, new design approved with eight changes, all incorporated; (2) engine 1.1.0 approved with six defects, all fixed, each with a regression that failed before its fix; (3) whole change set rejected with five findings: two validator gaps and a wrong preview after a mid-workout routine edit were fixed, and two were ruled on by Claude and left open below; (4) final re-review: **approve with changes** for a local, closed-gate, shadow-mode commit, no blocker or major remaining, the one change being this roadmap entry. Astra's randomized sweeps (21,000 transitions, then 4,320 generated prescriptions with replays, undo and previews) found no validator or replay disagreement.
- **Removed:** the test "the four protected coach files retain their initial SHA256 digests" in `scripts/test-coach-data-contract.js`. It pinned the engine during the November integration build and cannot coexist with intentional engine changes.
- **Calibration (local, aggregates only, history through 2026-07-07):** 836 of 849 sessions evaluated; zero oscillations; zero bound violations; leakage checks pass; 3.1% of exposures flagged, 1.4% `below`. Session-start targets are still missed at the target load 37% of the time against 12% for repeating last time; that calibration question is unchanged and still blocks activation.
- **NEEDS REVIEW for Erik:** (1) a flag's back-off is a suggestion he types, not an automatic change to the bar; (2) flag thresholds on a fresh Strong export; (3) D-029's mid-session suspension, which these outputs inherit; (4) the exported-backup box in Settings shows the lossless backup JSON, which includes stored prescriptions and so the new flag, suggestion and preview text, while the coach is hidden. It has shown stored targets and reasons since `413ef7b`; Astra counted it as a gate bypass, Claude ruled it stored data rather than guidance and left it unchanged. Decide whether the on-screen copy should omit coach fields.
- **Known defect, predates this change - fixed locally 2026-11-20 (Strong + Coach M0 step 4):** date-only local dates were ordered as UTC midnight in history eligibility and inside the engine. East of UTC a same-morning workout was dropped from history; and, contrary to the earlier note here, the same-day tie-break fell to id in every zone, west of UTC included. See [Architecture](ARCHITECTURE.md) "Chronology".
- **Watch items:** a completion that triggers a preview rebuilds the history index (about 175 ms at 150 sessions on the development machine, against about 165 ms for a session start); reuse needs a safe invalidation rule for history edits, imports and submission. The adapter's 200 ms session-start assertion passes alone (about 160 to 175 ms, unchanged from before this work) but fails when other jobs load the machine. Current-version validation costs about 1 ms per call and runs on render once the coach is shown.
- **PLANNED:** a "Next time" list on the completed-workout summary; an Apply control for a proposed load; the Google Health source feeding `recoveryContext`; visual review, baselines and a device check of the new text lines.

Verification on Node 24.18.0 (not the pinned 22.x), 2026-11-12, after `npm run sync:web` (29 assets, cache v108): `npm run check:public` passed in full on the tree before the final two fixes (lint, workflows, tracked privacy, dependency audits with 5 moderate development-only findings, public tests 66/66, research validation, PWA verification for 29 assets); on the final tree, `npm test` passed 66/66 and lint, tracked privacy and PWA verification were rerun and passed. Engine tests 139/139, replay 21/21, adapter 52/52 groups, data contract 87 groups, prescription channel 20/20. Focused Playwright (critical workout lifecycle, M6 active workout, M2 exception resolver; mobile and desktop) passed 40/40 before the final two fixes and was not rerun after them. **Not run:** the full Playwright matrix, appearance baselines, device checks. Committed locally at Erik's request; no push, merge, deployment or publication.

## Per-session coach - PARTIALLY IMPLEMENTED locally, 2026-11-03

- **Step 1 — done:** the 2026-08-15 Quiet Control refresh is committed locally as `6d89b6e` (owner-authorized, not pushed). Re-verified on Node 24.18.0: lint, workflows, privacy, public tests 53/53, research validation, PWA packaging. Playwright not rerun.
- **NEEDS REVIEW:** the full-tree dependency audit now fails on advisories published since August: critical in `@capacitor/android` and `@capacitor/ios` 7.0.0–7.6.8; high in `tar`, `brace-expansion`, `@xmldom/xmldom`. Production subset clean; fixes available. Separate change pending owner approval.
- **Step 2 — done:** [D-028](redesign/DECISION_LOG.md) and [`redesign/coach/COACH_V1_CONTRACT.md`](redesign/coach/COACH_V1_CONTRACT.md), reviewed by Astra (approve with changes, incorporated), including Erik's deload and injury-skip requests.
- **Step 3 — PARTIALLY IMPLEMENTED (wired in shadow):** pure `coach-engine.js`, `scripts/test-coach-engine.js` (67 tests), `scripts/coach-replay.js` and `scripts/test-coach-replay.js` (16 tests) with a synthetic fixture. Implemented by Codex (GPT-6.1 Sol) over five correction rounds driven by three Astra code reviews (12 defects, then 4, then 2), each fix re-probed by Claude. Astra's final review identified issues subsequently addressed locally; final acceptance remains pending.
- **Step 3b — calibration, NEEDS REVIEW:** a local replay over the pipeline's history through 2026-07-07 (aggregates only) evaluates 836 of 849 sessions with zero oscillations, zero bound violations, and a passing leakage check. Session-start targets average about 2.7 reps above what Erik actually did and are missed at the target load 37% of the time, versus 12% for repeating last time, mainly because sets without RPE are treated as ready for +1 rep. The 10% increase cap also blocks load jumps on light dumbbell work. Both are calibration decisions for the full history once a fresh Strong export arrives. Replay on Erik's real history is pending a fresh Strong export.
- **Step 4 - IMPLEMENTED locally:** S1a, S1b, S2, S3a, S3b, S4a and S4b are complete; polish, browser-test reconciliation and final fixes are in source. This integration has not been committed.
- **Owner-reported verification:** `npm test` passed 66/66, `sync:web` regenerated `www`, `verify:pwa` passed for 29 assets, and `check:privacy` passed. Full Playwright on Node 24.18.0 (not the pinned 22.x): 295 passed, 2 failed, 33 configured skips; the one failing test (both projects) dispatched only a pointerdown on the set check, which no longer completes a set by design (activation waits for the matching release so a drag can cancel), and passes after the test also dispatches the release. The 33 skips include the appearance baselines (`CF_APPEARANCE_PROTECTION=1`), which were not run or accepted and now differ on Today and the rest rail.
- **PENDING for Erik:** visual review and baseline acceptance, a device check on his iPhone, and explicit authorization before any commit. Merge, deployment and publication require their own authorization and gates.
- **PLANNED:** activation gate remains closed until calibration, 2-3 weeks of shadow evaluation, independent parameter review and owner opt-in. Erik delegated this call on 2026-11-04 and Claude kept it closed: replay currently misses its own targets at the target load 37% of the time versus 12% for repeating last time, so showing targets before calibration would mislead.
- **NEEDS REVIEW:** adoption of Strong/pre-coach history as proven coaching evidence; current rules do not silently assume it.
- **NEEDS REVIEW:** the mid-session suspension policy is stricter than contract sections 6.1 and 7; Erik and the coach workstream must decide before activation.
- **NEEDS REVIEW:** `app-history.js` grade denominator counts edited or manually classified incomplete rows as attempted; valid completed-work metrics exclude them.
- **NEEDS REVIEW:** count-only reason comparison metadata when compatible previous-plan evidence is unavailable; count changes with compatible metadata can already receive a reason.
- **Done 2026-11-12:** the coach engine `freezeOrder` fix was recovered from the coach workstream scratchpad, integrated, hardened and reviewed (see the 2026-11-12 section above).
- **PLANNED:** Last night follows the Google Health step. The "outside your normal" bounds flag was built on 2026-11-12 at Erik's request, ahead of calibration, and stays hidden with the rest of the coach.
- **Step 5:** Google Health API feasibility spike (encrypted refresh token in existing Upstash, values passed through).
- **Step 6:** shadow mode, independent review of calibrated parameters, opt-in coaching, five-workout field test.
- Every coaching parameter is an ASSUMPTION until calibrated. No push, merge, deployment, or publication is authorized.

## 2026-08-15 Quiet Control progress refresh — IMPLEMENTED LOCALLY; COMMITTED 2026-10-31 AS `6d89b6e`

- Added the no-session workout chooser and honest rolling ten-completed-session score with equal distinct-lift weighting.
- Moved the sole Ready/rest countdown into the centered active-session header and removed the duplicate rendered rest bar.
- Added persistent completed-row treatment, disabled gray upcoming-set checks, all-required-sets exercise completion, and position-matched prior-session facts for every set row.
- Added stable-ID exercise detail with trend, exact-source e1RM record, mathematical next target, and active-session return preservation.
- Redesigned Progress into Sessions and Exercises modes with accessible stored-grade treatments, search, score/trend/latest/e1RM facts, and shared calculations.
- Kimi K3 completed one consolidated review of the approved screenshot matrix; justified spacing, hierarchy, grade, chart, menu, inactive-set, and Current Focus discrepancies were resolved in one production pass.
- Final focused screenshots pass 6/6 across mobile and desktop. The complete browser suite passes 297 tests with 33 intentional skips and zero failures across 330 discovered cases.
- Public validation passes 53/53 selected scripts (54 discovered; one private-only harness), and private validation passes 2/2 with the one preserved invalid-source warning remaining correctly excluded from calculations.
- Static lint, workflow policy, tracked-file privacy, research validation and determinism, PWA/native packaging parity, and both dependency gates pass. Production dependencies have zero known findings; the full development tree reports three accepted moderate-only findings and zero high/critical findings.
- Root/`www` are synchronized across 26 public-only assets and service-worker cache v106. The release wrapper's clean-source step remains intentionally inapplicable until the owner authorizes a commit; publication and hosted/device acceptance remain unauthorized or external.

## 2026-08-07 active-session correctness — IMPLEMENTED LOCALLY

- Fixed stale timer replacement with one absolute-deadline, versioned timer and idempotent completion path.
- Added per-set rest fallback/editing without rewriting submitted history.
- Added weekday assignment, deterministic Today selection, readiness ordering, and stable-identity history return.
- Added only targeted pinned-timer, completion, dock, overflow, and wrapping presentation changes.
- Source/`www` packaging advances to service-worker cache v105; external device, hosted, publication, and incomplete verification gates remain open.

## Metadata

- **Purpose:** Current implementation status, remaining gates, risks, and explicitly excluded work
- **Last verified:** 2026-08-15
- **Branch:** `codex/zero-based-redesign`
- **Status:** **SECOND PRODUCTION PACKAGING REMEDIATION VERIFIED AND INDEPENDENTLY APPROVED; NEEDS OWNER-AUTHORIZED IMMUTABLE COMMIT AND PUBLICATION**
- **Authority:** [`redesign/final/`](redesign/final/), [`redesign/implementation/IMPLEMENTATION_EXECPLAN.md`](redesign/implementation/IMPLEMENTATION_EXECPLAN.md)

## Completed local milestones

| Milestone | Outcome | Recoverable checkpoint |
| --- | --- | --- |
| M0 | Preservation contracts and synthetic migration baseline | `3e24f93` |
| M1 | Stable variant targets and unrestricted factual logging | `2101e19` |
| M2 | One canonical exception resolver; direct pain/illness only | `243ed81` |
| M3 | Planner/mesocycle removal | `3e102e2` |
| M4 | Analytical/research product removal | `576f582` |
| M5 | Two-destination shell and direct Start | `ef71085` |
| M6 | Simplified active logger, substitution, rest, and recovery | `441b6cb` |
| M7 | Versioned actual-work grade, concise completion, factual Progress | `0223b36` |

Checkpoint documentation commits are recorded in `docs/redesign/implementation/MILESTONE_LOG.md`.

## M8 current scope

M8 is deleting dead migration and concept structure, reconciling living documentation, synchronizing generated packaging, and executing the final local verification gates.

Current candidate work includes:

- removal of the concept-only React/Vite application, prototype tests, scripts, configuration, dependencies, and obsolete achievement assets;
- removal of expired routes, obsolete tests/schemas, dead feature-state writers, and current-intent documentation for deleted systems;
- fixed-light, two-destination Settings/navigation cleanup;
- permanent rejection of new cloud workout copies while notification delivery and bounded legacy remote deletion remain;
- prospective grade algorithm correction to `actual-work-rubric/1.1.0` without historical regrading;
- strict/atomic import, backup, draft, submission, and clear-local-data safeguards;
- final browser-test reconciliation for deleted fields and current behavior.

The 2026-08-02 corrective candidate fixes the audited readiness-copy and current-focus refresh defects, retains the existing readiness label, adds advancement/reload regression coverage, and advances the public cache to v103. This remains a mutable working-tree candidate, not a final acceptance claim.

Production verification of merge `b0de5cd` found that the broad Vercel export exclusion also removed the two public research compatibility JSON files, so normal identity-only boot could not initialize and the hosted critical workout lifecycle stopped before mutation. PR #9 (`95f4feb`) proved that Vercel source upload recognized narrow export exceptions, but the final static output still omitted both nested export paths. The second local remediation removes those exceptions entirely: canonical files remain under the excluded research export tree, while `sync:web` materializes byte-identical public copies at `resources/exercise_database.json` and `resources/exercise_muscle_map.json`. Runtime, offline shell, packaged `www/`, and deployment regressions now use that production-native boundary; cache v104 creates a distinct installed-client upgrade boundary. No protected-data migration is involved.

## Exact next actions

1. Obtain explicit owner authorization for an immutable candidate commit and its exact-commit rerun.
2. After separately authorized publication, push only the reviewed remediation, allow PR checks to pass, then redeploy and repeat hosted verification against the two `resources/` URLs.
3. Keep protected-data migration, physical-device, baseline, and field-testing gates blocked.

Do not begin new product work after M8. Do not merge, push, deploy, mutate production data, or publish.

## Current product decisions

- Exactly two persistent destinations: Today and Progress.
- Routines and Settings are contextual.
- The product has one fixed light presentation.
- Start is direct and readiness is optional.
- Optional readiness includes compact unusual-soreness capture before or during the workout and remains silent unless a separately approved rule exists.
- Stable named-variant targets and factual prior work own the normal logger.
- Direct explicit pain/injury or illness is the only live exception rule.
- Numeric fatigue, readiness, plateau, and deload detectors are not active.
- New submissions use actual-work grade contract v2 and prospective algorithm `actual-work-rubric/1.1.0`.
- Stored legacy grades and snapshots are immutable.
- Workout cloud-copy upload is decommissioned; Web Push notifications and bounded legacy remote deletion remain.
- Top-level retired global planner/evidence collections are discarded at the compatibility boundary; embedded owning-workout snapshots/actions/overrides are preserved.
- The approved rolling hypertrophy summary is read-only: newest ten completed sessions, honest available count, distinct exact lift/resistance variants, invalid scores excluded, equal weight per valid lift.
- Progress intentionally owns Sessions/Exercises modes and stable-ID exercise detail; these surfaces do not create workout targets or exception actions.

## Corrective-candidate local verification

- Focused readiness/current-focus Playwright: 3/3 passed.
- Public gate: 51/51 selected scripts passed; tracked privacy passed for 581 files; lint passed 192 JavaScript and 3,112 JSON files; workflows, research validation, packaging, and dependency gates passed.
- Full Playwright: mobile 146 passed/15 configured skips/0 failures. Desktop is **NEEDS REVIEW**: Codex recorded 143 passed/18 skipped, but Claude reproduced 142 passed/1 failed/18 skipped and then 141 passed/2 failed/18 skipped. All three distinct failures pass in isolation and are classified as pre-existing contention/race-sensitive test-design defects, not correction regressions.
- Protected local gate: 2/2 passed with one preserved-source warning.
- Root/`www` synchronization and PWA verification passed for all 26 public assets; cache v103.
- **NEEDS REVIEW:** these results used Node 24.18.0/npm 11.16.0, not the required pinned runtime, and were run before an immutable candidate commit existed.

## Production-packaging remediation verification

- PR #9 exact-commit local evidence remained green, but hosted verification failed because Vercel's final static output returned 404 for both re-included export paths; upload-time ignore exceptions were therefore insufficient.
- Second-remediation focused identity-only boot and package verification pass locally under Node 22.23.1/npm 10.9.8. The public compatibility files are byte-identical to their canonical sources, all export trees are excluded without exceptions, superseded packaged paths are pruned, and service-worker cache v104 contains the two `resources/` URLs.
- Complete public suite under Node 22.23.1/npm 10.9.8: lint 192 JavaScript/3,110 JSON, workflows, tracked privacy 583/583, full dependency policy with zero high/critical findings, production dependencies with zero findings, public contracts 51/51, research validation, and PWA verification 26/26 all passed.
- Pinned-runtime full Playwright: 289 passed, 33 configured skips, 0 failed. Both mobile and desktop passed the public-catalog/offline-shell boundary and the critical Today → workout → completion → Progress lifecycle; none of the previously observed contention-sensitive cases failed.
- A subsequent exact-tree rerun reproduced the pre-existing `private-data-lifecycle-regressions.spec.js:423` test-design race: successful boot cleanup added its two documented identity fields before an exact-equality assertion. The corrected regression now awaits runtime and IndexedDB cleanup completion, permits exactly those two fields while preserving every selected-identity assertion, and passes 6/6 focused mobile/desktop repetitions.
- Final exact-tree Playwright after that correction: 289 passed, 33 configured skips, 0 failed in 15.4 minutes. Both mobile and desktop passed the strengthened asset audit, corrected cleanup race, and critical lifecycle.
- Fresh independent review initially identified the too-narrow browser fetch predicates; after they were broadened, the reviewer approved the complete final remediation and the cleanup-race correction with no blocking defect.
- **NEEDS REVIEW:** hosted asset, PWA upgrade, and lifecycle verification remain blocked until this second remediation is independently approved, explicitly authorized for publication, committed, pushed, merged, and deployed.

## External and human gates

### 2026-08-07 expedited active-session release

- **IMPLEMENTED:** active-session timer replacement, per-set rest targets, weekday routine scheduling, readiness ordering/copy, exact-identity exercise-history navigation, compact pinned timer/dock behavior, compatibility schema changes, root/`www` synchronization, and service-worker cache v105.
- Pinned Node 22.23.0/npm 10.9.8 public release suite passed: lint, workflows, tracked privacy, dependency policy, 52/52 public scripts, research validation, and 26/26 PWA/native packaging assets.
- Focused mobile and desktop Playwright coverage passed for the critical workout lifecycle, timer persistence/overtime, and consecutive timer replacement regression.
- **ASSUMPTION (owner-authorized release waiver):** for this production deployment only, the owner explicitly waived fresh Claude independent review, the complete 324-case Playwright matrix, and the five-workout acceptance gate. The attempted full matrix exceeded its 15-minute command ceiling without a reported assertion failure and is recorded as waived, not passed.
- Physical-device push, vibration, sound, lock-screen timing, and installed-PWA suspension behavior remain unverified external gates and are not represented as passed.

These cannot be claimed from the current local environment:

- owner-authorized immutable candidate commit and exact-commit rerun;
- fresh Claude corrective acceptance naming that exact commit;
- physical iPhone keyboard, background/suspension, Web Push, sound, vibration, and installed-PWA behavior;
- current Vercel/Upstash/QStash operational state;
- representative existing-user/real-data migration replay and owner acceptance;
- five-workout field test;
- owner visual-baseline acceptance;
- hosted verification;
- merge, push, deployment, publication, or production-data mutation.

## Risks and watch items

- `www/` is generated packaging and can become stale until final synchronization.
- Historical backup support must not recreate deleted active product domains.
- Remote notification deletion must retain its bearer until bounded cleanup is terminal.
- Already-dispatched Web Push cannot be recalled; cancellation prevents later state resurrection but cannot promise perfect recall.
- An unverified detector or score must not re-enter through offline research assets, legacy imports, or documentation.
- Owner untracked `.claude/`, `.vercel/`, and `redesign/prompts/` directories remain outside redesign staging.
- The original Claude final acceptance audit was intentionally returned in conversation rather than written to the repository. Its absence from `docs/redesign/audits/` is not a missing-artifact defect; persistence there is an owner decision.

## Explicitly excluded

No new:

- recommendation category or numeric detector;
- score, dashboard, chart family, research/evidence surface, or analytics setting;
- mesocycle/program-design workflow;
- theme or color-package setting;
- workout cloud backup/sync feature;
- wearable/OAuth integration;
- account/profile system;
- celebration effect;
- framework rewrite or CSS extraction.

Any future scope requires an explicit product decision after this redesign is complete.
