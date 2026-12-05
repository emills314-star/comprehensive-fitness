# Redesign Decision Log

Record decisions here only after reviewing relevant product evidence, repository evidence, and material audit findings. Do not duplicate full specifications; link to the authoritative section and state the decision, rationale, and consequence.

## D-001 — Codex is the primary orchestrator

**Status:** Accepted  
**Decision:** Codex owns project organization, repository mapping, product-specification maintenance, audit adjudication, implementation planning, implementation, verification, and status tracking.  
**Rationale:** Keeping the primary agent inside the repository reduces context drift and keeps code, tests, documentation, and implementation decisions in one durable workspace.  
**Consequence:** Chat transcripts are not authoritative. All durable outputs must be committed as repository files.

## D-002 — Claude remains an independent adversarial reviewer

**Status:** Accepted  
**Decision:** Claude Code is used for read-only adversarial audits after Phase 1 and after implementation.  
**Rationale:** An independent model can challenge Codex's assumptions, identify hidden coupling, and detect cases where complexity was hidden rather than removed.  
**Consequence:** Claude reports are advisory evidence. Codex must explicitly adjudicate material findings before changing product scope or implementation plans.

## D-003 — Preserve the existing CLAUDE.md

**Status:** Accepted  
**Decision:** The existing root `CLAUDE.md` remains in place and is not replaced by the redesign package.  
**Rationale:** It may contain established repository conventions, commands, architecture guidance, and prior project knowledge.  
**Consequence:** Codex must inspect it before proposing any additive redesign section. Any edit must be minimal, reviewed, and preserve existing content.

## D-004 — Product name and repository path

**Status:** Accepted  
**Decision:** The product name is **Comprehensive Fitness**. The local repository root is `C:\Users\Erik Mills\Documents\Comprehensive Fitness`.  
**Consequence:** New artifacts, headings, prompts, and references must use Comprehensive Fitness, not Finns.

## D-005 — Established repository instructions remain authoritative

**Status:** Accepted  
**Decision:** The tracked root `AGENTS.md` and `CLAUDE.md` predate the redesign package and remain the repository instruction sources. The redesign does not replace, duplicate, or reorganize them.  
**Rationale:** Git history confirms both are established guidance. `CLAUDE.md` already directs Claude to `AGENTS.md`, and the audit prompt makes the redesign packet discoverable. No conflict requires a merge.  
**Consequence:** Neither file changes during bootstrap. Any later pointer must be strictly additive and justified by a demonstrated discoverability failure.

## D-006 — Phase 1 and current-state sources have different roles

**Status:** Accepted  
**Decision:** Phase 1 defines proposed redesign intent. Existing code, schemas, tests, and living documents remain evidence of current behavior and migration constraints, not vetoes over the proposal.  
**Rationale:** Current implementation materially differs from Phase 1 in navigation, readiness/start flow, planning, recommendation presentation, analytics, and equipment rules. Treating either side as proof of the other would silently adjudicate before independent review.  
**Consequence:** The Claude audit must cite proposal and current-state evidence. Codex adjudicates conflicts only after the audit.

## D-007 — Bootstrap preserves the existing branch

**Status:** Accepted  
**Decision:** This run records but does not create or switch branches.  
**Rationale:** The repository already contains uncommitted user work, and branch mutation is unnecessary for a read-only audit.  
**Consequence:** The audit begins from `codex/chromium-ui-repair` unless the owner changes repository state. Claude must report any difference at audit start.

## D-008 — Claude audit evidence standard

**Status:** Accepted  
**Decision:** The Phase 1 Claude checkpoint is read-only and must provide exact file-path and line evidence, distinguish implemented behavior from intent, and identify data/migration dependencies for deletion proposals.  
**Rationale:** The repository contains coupled classic-script runtime segments, persisted historical contracts, generated packages, and extensive legacy documentation. High-level opinion is insufficient for safe adjudication.  
**Consequence:** `audits/CLAUDE_CODEBASE_AUDIT_REQUEST.md` is the complete packet. Findings remain advisory until Codex records adjudications.

## D-009 - Final adjudication supersedes Phase 1 product intent

