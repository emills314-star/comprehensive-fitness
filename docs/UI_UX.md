# UI and UX

## Strong Coach app (`/app/`) - DEPLOYED 2026-12-05; phone acceptance open

**Visual reference:** the approved prototype `redesign/strong-coach-prototype/index.html` (approved by Erik 2026-12-04), its `NOTES.md` and `screenshots/`. The build keeps its markup, "Blue & Gold" tokens and interactions and removes its synthetic data and demo hooks. Theme follows the system, or Light or Dark from Settings. Build contract: [`redesign/coach/APP_BUILD_SPEC.md`](redesign/coach/APP_BUILD_SPEC.md) §4-5. The sections below this one describe the old app at `/`.

- **Tabs:** Coach, History, Start, Exercises. Settings opens from the gear on the Coach tab; lift pages open from Exercises, History and the workout. A lift page opened from the open workout (⋯ → History and records) has "Back to workout", which reopens the workout; from elsewhere, Back leaves the workout minimised.
- **Coach tab:** the plan card for the next workout, with the coach pick, the reason line and chips to pick another template. With no workouts (first run) it shows a welcome card with "Import from Strong" and "Start empty workout". With workouts but no templates it offers "Create templates" from recent workouts. During a workout it shows Resume. With the coach preview on, it also shows lift status, the lifts sheet and up to 3 notices, each with its facts, Apply and "Not now", and Undo after either.
- **Start tab:** templates with a preview sheet, an empty workout, and the template editor: name, exercises, warm-up and working sets, rep band, load step, equipment tag, superset and per-set rests. It validates the name, whole-number bands with lo ≤ hi, a step above 0, and at least one working set, and it keeps the last working set.
- **Workout sheet:** one scroll of all exercises. Each set row has Previous, load and reps placeholders (tap to accept), RPE and a check. Also available: set types W / N / D / F, add and delete set (every set can be deleted in a workout), notes carried from last time, supersets, substitute, reorder, an exercise picker with "Create exercise", and the plate strip ("On the bar now") from the bar and plates set in Settings. The sheet minimises to a bar above the tabs. The ⋯ menu holds the session deload switch, and with the preview on a per-workout Coach switch. The exercise menu holds the exercise deload switch.
- **Rest:** rest belongs to the exercise, per set position. A completed set starts its rest. The rest card shows a ring with −15 / +15 / Skip, and names the next row not yet done, in order, warm-ups included ("Next: Warm-up 2, 135 × 5", then "Set 1, …"). A lift whose working sets are all done is finished for this line even if a warm-up was left unchecked; the card moves on to the next lift (deliberate, Terra r14). Tapping a row's rest opens the rest picker, which saves for this set, for every set of that kind (warm-up or working), or for every set of the exercise, and writes through to the exercise's stored rests. When rest alerts are on and the app is hidden or the phone locks during a rest, a quiet lock-screen card (IMPLEMENTED LOCALLY v44, NEEDS REVIEW on iPhone) reads "Rest until 10:42", "Next: Bench Press · Set 3, 185 × 8" and "8 of 20 sets done"; it is a local notification, closed when the app is back. A web app cannot update it while hidden, so it gives the end time, not a live countdown (that needs a native Live Activity). When the rest ends the server's alert replaces it with sound and the worker words it from the card ("Go: Bench Press · Set 3, 185 × 8"); without a card the alert reads "Your next set is ready." with no exercise name.
- **One copy:** opening the app in a second tab or window shows "Strong Coach is open in another tab. Use it there. When that tab closes, this one opens it here." and nothing else until the first closes.
- **Finish:** the workout is saved before anything else happens; if saving fails, the workout stays open and the toast says so ("Not saved: … Your workout is still open; try Finish again."). A checked set whose reps or weight were erased afterwards stops Finish, which opens the workout on that field ("Bench Press: set 2 needs reps. Fix it or uncheck it."; bodyweight lifts need no weight). A lift with such a set cannot be swapped until it is fixed, because sets done before a swap become read-only; if an older workout already holds such a set from before a swap, Finish asks "Leave it out and finish?". While Finish is saving, the workout does not take edits (toast "Saving the workout…"). Then the hero, PR cards, and every lift compared with last time ("Lighter today" is never counted as a match in the headline); skipped lifts are listed as "Not done", and the headline never claims "every lift" when one was skipped. Then "Update the template?" when the workout differs from its template. The offer is read off the same plan Update writes (`templateUpdatePlan`), so it lists every change and nothing else: swaps (each workout entry remembers the template slot it started from, so a swap, a chain of swaps or a duplicate lift is matched to its own slot; with the same lift in the template twice the offer says which one in swaps, removals, counts and order, "the first Bench Press", "Bench Press (second)"), set and warm-up counts, added and removed lifts (a lift whose working sets were all deleted is removed), order and supersets. Deload exposures stay out of PRs.
- **History:** workout cards by week, an edit sheet for a past workout, and delete with Undo in a toast.
- **Exercises:** the list, lift pages with records, chart and history, and "Create exercise" (name, equipment, optional movement type).
- **Settings:**
  - Appearance (System / Light / Dark).
  - Coach preview switch, labelled Experimental.
  - Units (new workouts only; nothing is converted).
  - Barbell and plates per unit.
  - Default rest.
  - Notifications: rest alerts on the lock screen, with iPhone Home Screen guidance and a blocked-permission note; the reminder after Off / 3 / 4 / 5 / 7 days without a workout, which needs rest alerts on.
  - Data: export backup (download or share sheet), import backup (asks first; blocked while a workout is open, because it replaces everything, and checked again before and after replacing, so a workout opened meanwhile in another tab blocks or undoes it: "Backup not restored: a workout was opened meanwhile. Finish or cancel it first."; a tab that starts a workout after another tab replaced the data reloads it first: "Your data was replaced in another tab. Check the workout and start again."; a failed save leaves the current data unchanged), import from Strong (preview first; nothing is deleted; allowed while a workout is open, because it only adds and updates finished workouts and leaves the open one alone), clear this app's data (asks first).
