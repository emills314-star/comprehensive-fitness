# Rest notification backend

## Status and boundary

- **Last code review:** 2026-08-01
- **Notification contract:** **IMPLEMENTED LOCALLY**
- **Workout cloud copy:** **REMOVED / HTTP 410**
- **Legacy remote workout cleanup:** **IMPLEMENTED LOCALLY, BOUNDED AND RESUMABLE**
- **Production/device status:** **NEEDS REVIEW**
- **Strong Coach inactivity reminder (`/api/push/reminder`):** **DEPLOYED 2026-12-05 (`f71d9c7`, PR #12)**; served by `schedule.js` through a `vercel.json` rewrite. A synthetic hosted schedule and cancel succeeded (QStash accepted the message); a reminder delivered to a phone is **NEEDS REVIEW**
- **Redis Lua script defect (since `a8d4166`, 2026-07-12):** **FIXED AND DEPLOYED 2026-12-05**; on hosted Redis a synthetic registration, reminder cancel and installation delete succeeded. **VERIFIED ON IPHONE 2026-12-05:** a rest alert scheduled from the installed app reached the lock screen (signature verified on delivery) and played the notification sound once the phone was off silent mode
- **QStash credentials refreshed, 2026-12-05:** the production `QSTASH_TOKEN` was invalid (every publish failed with `unable to authenticate: invalid token`, HTTP 502 to the app); the owner copied the current EU-region token and signing keys into Vercel and redeployed
- **Hosted Redis replaced, 2026-12-05:** Upstash deleted the free database (`devoted-slug`, us-east-2) after 14 days without requests, so every Redis call failed ("The service could not complete this request."). Production now uses the existing database `notable-hog-183014` (us-east-1); old installation records were lost and phones register again. Its REST token was captured in an agent's screenshot while being set; the owner decided not to rotate it (2026-12-05)
- **Weekly keepalive:** **IMPLEMENTED LOCALLY, 2026-12-05.** A Vercel cron (`vercel.json`, Mondays 15:00 UTC) calls `/api/push/config?keepalive=1`; from the cron runner only (its user agent, or the `CRON_SECRET` bearer when set) it writes `cf:keepalive` (40-day expiry), so the database is never idle 14 days. `scripts/test-push-keepalive.js` covers it. A hosted cron run is **NEEDS REVIEW**

Comprehensive Fitness can use Web Push for background rest alerts. Foreground timers and the local IndexedDB workout log continue to work when the backend is unavailable.

The product no longer uploads workout/session/exercise/set mutations. `/api/sync/workout` and workout-copy authorization reject new use with HTTP 410. Notification permission does not imply workout upload because there is no current upload capability or setting.

Bounded cleanup remains for legacy workout and mutation keys that may already exist remotely. Installation deletion also remains so the user can revoke notification registration and delete the installation-scoped remote record.

## Lua script defect - FIXED 2026-12-04; DEPLOYED 2026-12-05

From `a8d4166` (2026-07-12) every Redis Lua script in `api/push/schedule.js`, `cancel.js`, `deliver.js`, `register.js` and `api/install/delete.js` began with a `-- tag` comment line and was built with `[...].join(";")`. That makes each whole script one line, which the leading `--` turns into a comment, so `EVAL` returned nil instead of running. Every step that relies on one of those scripts (scheduling, delivery claims, cancellation, registration and deletion) got nil where it expects a status. Rest alerts, for the old app as well, have very likely failed in production since 2026-07-12. This is reasoned from Lua semantics and the code, **not observed on hosted Redis**. The existing tests mock Redis and did not execute the scripts.

The fix joins every such script with `"
"`. `scripts/test-push-lua-scripts.js` scans every tagged script under `api/` (19 at present, including the reminder's) and fails on any other join or on a script with no executable line. Hosted verification, a registration and a delivered test push after an authorized deploy, is **NEEDS REVIEW**.

## Strong Coach inactivity reminder - IMPLEMENTED 2026-12-04; DEPLOYED 2026-12-05

The app at `/app/` registers its own installation through `/api/push/register` (id and bearer under `sc:` localStorage keys) and reuses `/api/push/schedule` and `/api/push/cancel` for rest alerts. Those are sent private by default: no exercise name, per D-027. The next-set wording on the lock screen comes from a local card the page leaves when it hides (v44, `app/lib/push.js` `showRestCard`); the worker reads it when the alert arrives, and it never reaches the server.

`/api/push/reminder` (`api/_lib/reminder-endpoint.js`, shared logic in `api/_lib/reminder.js`). It is not a separate Vercel function: the Hobby plan allows 12 per deployment, so `vercel.json` rewrites the path to `/api/push/schedule?endpoint=reminder` and `schedule.js` hands the request to the reminder handler. `scripts/test-app-push-reminder.js` checks the rewrite and the 12-function limit:

- `POST { installationId, days }` schedules or replaces the one reminder for an installation. `POST { installationId, action: "cancel" }` or `DELETE { installationId }` cancels it.
- It is authorized like `/api/push/schedule` (installation bearer) and rate limited to 180 an hour per installation.
- `days` must be a whole number from 1 to 30, and is capped at 7. QStash `notBefore` is now + days. The app sends 3, 4, 5 or 7 and replaces the reminder on every Finish.
- A replacement deletes the earlier QStash message where possible; a token check makes any stale message inert.
- Delivery goes through `/api/push/deliver` with `kind: "reminder"`. Rest-timer payloads never carry `kind`. The notification has the fixed title "Strong Coach", the fixed body "It's been N days since your last workout.", and opens `/app/`. The server stores and sends only the day count; no workout content (D-027). Immediately before the provider call, `reminder_delivery_confirm_v1` rechecks the installation, the reminder token and this attempt's claim, so a reminder canceled, replaced or revoked after the claim is not sent; a request already handed to the provider is outside that guarantee. `/api/push/revoke` resolves each active rest timer by its installation-scoped key (legacy key as fallback), as cancellation does, and gives the canceled record the timer retention.

| Purpose | Redis key | Retention |
| --- | --- | --- |
| Inactivity reminder (one per installation) | `cf:timer:{installationId}:reminder` | 8 days (7-day cap plus one) |

The record is added to `cf:timers:{installationId}`, so installation deletion discovers, revokes and deletes it like a rest timer. Tests: `scripts/test-app-push-reminder.js`, with Redis and QStash mocked.

## Services and trust boundaries

- Vercel Functions host `/api/push/*`, `/api/install/delete`, and cleanup-only legacy `/api/sync/consent`.
- Upstash QStash schedules delayed calls to `/api/push/deliver`; delivery verifies the QStash signature.
- Upstash Redis stores installation authorization, push subscription, scoped timer state, deletion cursors, and bounded legacy-cleanup state.
- `web-push` encrypts notification payloads with VAPID.
- There is no account authentication, cloud workout history, cross-device continuity, or restore API.
- Authorization is a random per-installation bearer secret. Redis stores only its hash.

The browser never receives VAPID private keys, QStash signing keys, or Redis credentials.

## Environment variables

Deployment configuration uses:

```text
PUBLIC_APP_URL=https://example.com
VAPID_SUBJECT=mailto:you@example.com
VAPID_PUBLIC_KEY=generated-public-key
VAPID_PRIVATE_KEY=generated-private-key
QSTASH_TOKEN=from-upstash-qstash
QSTASH_CURRENT_SIGNING_KEY=from-upstash-qstash
QSTASH_NEXT_SIGNING_KEY=from-upstash-qstash
UPSTASH_REDIS_REST_URL=from-upstash-redis
UPSTASH_REDIS_REST_TOKEN=from-upstash-redis
WEB_PUSH_ALLOWED_ORIGINS=https://additional-provider.example
```

Never print or store values in source, docs, work logs, screenshots, or test artifacts. `WEB_PUSH_ALLOWED_ORIGINS` is optional and accepts only safe HTTPS push-provider origins. `PUBLIC_APP_URL` must be a safe HTTPS root origin outside local development.

## Current storage

| Purpose | Redis key | Retention |
| --- | --- | --- |
| Installation authorization, subscription, lifecycle, and deletion cursor | `cf:install:{installationId}` | rolling 180-day TTL; deletion continuation refreshes the tombstone |
| Global installation registry | `cf:installations` | membership removed at completed deletion |
| Scoped timer | `cf:timer:{installationId}:{scopedTimerId}` | 7 days |
| Legacy timer compatibility during deletion | `cf:timer:{notificationId}` | bounded discovery/cleanup |
| Active timer pointer | `cf:active:{installationId}:{workoutId}` | timer lifecycle |
| Timer index | `cf:timers:{installationId}` | corresponding record lifecycle |
| Bounded deletion work set | `cf:delete:{installationId}:keys` | deletion lifecycle |

Legacy `cf:workout:*`, `cf:mutation:*`, and their per-installation indexes are cleanup inputs only. No current endpoint creates new workout or mutation payloads.

## Scheduling, cancellation, and delivery

1. `/api/push/register` validates an allowed push endpoint and creates or refreshes an active installation.
2. `/api/push/schedule` writes authoritative timer state before publishing to QStash.
3. `/api/push/deliver` verifies the QStash signature, acquires a short-lived claim, and checks installation status, timer identity/version, and active pointer.
4. Delivery confirms the same state again immediately before Web Push.
5. `/api/push/cancel` revokes Redis state and the claim before best-effort scheduler cleanup.

Scheduling transmits only the notification facts needed for the rest alert and return navigation: installation/timer identity, workout/exercise/set identifiers, exercise/upcoming-set label, and completion time. Private message detail changes the visible body but does not remove required routing facts.

The client records cancellation before awaiting an in-flight schedule and reconciles late schedule responses. Ambiguous cancellation remains durably queued rather than being reported as confirmed.

An already-dispatched Web Push network request cannot be recalled. Cancellation and deletion revoke its claim so it cannot commit success, retry, or resurrect state. User-facing copy must not promise perfect recall after dispatch.

## Notification revocation

Disabling notifications:

- disables local notification use;
- unsubscribes the browser where possible;
- calls server revocation when authorized and online;
- retains a retry marker when server revocation cannot be confirmed;
- never deletes local workouts.

Foreground in-app timer behavior remains available when notifications are denied, unsupported, offline, or revoked.

## Installation deletion and legacy cleanup

`/api/install/delete` moves an authorized installation to `deleting`, revokes active delivery use, and processes indexed plus bounded compatibility cleanup.

If cleanup remains, it returns HTTP 202 with a retryable continuation. The client:

- retains the exact installation ID and bearer while deletion is pending;
- honors `Retry-After`;
- prevents overlapping continuations;
- resumes after reload or reconnection;
- clears the local credential only after terminal `deleted`;
- blocks confirmed local clearing while remote cleanup is unresolved, so the required bearer is not orphaned.

The cleanup path removes legacy workout/mutation keys in bounded pages. The cleanup-only `/api/sync/consent` accepts only disable/cleanup requests; enable requests receive HTTP 410.

Local clear-data and remote installation deletion are distinct consequences. Confirmed local clearing must complete required notification cancellation/deletion coordination before it removes local app data.

## Verification

Local verification should include:

- notification registration/config contracts;
- schedule/replace/cancel/version races;
- delivery claims and invalid-subscription behavior;
- offline cancellation/revocation retry;
- resumable installation deletion;
- bounded legacy workout/mutation cleanup;
- rejection of workout-copy authorization and uploads;
- privacy scan and API security checks.

External verification is separate and dated. Confirm current environment configuration without printing values, config response, registration/test delivery, schedule/cancel races, deletion completion, Redis/QStash cleanup, and physical iPhone lock-screen behavior.

Repository state cannot prove current Vercel, Upstash, QStash, Apple/Google push-provider, billing/plan, or physical-device behavior. No external service mutation is authorized by this documentation update.