**Status:** Accepted  
**Decision:** `final/FINAL_REDESIGN_PRD.md`, `final/FINAL_FEATURE_DISPOSITION.md`, `final/RECOMMENDATION_ENGINE_CONTRACT.md`, and `final/MIGRATION_AND_ACCEPTANCE_PLAN.md` are the final redesign product-intent authority. Phase 1 remains a proposal record and the Claude audit remains advisory evidence.  
**Rationale:** Every Claude finding and all 137 Phase 1 feature rows were independently adjudicated in `audits/ADJUDICATION_MATRIX.md` using Erik's behavior and simplest reliable product as the highest authority.  
**Consequence:** Implementation may not silently choose Phase 1, Claude's preferred remedy, or current code when they conflict with the final package.

## D-010 - Comprehensive Fitness is a logger with a quiet spotter

**Status:** Accepted  
**Decision:** The permanent product has two persistent destinations, Today and Progress. It prioritizes direct start, stable targets, prior performance, fast set logging, rest timing, actual-workout overrides, concise completion, and exercise/workout history.  
**Rationale:** These capabilities serve Erik's demonstrated workout behavior. Persistent planning, dashboards, research presentation, and routine coaching add decisions without improving the core job.  
**Consequence:** No Dashboard, Plan, More, Insights, Advanced, or persistent Routines destination survives or may become a graveyard for deleted features.

## D-011 - Stable variant targets replace normal prescription mutation

**Status:** Accepted  
**Decision:** The named exercise variant owns normal set count, rep range, target RPE, and rest. Exact normal add-rep, add-load, add-set, hold, and automatic rep-range rewriting are deleted from current permanent scope.  
**Rationale:** Erik relies on stable heavy/light/custom intent and generally uses his own judgment for normal progression. Silent mutation creates mistrust and is not justified by existing engine effort.  
**Consequence:** Factual prior-set/routine defaults may prefill inputs; the recommendation engine cannot become a second normal prescription through prefill, completion copy, grade logic, or another label.

## D-012 - One canonical resolver owns exception advice

**Status:** Accepted  
**Decision:** Fatigue, readiness, plateau, deload, and pain/illness detectors are candidate producers only. One versioned resolver qualifies, arbitrates, persists, and presents at most one session action and one materially stricter exercise action.  
**Rationale:** Current producers differ in scope and cadence and have no canonical arbitration. Multiple cards or direct consumers would preserve contradictory product behavior.  
**Consequence:** Precedence is pain/illness, session/full deload, stricter coherent readiness-or-fatigue action, plateau, then silence. Existing thresholds remain unapproved until evaluation.

## D-013 - Historical preservation is distinct from active product state

**Status:** Accepted  
**Decision:** Completed workouts, observations, identity, order, duration, notes, readiness/rest facts, import provenance, immutable snapshots, historical grades, and historical execution-quality values are preserved. Deleted concepts receive no active writer, renderer, route, recomputation, or new record creation.  
**Rationale:** Data integrity is higher authority than migration convenience, while preserving source records does not justify preserving an old interface or engine.  
**Consequence:** Isolated versioned compatibility decoders may remain. Hidden active domains and compatibility writers may not.

## D-014 - Mesocycle and equipment removal is cross-layer

**Status:** Accepted  
**Decision:** Mesocycle planning/lifecycle and global equipment constraints are permanently removed from active product scope across UI, requests, engine, state, schemas for new records, tests, caches, and current-intent docs.  
**Rationale:** Mesocycle management has no demonstrated user value, and global equipment state can actively prevent logging actual work. Their technical coupling affects sequencing only.  
**Consequence:** Legacy backups remain importable while planning-only keys are accepted/ignored or mapped to preserved workout/routine facts. Equipment may remain descriptive metadata but cannot block logging.

## D-015 - One actual-work grade replaces overlapping scores

**Status:** Accepted  
**Decision:** Keep one versioned A-F grade based on actual completed work, logging validity, comparable progress, effort coherence, and handling of an active exception. Delete adherence scoring, hypertrophy scores, confidence presentation, and the execution-quality questionnaire for new workouts.  
**Rationale:** Erik values a grade and progress recognition, not punishment for legitimate substitutions or adaptive training and not multiple opaque scores.  
**Consequence:** Preserve stored historical grade values/versions and historical questionnaire answers. Do not silently regrade history or retain the current formula by assumption.

## D-016 - Final documents do not authorize implementation or publication