- **First-run and Strong import:** pick the CSV; if the file does not state its unit, the app asks for one. The preview lists added, updated, skipped-as-edited and asked workouts; asked ones are decided one by one, kept by default. Then Apply, and an offer to make templates from workouts of the last 120 days, which Erik confirms. File contents stay in memory and never enter the DOM.
- **Coach-preview gating:**
  - **Preview off (default):** placeholders and Previous are last time's numbers. There are no goal lines, add-weight lines, status, notices or "Check this entry". The coach pick and the deload switches still work, and a deload shows its D-033 targets.
  - **Preview on:** blue coach numbers, goal lines, add-weight lines with Apply and Undo, re-anchored rows, "Check this entry", the in-workout "Deload suggested" card (until a working set is done), lift status and notices. A per-workout Coach switch in the ⋯ menu turns the workout back to last time's numbers. While it is off, a bar says so and weight added with Apply stays.

- **Input rules:** reps are whole numbers. A typed "12.5" stays visible while typing, 12 is stored and shown after leaving the field, and a one-time "Reps are whole numbers" note appears. RPE above 10 is refused with "RPE goes up to 10" and the previous value stays; negative values are refused. The History edit sheet has an RPE field under the same rules.
- **Keyboard:** Escape closes the open modal. In Create exercise opened from the picker it returns to the picker. With the workout open and nothing on top it minimises the workout; nothing is discarded. The template editor deliberately ignores Escape so unsaved edits are not lost to a stray key. Focus is trapped in open dialogs, including the workout sheet, and returns to the opener. **Double taps:** for 0.4 s after a sheet opens (or replaces another sheet), a tap at the same spot is treated as the second half of a double tap and ignored, so it cannot close the sheet or pick what lies under the finger. A tap elsewhere, or the same tap a moment later, works; a keyboard Enter is never held back. This is deliberate: a same-spot tap inside that window cannot be told apart from a double tap.
- **Feedback:** rest end plays a short three-tone chime (audio unlocked by the first tap); for the chime the page asks Safari for a "transient" audio session so music or an audiobook in headphones dips under it (v44, ASSUMPTION, NEEDS REVIEW on iPhone; silent mode mutes it). With the app closed or the phone locked the page cannot play sound: the lock-screen alert's sound is iOS's. A failed lock-screen request says why: no connection; registration expired, with the fix; or the server's error status. Rest and cancel warnings appear once per workout; the reminder warning appears at every Finish where it fails. The Strong import preview lists skipped-as-edited and updated workouts by name and start time (up to 20). Long names wrap or are shortened (Start buttons, toasts) and never widen a page.