**Status:** Accepted  
**Decision:** This adjudication stops at final documents and checks. Implementation, data migration, baselines, commit, push, merge, deployment, and publication require separate authorization and their applicable gates.  
**Rationale:** Product approval, implementation completion, human acceptance, and publication are different states.  
**Consequence:** Target-device RPE/notification behavior, engine thresholds, migration verification, privacy review, independent review, and Erik's five-workout field test remain unverified gates.

## D-017 - Redesign implementation uses a dedicated local branch and milestone checkpoints

**Status:** Accepted  
**Decision:** Continuous implementation proceeds on `codex/zero-based-redesign` with recoverable local commits at verified milestone boundaries.  
**Rationale:** The full redesign spans destructive cross-layer deletion and requires reviewable rollback points without altering the existing `codex/chromium-ui-repair` branch or its remote.  
**Consequence:** Checkpoint commits are local only. Merge, push, deployment, production-data migration, and publication remain unauthorized.

## D-018 - Current app-data v3 requires an executable backup-v3 path

**Status:** Accepted  
**Decision:** Backup schema v3 is the export contract for current app-data v3; backup schema v2 remains an isolated compatibility envelope for app-data v1/v2 imports. Stored historical grade values and versions are source observations and remain importable.  
**Rationale:** M1 normalized active state to app-data v3 while the old executable backup contract accepted only v1/v2, which would prevent the required complete pre-migration export and could drop legacy grade attribution at strict import.  
**Consequence:** Backup/app-data version pairings are validated, current v3 round-trips are covered by a synthetic fixture, and later deletion cannot remove the legacy reader until the migration acceptance gate passes.

## D-019 - M2 approves only direct recorded pain or illness as a live rule

**Status:** Accepted
**Decision:** The only live M2 exception rule is a directly recorded current pain/injury or illness observation resolving to one advisory session-scoped `stop_or_skip_work` action. Every numeric fatigue, readiness, plateau, deload, grade, evidence, and confidence threshold remains out of scope until calibration and independent review explicitly approve it.
**Rationale:** The final contract requires evaluated, material, singular intervention and ordinary silence. Repository thresholds were implemented-state evidence, not settled product decisions. Claude’s original final acceptance audit §7 and the 2026-08-02 independent corrective verification are the independent recommendation-logic review for M2. They approve the single surviving rule—direct recorded pain/illness resolving to one advisory session-scoped `stop_or_skip_work` action—and concur that every numeric fatigue, readiness, plateau, and deload threshold is correctly out of scope.
**Consequence:** `exception-resolver.js` is the single current action authority; stable targets remain immutable; logging remains usable after a warning; continuing is recorded as explicit handling. Legacy detector, planner, score, and grade code may survive only within the bounded compatibility/deletion windows assigned to M3, M4, and M7 and cannot feed current action output.

## D-020 - Legacy planner data is decoded, not reactivated

**Status:** Accepted
**Decision:** M3 retains one versioned compatibility reader for obsolete planner keys. It preserves workout/session/set/routine observations and immutable embedded historical snapshots, then discards planner collections, selection/linkage, planning settings, and planner-only recommendation history before data enters active state or a current export.
**Rationale:** Old backups must recover trustworthy workout and routine facts, but preserving a removed relationship as active state would recreate the deleted product and a second source of truth.
**Consequence:** Current writers, schemas, requests, runtime state, routes, engine APIs, and overrides cannot create mesocycle linkage. Historical snapshot validators may accept optional legacy fields only for read/replay integrity. Orphaned obsolete active-plan references cannot block recovery of otherwise valid history.

## D-021 - Source history is retained without an analytical product

**Status:** Accepted
**Decision:** M4 deletes normal Today/Start/Progress consumers and producers for hypertrophy, weekly/fractional volume, program scores, research/evidence/confidence status, and duplicate recommendations. Completed workout/set/variant observations and bounded identity/import/snapshot compatibility remain; derived analytical state receives no current writer or route.
**Rationale:** The approved M2 live resolver consumes direct pain/illness observations and requires no analytical exposure input. Preserving trustworthy source history therefore does not require preserving the dashboard, the programming-family projection ledger, or a hidden renamed analytics subsystem.
**Consequence:** Progress may derive only factual, inspectable performance points from comparable recorded sets. Stable named-variant targets and factual prior prefills remain. Stored legacy analytical fields are immutable compatibility facts until their sequenced migration gate, not authority for current UI, recomputation, or product scope.

## D-022 - M5 shell preserves compatibility without restoring deleted product domains

**Status:** Accepted
**Decision:** M5 fixes Today and Progress as the only persistent destinations and fixes the direct-start, one-active-draft safety flow as Resume, Finish, or confirmed Discard. Exact legacy routine `reps` are retained. Removed planner settings—including training goal, nutrition phase, and experience level—remain decode/discard-only before active import or current export, with no visible writer. Normal boot loads only the identity catalog needed for exercise compatibility; the relationship map is import-validation-only.
**Rationale:** The final PRD requires two persistent destinations, direct Start, optional independent readiness, and preservation without reactivation. M5 verification found that exact routine repetition facts and the narrowed identity boot boundary preserve supported inputs without returning deleted analytics/evidence behavior.
**Consequence:** No readiness step can be mandatory or block logging; a second draft is never silently created or substituted. Deprecated planner settings are neither active state nor current backup output. The identity-only correction cannot reintroduce research status, analytical computation, or a second recommendation authority. No data migration or production-data mutation is authorized by this decision.

## D-023 - M6 active logging uses strict atomic boundaries and factual identities

**Status:** Accepted
**Decision:** Active-workout drafts, current imports, and set writers use strict runtime validation before state mutation. Normal and custom substitutions create stable, separate performance identities with preserved source/provenance facts. Current-workout edits remain workout-only unless the user invokes a separate explicit routine-save action. Historical submitted execution-quality and equipment/exclusion snapshot fields remain readable only as immutable compatibility facts.
**Rationale:** The active logger must be fast without allowing malformed values, partial recovery, identity collapse, or silent routine mutation. Historical preservation does not justify retaining deleted questionnaires, badges, equipment gates, or recommendation consumers.
**Consequence:** Invalid draft/import candidates fail atomically; invalid set input cannot be acknowledged or persisted. Warm-up and working-set roles remain distinct. Deleted M6 fields receive no active writer or normal renderer, and no M6 transition flag survives. Physical-device keyboard, OS suspension, and notification-delivery checks remain explicit external acceptance gates rather than inferred product behavior.

## D-024 - M7 uses one prospective grade record and never upgrades history in place

**Status:** Accepted and implemented locally
**Decision:** New submissions write one `comprehensive-fitness-workout-grade/2.0.0` object under `session.workoutAnalysis`, with separate algorithm version `actual-work-rubric/1.0.0`. Legacy top-level grades and legacy `workoutAnalysis.grade` objects remain read-only compatibility observations. A submitted workout without a stored grade remains ungraded rather than being assigned the current algorithm during boot, render, import, or history editing.
**Rationale:** The final product authorizes one versioned actual-work grade while explicitly forbidding silent historical regrading and a second source of truth. Keeping contract version separate from algorithm version allows later algorithms to coexist with immutable historical values.
**Consequence:** Only prospective submission invokes the current calculation. Completion and history project stored values without rewriting them. Accepted or modified exception actions count as coherent handling; ignored or overridden actions remain recorded but do not waive contradictory effort/regression evidence, and exact exercise actions outrank session actions for that exercise. Performance comparisons normalize recorded source units for display while retaining raw provenance, keep resistance types and named variants separate, and do not derive estimated performance beyond 12 repetitions. Focused/public/build/package/privacy gates, mobile and desktop running-app verification, visual inspection, and independent review pass. Pinned-runtime, physical-device, real-data, hosted, and publication gates remain external.

## D-025 - M8 corrects the prospective actual-work grade without regrading history

**Status:** Accepted and verified locally at M8
**Decision:** D-024's prospective grade contract remains `comprehensive-fitness-workout-grade/2.0.0`, but new submissions now use successor algorithm `actual-work-rubric/1.1.0`. Version 1.1 preserves target/adaptation invariance and explicitly includes valid-RPE coverage in logging validity. Stored `1.0.0`, legacy, and missing historical grades remain unchanged.
**Rationale:** M8 verification found that the 1.0 calculation could make valid-RPE coverage share the valid-work denominator in a way that understated missing RPE, while the final contract requires logging completeness/validity and forbids plan-adherence scoring. Correcting the prospective algorithm is safer than silently changing stored results.
**Consequence:** Only a new submission receives 1.1. Boot, render, import, history editing, unit display, and migration paths never upgrade an existing grade. Substitution, reorder, legitimate set-count changes, and explicit adaptations remain neutral unless the actual completed observations themselves support a grade reason. D-024 remains the historical M7 checkpoint record; this decision is its prospective successor.