**Verified on iPhone 2026-12-05:** install from Safari and lock-screen rest alerts with sound (silent mode mutes them). **Not verified:** a full real workout on the phone and behavior after suspension. The Playwright specs `tests/ui/app-*.spec.js` and 17 Terra screenshot QA rounds cover the browser; Astra's final review, re-review and final-check findings are addressed locally at v43; Astra confirmed v43 ready for the owner's deploy decision (see ROADMAP).

## Loaded Bar integration - PARTIALLY IMPLEMENTED locally, 2026-11-03

The active workout has a session header with **Session deload** and **Finish**, a focused exercise and equipment drawn at the displayed target. Bars show **EACH SIDE** and, when needed, a "can't load exactly" note; an unavailable target above bar weight uses the nearest lower loadable weight. Targets below bar weight show "lighter than the bar". A collar reason and plate-swap callout appear only when their qualifying visible target or revision exists. The exercise menu contains the equipment picker. Rep pips reflect typed reps and **Up next** follows workout order. The gold rest clamp projects the shared timer; when automatic rest is enabled, it starts after every completion, including the last.

The Strong-style table has SET / PREVIOUS / LB / REPS / RPE / check columns. Gray load and rep placeholders can be tapped to accept; RPE starts blank and its pad offers 6-10 in 0.5 steps, with keyboard entry available. The set-type sheet offers W, working, D and F and an exercise deload switch. Revised rows show "was" values and Undo when available; optional rows and collapsible warm-ups remain identifiable. Completed rows stay editable, and available checks permit manual completion order. Previous is factual and position/role matched.

History and Progress show Deload tags and distinguish deload trend points; injury skips appear as "Skipped - injured" entries. Deloads are excluded from comparisons and record calculations as described in [Decision engine](DECISION_ENGINE.md).

No coach-derived target, reason, revision or optional coached row is shown while the activation gate is closed; shadow/off retain factual Previous and local placeholders. In effective Show mode, suppressed, failed, suspended or factual-only rows have no fallback placeholders, equipment loads or RPE hints; Previous and typed logging remain available.

### Flag and next-action text - IMPLEMENTED LOCALLY behind the closed gate, 2026-11-12

Under the collar tag the focused exercise has a text-only slot. When the coach is shown and the latest completed set is flagged, it prints the flag sentence ("Set 2: 4 reps is below your usual range against last time (5 to 13 expected).") and, when there is one, the suggestion ("Suggest 175 lb for set 3 (-10 lb) to keep 8 reps." or "Suggest treating sets 3-4 as optional today."). A suggestion that only restates the collar tag's revision reason is not repeated. Once the exercise's planned working sets are all completed or skipped, a quieter line gives the next-session preview ("Next session: 185 lb x 9, 9, 8. …"), with "consider marking the next session a deload" when it applies; the line is omitted when the routine's targets for that exercise were edited during the workout. The slot is hidden when empty, adds no cards, badges, icons or sheets, and is never rendered in shadow or off mode, for a suspended or factual-only exercise, or while an exception is unresolved. With between-set changes off, the flag and suggestion lines are withheld and the next-session line remains. An archived prescription on an unfinished session shows no targets or guidance; logging continues.

**PLANNED:** a "Next time" list on the completed-workout summary; an Apply control for a proposed load (today Erik types it); visual review, baselines and a device check of these lines.

### Today and Settings - IMPLEMENTED LOCALLY