## D-026 - Preservation follows the owning-workout historical boundary

**Status:** Accepted and verified with synthetic migration fixtures at M8; representative protected-data replay remains external
**Decision:** Preservation-critical recommendation and override material is the immutable snapshot, resolved action, explicit handling, or override embedded in or attached to its owning submitted workout. Legacy top-level `recommendationHistory`, top-level `manualOverrides`, and `personalEvidencePackage` are retired global planner/evidence collections and are accepted/discarded by the compatibility decoder rather than recreated in current state or export.
**Rationale:** The final package requires preservation of submitted historical facts and snapshots while also requiring removal of active planner/evidence domains and duplicate recommendation sources. Treating unowned global collections as current history would recreate a second source of truth; deleting owning-workout facts would risk data loss.
**Consequence:** Current state has no global recommendation/evidence/override collection. Submitted workout facts, embedded snapshots, stored resolved actions and handling, historical grades, identity, roles, notes, duration, rest/readiness facts, and provenance remain immutable. Migration tests must prove both sides of this boundary before final acceptance.

## D-027 - Workout cloud copy is decommissioned while notification deletion remains

**Status:** Accepted for the M8 candidate; external service state unverified
**Decision:** The product no longer exposes, queues, authorizes, or accepts cloud workout copies. Workout upload and authorization endpoints return HTTP 410. Web Push registration/scheduling/delivery/revocation and bounded deletion of installation-scoped notification state plus residual legacy workout/mutation keys remain.
**Rationale:** Write-only workout copy provided no supported restore or cross-device job and created sensitive remote state. Rest notifications remain an approved capability, and safe deletion must retain the bearer until cleanup is terminal.
**Consequence:** Notification permission cannot enable workout upload. Settings has no upload control. Legacy cleanup may return HTTP 202 and continue in bounded retries; local clear-data fails closed while required remote deletion/cancellation authorization is unresolved. External Vercel/Upstash/QStash and physical-device behavior require fresh verification.

## D-028 - Comprehensive Fitness becomes a per-session coach

**Status:** Accepted by the owner on 2026-10-31; implementation and evaluation authorized; experimental activation gated; shadow integration subsequently implemented locally (D-029)
**Decision:** The app prescribes, for each workout, the load, target reps, and number of working sets for every exercise variant in the routine, and revises the not-yet-performed sets of an exercise after each completed set, as specified in [`coach/COACH_V1_CONTRACT.md`](coach/COACH_V1_CONTRACT.md). Fitbit recovery (sleep, HRV, resting HR) is retrieved through the Google Health API and shown as information; it may influence targets only after a separate evidence decision. At Erik's request, a "This was a deload" mark on each exercise and on the session excludes that work from progression, and an "Injured — skip" action on a planned session records injury gaps so the coach treats them as neutral.
**Rationale:** On 2026-10-31 Erik stated the product goal as an app that "looks and feels like the Strong app in certain circumstances, but it also acts as a coach" that uses his workouts, Fitbit recovery, and sets and reps "to determine dynamically what each workout should look like so that I am continually progressing for hypertrophic growth." That replaces the North Star premise that Erik makes ordinary progression decisions himself (`phase-1/REDESIGN_NORTH_STAR.md` §1, §9), on which D-011's deletion of normal prescriptions rested. Research and an exploratory check of Erik's 2023–2026 history support performance-driven progression and do not yet support recovery-driven adjustment.
**Supersedes, narrowly:** the normal-prescription prohibitions in D-010, D-011, and D-012; D-019 only where it limits live rules to pain/illness (its pain/illness action and its requirement that numeric thresholds be calibrated and independently reviewed remain); D-021 and D-022 only where they forbid the coach's own evaluation state; the factual-only prefill rules and the bans on normal reason text and wearable integration in `final/FINAL_REDESIGN_PRD.md`, `final/RECOMMENDATION_ENGINE_CONTRACT.md`, `final/FINAL_FEATURE_DISPOSITION.md` (B-03, C-04 to C-07, C-11, entry-prefill rows), and the acceptance items in `final/MIGRATION_AND_ACCEPTANCE_PLAN.md` that require ordinary sessions to stay silent.
**Retained:** D-011's ownership rule (only an explicit user edit changes a variant's rep range, target RPE, normal set count, rest, or increment; the coach writes a per-session layer only); one canonical resolver with exception validation intact; D-019's pain/illness advisory at highest priority; nonblocking logging; the actual-work grade (D-024/D-025) and completion rules (E-10); immutable submitted history (D-013, D-026); no badges, confidence meters, citations, mesocycles, or equipment gates; D-027 (no workout cloud copy).
**Consequence:** A versioned `session.coachingPrescription` layer, a pure coach module, a replay harness, a Strong-style set table (Previous column, tap-to-accept placeholders, set-type flags, auto-start rest timer), per-field actual provenance with RPE never prefilled, and a Google Health refresh token held encrypted by the existing Vercel functions with recovery values passed through, not stored server-side. Every coaching parameter remains an ASSUMPTION until replay, shadow mode, and independent review approve it; experimental activation requires those gates. This decision authorizes local implementation and evaluation only. It does not authorize commits beyond those Erik approves, push, merge, deployment, or publication, and it does not extend the 2026-10-31 approval to commit the August refresh.