Today presents a planned workout card with equipment, start-target summaries and set counts. Its read-only preview shares the Start row projection, shows working rows and empty RPE, and offers Start. Shadow/off use factual targets; coach preview is temporary and passes through the resolver. A failed preview records a diagnostic without changing save or recovery state. No coach-derived value appears while the gate is closed.

**Worse than usual** records poor readiness on Start; an explicit readiness-sheet selection takes precedence. **Injured - skip** records the selected routine for today without starting a session and offers same-day Undo. After any skip today, Today presents the next scheduled occurrence even when a different routine was scheduled today; the chooser remains available. Future previews cannot record a skip. The pre-start sheet retains illness but removes pain; in-workout readiness retains both. The Last night hook currently renders nothing.

Settings offer Shadow and Off, a disabled Show option while the gate is closed, a between-set changes switch and lb/kg/Not set routine increment units. Equipment settings validate bar weights per unit, toggle standard plate denominations with reset, and list saved equipment corrections with Change and Reset.

Decorative plate search is capped at 30 plates per side, 64 inventory entries and 10,000 search visits; when a result cannot be established within the limits, a generic numeric block replaces the plate drawing. Rep pips render only for positive safe-integer targets up to 30. Large observations remain editable. Numeric-field blur followed by a button press preserves the intended action across rerender, requires the matching release, and cancels on drag or cancellation. Exercise-sheet Move/Remove controls include the exercise name, and the options disclosure retains its shared cue.

Visual acceptance, baseline acceptance and physical-device checks remain pending.

## Quiet Control refresh - HISTORICAL 2026-08-15 (active workout superseded above)

- Empty Today says **Choose your workout** and never says **Choose another workout** until a session exists.
- A polished rolling score card links to Progress → Exercises and labels the actual completed-session count when fewer than ten exist.
- The compact pinned active-session header visually centers the session name and owns the sole blue **Ready**/rest-countdown treatment.
- Completed set rows use a checkmark and restrained mint treatment; upcoming set checks are visibly gray and disabled.
- Every set row shows position-matched previous-session load, repetitions, and RPE when available.
- Progress switches between Sessions and Exercises; stable exercise IDs open one read-only exercise detail with no completed-session list.

## Active-session targeted improvements - HISTORICAL 2026-08-07 (presentation superseded above)

- Rest appears once in a compact pinned, safe-area-aware bar using shared timer state.
- Incomplete sets expose per-set rest editing; completion uses an icon and accessible label.
- Stable-identity exercise links open Progress and return with workout, current-set, timer, entered-data, and scroll context intact.
- The pinned session header owns the workout overflow menu; the bottom dock contains only progress, duration control, and Finish so menu actions are not duplicated.
- Readiness wraps on mobile and preserves “Not entered” versus soreness “Not recorded.”

## Metadata

- **Purpose:** Current navigation, screen, copy, interaction, and accessibility contract
- **Last verified:** 2026-08-15
- **Status:** **CORRECTED CANDIDATE VERIFIED LOCALLY; INDEPENDENT ACCEPTANCE BLOCKED**
- **Product authority:** [`redesign/final/FINAL_REDESIGN_PRD.md`](redesign/final/FINAL_REDESIGN_PRD.md)
- **Related:** [Project](PROJECT.md), [architecture](ARCHITECTURE.md), [decision engine](DECISION_ENGINE.md), [roadmap](ROADMAP.md)

## Product shell

Persistent navigation contains exactly:

1. **Today**
2. **Progress**

Routines and Settings are contextual screens and return to Today. Workout/exercise history is reached contextually from Progress or the active workout. An active workout is full-screen and hides persistent navigation.

Retired route hashes do not remain as hidden features. They normalize to Today. There is no Dashboard, Plan, More, Insights, Advanced, or persistent Routines tab. Progress intentionally owns a Sessions/Exercises mode switch and stable-ID exercise-detail query state.

The production product uses one fixed light presentation. There is no theme selector, color-package selector, or appearance-settings group.

## Today

With no loaded session, Today may show a planned card or the workout chooser as described above, alongside:

- one rolling ten-completed-session hypertrophy summary;
- the honest available completed-session count;
- the primary prompt **Choose your workout** when a chooser is needed;
- directly selectable workouts when applicable;
- optional **Log readiness**;
- at most one session exception when the canonical resolver permits it.

After a session is loaded, Today shows **Resume** and **Choose another workout**. The replacement wording never appears in the no-session state. A session with no logged/skipped/edited set, note, readiness, or recovery progress can be replaced directly; otherwise a clear confirmation is required before abandonment and replacement.

Start opens the active logger directly. There is no readiness, prescription-review, or confirmation step before normal Start.

If a progressed draft is active, the confirmation preserves Resume/Finish/cancel choices and names the requested replacement. Confirmed replacement removes only that draft and then loads the selected workout as a new session.

## Optional readiness

Readiness is secondary and skippable before or during the workout. Current inputs support:

- usual or meaningfully poor readiness in the sheet;
- soreness;
- explicit pain/injury during a workout;
- explicit illness;
- affected area when relevant;
- an optional note.

Skipping readiness never blocks Start, logging, timer use, submission, or Progress. Current live advice uses only explicit pain/injury or illness. Meaningfully poor readiness is stored as a factual deviation but does not currently produce a recommendation.

The empty readiness choice remains **Not entered**. The empty soreness choice is **Not recorded**, reflecting that soreness is an observation rather than a readiness judgment. Accessibility coverage identifies each radio within its named fieldset and retains the existing dialog focus trap.

## Active workout

The active screen prioritizes:

- complete exercise/variant name;
- stable set count/roles, rep range, target RPE, and rest;
- compact comparable prior performance;
- current set;
- load, repetitions, and RPE;
- shared rest state.

The focused exercise and set table above replace the earlier centered-header and disabled-upcoming-check presentation. Load and reps are blank actuals until entered or accepted; factual placeholders follow comparable previous performance, explicit routine defaults, then blank. Inputs preserve the row's unit. Touch targets and mobile input sizing remain accessibility requirements.

### Actual-work controls

The user can add, remove, or skip a set; reorder exercises; choose what to do next; substitute an exercise; create or name a custom variant; correct set role; and add exercise/session notes.

Changes apply to the current workout by default. Saving a suitable substituted exercise back to the source routine is a separate explicit action. Equipment metadata cannot disable selection, inputs, the timer, or submission.

### Prior performance

Previous facts match exact performance identity, resistance type, and stable row position/role in the most recent completed comparable session. Each row—set 1 to set 1, set 2 to set 2, and so on—shows load, repetitions, and RPE. Warm-ups may compare only with the same warm-up position and still do not qualify as progression evidence. Ambiguous or absent prior data is shown as unavailable rather than inferred.

### Rest

One shared rest control appears in the gold clamp after completed, non-skipped work. It:

- uses the exercise/role rest default;
- shows remaining time and overtime;
- supports adjustment and Skip/Finish;
- survives supported navigation, reload, and active-draft recovery;
- can schedule a Web Push notification where supported and permitted;
- remains functional in-app when notifications are unavailable or denied.

Physical-device suspension, lock-screen delivery, sound, vibration, and software-keyboard behavior remain device acceptance gates.

Status toasts do not capture taps outside an explicit action button. This keeps the pinned workout menu usable while an Undo/status message is visible without making the toast's explicit Undo action inert.

### Recovery

The active draft retains workout identity, exercises, order, entered set values, roles, notes, duration semantics, timer state, recovery facts, and immutable historical/action references. Browser Back returns to Today without deleting the draft, and Today exposes Resume.

## Canonical exception presentation

Ordinary sessions show no recommendation card. A direct pain/injury or illness record may show:

- one plain action;
- affected scope;
- one short reason;
- concise details on request.

The UI does not show confidence, severity, evidence weights, citations, detector lists, internal adjustment objects, or exact normal progression instructions. The warning is non-diagnostic, does not claim that continuing is safe, and does not block logging. Continue/modify/stop handling is explicit and stored on the workout.