## D-029 - Loaded Bar integration and shadow boundaries

**Status:** Orchestrator decisions 2026-11-03; implemented locally in shadow where verified. On 2026-11-04 Erik authorized a local commit and delegated the show-versus-hide call to Claude, who kept coach targets hidden (shadow) until the activation conditions below are met; the two NEEDS REVIEW items stay open.
**Decision:** Default to shadow with the activation gate closed; use proven comparable history only and owner-established increment units. Suspend affected coaching for the rest of a session on mid-session changes rather than rebase; switching an active prescribed session Off records `coach_off` until the next session Start. Treat deload as an exposure-level property across comparison and records. Quarantine invalid local coach metadata while strict import and backup reject invalid data atomically. Reconcile writes eligible targets only, never actual observations.
**Rationale:** Preserve factual logging and audit targets while keeping uncalibrated guidance hidden and avoiding unsafe inference about historical data or units.
**Consequence:** **NEEDS REVIEW for Erik and the coach workstream:** suspension is stricter than coach contract sections 6.1 and 7 for mid-session changes, and adoption of Strong/pre-coach history remains undecided. The governing coach contract is unchanged; neither decision opens the gate.

## D-030 - Outside-your-normal flag, suggested next actions, and recovery as context only

**Status:** Requested by the owner on 2026-11-12; contract amended the same day (`coach/COACH_V1_CONTRACT.md` §5A, §5B, §7, §8); reviewed by Astra (approve with changes, incorporated); implementation status is tracked in [`../ROADMAP.md`](../ROADMAP.md). Every number is an ASSUMPTION. The activation gate of D-029 stays closed.
**Decision:** The coach marks a completed working set whose rep count falls outside Erik's own normal range for that exact lift, and attaches a suggested next action for the rest of this session and a provisional preview of the next one. The flag compares a set with the same position last time, falling back to the usual change from the previous set, against a robust band built from his recent comparable history. A `below` flag can carry one concrete proposal (a lighter load for the next set, at most 15% down) or suggest treating the remaining sets as optional; an `above` flag asks only to confirm the entry. The next-session preview is the ordinary session-start rules run as if the workout ended now, and it may add "consider a deload"; the coach never marks a deload itself. Fitbit recovery enters the engine as context only: it produces a shadow record of what a candidate rule would have done and can change no target, code, reason, flag or suggestion.
**Rationale:** Erik asked on 2026-11-12 for a coach that "flags lifts outside normal bounds and suggests the next action for this session and the next one", with recovery "as context only" and deloads and injury skips excluded from progression. Keeping flags and suggestions advisory leaves the reviewed target rules of §4 and §5 untouched, so an uncalibrated flag cannot move a target. A local estimate over his Strong history showed the first draft of the rule would have flagged roughly one exposure in four; the adopted rule flags roughly one in twenty.
**Supersedes, narrowly:** `coach-concepts/LOADED_BAR_SPEC.md` §2 where it says v1 has no statistical bounds flag and no alternatives, and its §6.3 sequencing ("after replay calibration"): the flag is built now and stays hidden with everything else until calibration. All activation, arbitration and suspension requirements stand.
**Also decided:** stored prescriptions written by earlier engine versions are kept as frozen records validated against their own shape, never replayed or deleted because a newer engine is installed (before this, any engine update would have deleted every stored prescription at boot and with it the coach's proven history).
**Consequence:** Contract `comprehensive-fitness-coach/1.1.0` adds `bounds`, `nextAction` and `recoveryShadow` to the stored prescription. **NEEDS REVIEW for Erik:** (1) a flag's back-off is a suggestion he acts on by typing the load, not an automatic change to the bar; (2) the flag thresholds, to be re-read from the replay harness on a fresh Strong export; (3) flags and suggestions inherit D-029's unresolved mid-session suspension behavior.

## D-031 - Strong + Coach replaces the two-destination shell, engine 1.x rules and the open-ended gate

**Status:** Accepted by Erik on 2026-12-04 (drafted 2026-11-20 in M0 of [`coach/STRONG_COACH_PLAN.md`](coach/STRONG_COACH_PLAN.md)). The superseded parts of D-010 to D-030 listed below no longer govern new work. Every rule threshold in the plan remains an ASSUMPTION until the replay gates of plan §5 pass on unseen data.
**Decision:** The app becomes a Strong-style logger with a dynamic coach, as specified in the plan (product §1, coach rules §2 under contract `comprehensive-fitness-coach/2.0.0`, architecture §3, data safety §4, staged display §5) and built per [`prompts/OPUS_STRONG_COACH_HANDOFF.md`](prompts/OPUS_STRONG_COACH_HANDOFF.md). Four tabs (Coach, History, Start, Exercises) with a minimisable workout sheet; one scroll of all exercises with a plate strip; home shows the coach's plan first. The coach plans each exercise from last time's numbers, counts Strong-imported history as evidence, and is shown in stages A, B and C only after the named gates pass. Erik's answers of 2026-11-20 (plan §8) are part of this decision.
**Rationale:** Erik, 2026-11-19, asked for an app that "works like the application Strong, but includes dynamic coaching to steer me in the gym", and allowed removal of anything in the old app that no longer serves that purpose, with any kept UI defended. His history shows he logs in Strong, not in this app, and that engine 1.x's per-set +1 targets miss far more often than repeating last time (plan §0, F1-F4). The plan was replay-tested on his history and accepted with changes by an independent reviewer (plan §9).
**Supersedes:** the two-destination shell and hidden navigation during a workout (D-010, D-022); the letter grade for new workouts (D-015, D-024, D-025), while "never regrade history" stays and stored grades stay readable; the single resolver as coach authority and "normal sessions are silent" (D-012, and D-019 in part); one action at a time and no cards; the rest-timer-only notification scope; the fixed light theme; D-029's open-ended activation gate, its mid-session suspension and its exclusion of Strong history; D-030's rule that a suggestion may not change a row (Apply now does, by Erik's tap); the engine 1.x progression rules of `coach/COACH_V1_CONTRACT.md` §4-5; the ordered-classic-script architecture.
**Retained:** submitted history is immutable (the two exceptions are Erik's own history edit and a Strong reconciliation he previewed and confirmed, which keeps the superseded version in the import audit); the routine is his and the coach writes only a per-session layer and its own state; logging never blocks; no workout cloud copy (D-027); atomic validated import; stored engine 1.x prescriptions are kept and validated against their own shape, never replayed, migrated or deleted (D-030 "also decided"); old backup files stay importable (plan §8.9); the publishing and privacy rules in `AGENTS.md`.
**Consequence:** Nothing that changes stored data reaches the phone until M0's restore and migration matrix passes on Erik's real export (plan §4). New stored contracts — `coachingPrescription` 2.0 and one `coachState` record — enter a new backup version; older backups import with an empty `coachState`, and coach records of an unknown version survive load, export and restore untouched. Strong re-import becomes a reconciliation, never a replacement. Removals follow in M5 with proof that stored data still loads. Accepting this decision does not authorize commits, pushes, merges, deployment or publication.

## D-032 - Fresh start from Strong; the old app's stored data is left untouched

**Status:** Accepted by Erik on 2026-12-04.
**Context:** M0 needed a backup exported from the phone. The old app's export hangs on his phone: after export it re-renders Settings with the whole backup (about 15-20 MB of JSON for a history of his size) escaped into an on-screen text box, and a download link in an iPhone home-screen app is unreliable. Erik confirmed that nothing on the phone exists only in this app: every workout he cares about is in Strong (export through 2026-11-18).
**Decision:** The new app starts from a Strong import. It keeps its own storage record and never migrates, rewrites or deletes the old app's IndexedDB record (`comprehensive-fitness` / `state` / `app-data`) or its localStorage fallback and draft. Those stay on the device, unread by the new app's normal path, so returning to the old build restores the old app exactly.
**Supersedes, narrowly:** plan §4 steps 1-3 (phone backup, restore proof and in-place migration rehearsal) and the M0 "done when" clause that required them. The Strong reconciliation (plan §3, §4.6) and the date-ordering fix stand. D-031's "nothing that changes stored data reaches the phone until the matrix passes on his real export" is met by never changing the old stored data.
**Consequence:** A test must prove the new app's boot, import, save and clear-data paths never write or delete the old record. `data-migration.js` and `scripts/migration-rehearsal.js` are no longer on the release path; they stay until M5 removes them. Old backup files stay importable (plan §8.9). The old export defect is not fixed, since nothing on the phone needs rescuing; if that changes, a fix needs Erik's authorization to deploy.

## D-033 - Deloads prescribe by exercise type, and the coach may suggest them

**Status:** Accepted by Erik on 2026-12-04. Implementation **PARTIALLY IMPLEMENTED** locally (2026-12-04) in the Strong Coach app's preview engine (`app/lib/coach.js`). The deload prescriptions are always active when Erik taps a deload switch, with the coach preview on or off. The two suggestions appear only behind the coach-preview switch, which is off by default. The planned trigger uses a fixed 10 weeks rather than his usual spacing, and there is no injury record in the new app. Contract and engine docs are amended: [`coach/COACH_V1_CONTRACT.md`](coach/COACH_V1_CONTRACT.md) and [`../DECISION_ENGINE.md`](../DECISION_ENGINE.md).
**Context:** The Strong + Coach prototype added deload switches on each exercise and on the session. Erik asked for research-backed deload tactics that adapt to the exercise, and for the coach to suggest deloads. The evidence is thin:
- a coaches' Delphi consensus and an athlete survey: cut volume, keep frequency and exercise choice, often lighten the load and add reps in reserve, about a week every 5-6 weeks, often triggered by stalls or joint aches
- one controlled trial: a full week off cost lower-body strength but not muscle growth
- taper studies: keep intensity and cut volume to preserve maximal strength
- small recovery studies: multi-joint and heavy lifts recover more slowly than single-joint ones

The research summary and sources are in `redesign/strong-coach-prototype/NOTES.md`, "Deload tactics".
**Decision:** A deload keeps about half the working sets (rounded up), with the rest optional. Each kept set aims at set 1's reps minus a margin.
- **Compound lifts:** keep the load, about 3 reps short.
- **Isolation lifts:** about 10% lighter (rounded down to the load step), about 2 reps short.
- **Bodyweight lifts:** about 3 reps short.

The coach may suggest a deload in two ways, and Erik accepts or declines each one:
- **Planned, for the session:** when the time since the last deload reaches his usual spacing.
- **Reactive, for an exercise:** when a lift has gone 6+ sessions without a new best and its last 2 sessions were below that best.

Deload exposures stay excluded from every comparison, record and trend, as already contracted.
**Supersedes, narrowly:** COACH_V1_CONTRACT's deload targets "repeat the last non-deload result". The exclusion rules are unchanged.
**Consequence:** Before the real build ships deloads:
- COACH_V1_CONTRACT and `docs/DECISION_ENGINE.md` are amended with the type rule, the optional-set rule and the two triggers.
- The movement-type classification gets a source of truth: the exercise database's pattern fields, not a hard-coded list.
- Tests cover each type, the rounding, and that suggestions never fire on deload, injury or layoff exposures.

All thresholds are labelled **ASSUMPTION** until his data says otherwise.