## Completion

Finish uses one consequential-action confirmation. After submission, the result contains:

- one stored A-F actual-work grade;
- two or three factual reasons;
- at most three meaningful PR/progress highlights;
- the still-relevant canonical exception, if any;
- Done and contextual Progress actions.

There is no adherence breakdown, confidence/category presentation, plan-difference ledger, hypertrophy/volume/program score, achievement strip, notification setup, confetti, or active-session dock on the submitted result.

The current prospective grade writes algorithm `actual-work-rubric/1.1.0`. Stored earlier grades and algorithm versions render unchanged.

## Progress

Progress is one coherent destination with two top-level modes:

- **Sessions:** chronological submitted-session cards with session/workout name, date, duration, stored grade, supporting facts, notable PR where present, and detail navigation.
- **Exercises:** searchable exact exercise variants with current valid hypertrophy score, recent trend, latest performance, retained best e1RM where applicable, and stable-ID detail navigation.

Exercise detail makes the exact exercise name dominant, offers **Back to workout** when launched from an active session, retains active scroll/timer/entered state, shows one interpretable trend chart with inspectable source points, and presents a distinct estimated-1RM record/source/next-threshold card. It is read-only and has no replace-exercise or completed-session list.

A chart point reveals date, raw and display load/unit facts, repetitions, RPE, role, source session, notes, and provenance where present. Exact variants, resistance types, and roles stay separate. Older workouts remain reachable; a recent default never deletes or archives them.

There is no Dashboard, weekly-volume, fatigue, readiness, evidence, research-status, confidence, program-score, or PR-only destination. The Sessions/Exercises switch and narrowly scoped hypertrophy/e1RM displays are the approved Progress exception.

## Routines and Settings

Routines is secondary planning UI for the infrequent task of editing:

- routine/day names;
- ordered variants;
- set count and roles;
- rep minimum and maximum;
- target RPE;
- rest;
- duplication.

Settings is a secondary utility for:

- lb/kg display preference;
- timer sound/vibration/notification behavior;
- import/export;
- clear local data;
- remote installation deletion;
- privacy and support links.

Settings contains no workout cloud-copy control and no deleted-feature graveyard.

## Accessibility and responsive contract

- Primary verification includes approximately 390 × 844 and wider desktop layouts.
- Controls remain touch-sized, labelled, keyboard reachable, and focus visible.
- Dialogs trap focus, restore it sensibly, and make destructive consequences explicit.
- Active/completed/pending/skipped/warm-up distinctions do not rely on color alone.
- Long exercise names, large loads/repetition values, decimal RPE, empty states, errors, overrides, completion, and reduced-motion/forced-color behavior are covered by the final verification plan.
- Code inspection and desktop emulation do not replace rendered inspection or physical-device-only checks.

The dated M8 browser/a11y result was mobile 144 passed/15 configured skips and desktop 141 passed/18 configured skips. The corrective mobile project reproduced cleanly at 146 passed/15 configured skips/0 failures. Corrective desktop is **NEEDS REVIEW**: independent full-project reruns produced one and then two contention-sensitive failures across three tests that pass in isolation. Owner visual-baseline acceptance, hosted verification, and physical-device acceptance have not been claimed.

## Design system and review process

The **Design system** uses the fixed-light semantic roles and shared controls in `index.html`; it does not expose themes or color packages as product settings. The repository's **weekly UI/UX audit** remains an engineering process for navigation, touch targets, focus, responsive layout, and accessibility. **Visual regression** coverage protects current Today, Progress, Routines, Settings, active-workout, and completion states, but generated screenshots are evidence only; no owner baseline acceptance is claimed by M8 documentation.

## Historical design records

`docs/design/COMPLETE_REDESIGN_CONCEPTS.md`, `docs/design/REDESIGN_MIGRATION_BLUEPRINT.md`, Phase 1, and prior raster/mockup records remain historical evidence. They are not current UI authority and do not authorize deleted Plan, Dashboard, More, analytical Progress, theme-package, planner, confidence, or research surfaces.
