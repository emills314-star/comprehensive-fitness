// Web Push client for the Strong + Coach app (APP_BUILD_SPEC §3.2).
//
// Reuses the existing backend: /api/push/config, /register, /schedule,
// /cancel, /revoke, and the new /api/push/reminder. The app at /app/ is its
// own installation: its id and bearer secret live under "sc:" localStorage
// keys and never touch the old app's identity.
//
// Fail-soft: every exported call resolves to a result object and never
// throws, so the in-app timer, sound and vibration keep working whatever
// happens here.
//
// D-027: no workout-derived text reaches the server. Rest alerts are sent
// with messageDetail "private" (the lock screen says "Your next set is
// ready."); the exercise name is sent only when the caller opts in with
// `includeName: true`. Workout, exercise and set ids are random ids.

const KEYS = Object.freeze({
  installationId: "sc:push:installationId",
  token: "sc:push:token",
  enabled: "sc:push:enabled",
  rest: "sc:push:rest",
  pendingRevoke: "sc:push:pendingRevoke",
  clearRetry: "sc:push:clearRetry"
});
const SW_SCOPE = "/app/";

let restInFlight = null; // Promise of the latest scheduleRest lifecycle

function storage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

function read(key) {
  try { return storage()?.getItem(key) ?? null; } catch { return null; }
}

function write(key, value) {
  try {
    if (value === null || value === undefined) storage()?.removeItem(key);
    else storage()?.setItem(key, String(value));
  } catch { /* storage full or blocked: the push simply stays off */ }
}

function randomId(prefix) {
  const uuid = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID().replace(/-/g, "") : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${prefix}_${uuid}`;
}

function installationId() {
  let id = read(KEYS.installationId);
  if (!id || !/^[A-Za-z0-9_-]{12,100}$/.test(id)) {
    id = randomId("sc");
    write(KEYS.installationId, id);
  }
  return id;
}

function fail(reason, extra = {}) {
  return { ok: false, reason, ...extra };
}

function isIos() {
  const nav = globalThis.navigator || {};
  return /iPad|iPhone|iPod/.test(nav.userAgent || "") || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
}

function isStandalone() {
  try {
    return globalThis.matchMedia?.("(display-mode: standalone)")?.matches === true || globalThis.navigator?.standalone === true;
  } catch { return false; }
}

async function api(path, body, method = "POST") {
  const token = read(KEYS.token);
  const response = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    cache: "no-store"
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

// navigator.serviceWorker.ready can stay pending forever when this page has
// no registration; look the registration up instead.
// Only Strong Coach's own registration counts: getRegistration("/app/") also returns the old app's root ("/")
// registration when /app/ has none, and its subscription must never be read or unsubscribed here (D-032;
// Astra final review).
async function registration() {
  const container = globalThis.navigator?.serviceWorker;
  if (!container) return null;
  try {
    const reg = await container.getRegistration(SW_SCOPE);
    if (!reg) return null;
    const scope = new URL(reg.scope, globalThis.location?.href || "http://localhost/");
    const here = globalThis.location ? new URL(globalThis.location.href) : null;
    if (scope.pathname !== SW_SCOPE || (here && scope.origin !== here.origin)) return null;
    return reg;
  } catch { return null; }
}

function postToWorker(message) {
  try { globalThis.navigator?.serviceWorker?.controller?.postMessage(message); } catch { /* no controller yet */ }
}

function urlBase64ToUint8Array(value) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((character) => character.charCodeAt(0)));
}

/** True when this browser can receive Web Push at all. */
export function pushSupported() {
  const g = globalThis;
  return Boolean(g.navigator?.serviceWorker && "PushManager" in g && "Notification" in g);
}

/**
 * What the Settings screen needs to show.
 * @returns {{supported: boolean, needsInstall: boolean, permission: string, enabled: boolean}}
 */
export function pushStatus() {
  const supported = pushSupported();
  return {
    supported,
    needsInstall: isIos() && !isStandalone(),
    permission: supported ? String(globalThis.Notification.permission) : "unsupported",
    enabled: read(KEYS.enabled) === "1" && Boolean(read(KEYS.token))
  };
}

/**
 * Asks permission, subscribes through /app/sw.js and registers with the
 * server. Call from a user gesture (iOS requires it).
 * @param {object} [state] app state; unused today, kept for the spec signature
 * @returns {Promise<{ok: true} | {ok: false, reason: string, message?: string}>}
 */
export async function enablePush(state) {
  try {
    if (!pushSupported()) return fail("unsupported", { message: "This browser cannot show lock-screen alerts." });
    if (isIos() && !isStandalone()) return fail("install", { message: "Add Strong Coach to your Home Screen from Safari, then turn alerts on." });
    if (globalThis.Notification.permission === "denied") return fail("denied", { message: "Notifications are blocked. Allow them in Settings, Notifications, Strong Coach." });
    let config;
    try {
      const response = await fetch("/api/push/config", { headers: { Accept: "application/json" }, cache: "no-store" });
      config = response.ok ? await response.json() : { configured: false };
    } catch { return fail("offline", { message: "Connect to the internet to turn alerts on." }); }
    if (!config?.configured || !config.publicKey) return fail("unconfigured", { message: "The notification service is not set up." });
    const permission = globalThis.Notification.permission === "granted" ? "granted" : await globalThis.Notification.requestPermission();
    if (permission !== "granted") return fail(permission === "denied" ? "denied" : "dismissed", { message: "Notifications were not allowed." });
    const reg = await registration();
    if (!reg?.pushManager) return fail("no-worker", { message: "The app's service worker is not ready yet. Reload and try again." });
    const subscription = (await reg.pushManager.getSubscription())
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(config.publicKey) });
    const register = () => api("/api/push/register", { installationId: installationId(), subscription: subscription.toJSON() });
    let result;
    try {
      result = await register();
    } catch (error) {
      // A stale identity (e.g. deleted server-side) cannot be reauthorized: start a new one.
      if (error.status === 401 || error.status === 410) {
        write(KEYS.installationId, null); write(KEYS.token, null);
        result = await register();
      } else throw error;
    }
    if (result?.token) write(KEYS.token, result.token);
    if (!read(KEYS.token)) return fail("no-token", { message: "The notification service did not authorize this device." });
    write(KEYS.enabled, "1");
    write(KEYS.pendingRevoke, null);
    write(KEYS.clearRetry, null); // this identity is in use again: a later retry must not remove it
    return { ok: true };
  } catch (error) {
    return fail("error", { message: String(error?.message || "Notification setup failed.") });
  }
}

function canSchedule() {
  return read(KEYS.enabled) === "1" && Boolean(read(KEYS.token)) && pushSupported()
    && globalThis.Notification.permission === "granted" && globalThis.navigator?.onLine !== false;
}

function rememberedRest() {
  try { return JSON.parse(read(KEYS.rest) || "null"); } catch { return null; }
}

/**
 * Schedules the lock-screen alert for a rest that ends at `endsAt` (epoch ms),
 * replacing any earlier one.
 * @returns {Promise<{ok: boolean, reason?: string, notificationId?: string}>}
 */
export function scheduleRest({ workoutId, exerciseId, setId, exerciseName, endsAt, includeName = false } = {}) {
  const lifecycle = (async () => {
    if (restInFlight || rememberedRest()) await cancelRest("replaced");
    if (!canSchedule()) return fail("off");
    const timerId = randomId("r");
    const record = { timerId, workoutId, notificationId: "", canceled: false };
    write(KEYS.rest, JSON.stringify(record));
    try {
      const result = await api("/api/push/schedule", {
        installationId: installationId(),
        notificationId: timerId,
        workoutId, exerciseId, setId,
        timerVersion: 1,
        restEndTime: Math.round(Number(endsAt)),
        exerciseName: includeName && typeof exerciseName === "string" ? exerciseName.slice(0, 120) : "Workout",
        messageDetail: includeName ? "exercise-set" : "private"
      });
      const current = rememberedRest();
      if (current?.timerId === timerId) write(KEYS.rest, JSON.stringify({ ...current, notificationId: result.notificationId || "" }));
      return { ok: true, notificationId: result.notificationId || timerId, status: result.status };
    } catch (error) {
      return fail(error.status ? "server" : "offline", { status: error.status || 0 });
    }
  })();
  restInFlight = lifecycle;
  lifecycle.finally(() => { if (restInFlight === lifecycle) restInFlight = null; });
  return lifecycle;
}

// ---------- lock-screen rest card (local only) ----------
//
// An installed web app on iOS cannot show a live countdown on the lock screen (that needs a native Live
// Activity). The closest it can do: when the page is hidden during a rest, it shows a quiet local notification
// with the rest's end time and the next set. It never leaves the phone, so D-027 holds: the server still sends
// only "Your next set is ready.", and the worker words that alert from this card when it is still there.
// The card shares the rest alert's tag, so the alert replaces it (with sound) when the rest ends.

export const REST_CARD_KIND = "rest-card";
let cardRegistration = null; // looked up while the page is visible: on hide there may be no time for it

export function restTag(workoutId) { return `fitness-rest-${workoutId}`; }

/** Looks up the registration ahead of time, so showRestCard can run at once when the page hides. */
export async function primeRestCard() {
  if (!cardRegistration) cardRegistration = await registration();
  return Boolean(cardRegistration);
}

function clockText(ms) {
  try { return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); } catch { return ""; }
}

/**
 * The card's wording. `next` is {name, set} (the rest card's "Next" line) or null; `progress` is
 * {done, total} work sets.
 */
export function restCardText({ endsAt, next = null, progress = null } = {}) {
  const until = clockText(endsAt);
  const title = until ? `Rest until ${until}` : "Resting";
  const nextLine = next ? `Next: ${next.name}${next.set ? ` · ${next.set}` : ""}` : "Next: finish when you're ready";
  const lines = [nextLine];
  if (progress && progress.total > 0) lines.push(`${progress.done} of ${progress.total} sets done`);
  const alert = next ? `${next.name}${next.set ? ` · ${next.set}` : ""}` : "";
  return { title: title.slice(0, 80), body: lines.join("\n").slice(0, 240), alert: alert.slice(0, 240) };
}

/**
 * Shows (or replaces) the quiet lock-screen card for the running rest. Only with rest alerts on and
 * notification permission granted. Resolves to true when shown.
 */
export async function showRestCard({ workoutId, endsAt, next = null, progress = null } = {}) {
  try {
    if (!workoutId || !(Number(endsAt) > Date.now())) return false;
    if (read(KEYS.enabled) !== "1" || globalThis.Notification?.permission !== "granted") return false;
    const reg = cardRegistration || (cardRegistration = await registration());
    if (!reg || typeof reg.showNotification !== "function") return false;
    const text = restCardText({ endsAt, next, progress });
    await reg.showNotification(text.title, {
      body: text.body,
      tag: restTag(workoutId),
      renotify: false,
      silent: true,
      icon: "/app/icons/icon-192.png",
      badge: "/app/icons/icon-192.png",
      data: { kind: REST_CARD_KIND, workoutId, endsAt: Number(endsAt), alertBody: text.alert, url: "/app/" }
    });
    return true;
  } catch { return false; }
}

/** Closes any rest card (the page is back, or the rest was cleared). Rest-complete alerts stay. */
export async function clearRestCard() {
  try {
    const reg = cardRegistration || (cardRegistration = await registration());
    if (!reg || typeof reg.getNotifications !== "function") return;
    const shown = await reg.getNotifications();
    shown.filter((n) => n.data && n.data.kind === REST_CARD_KIND).forEach((n) => n.close());
  } catch { /* nothing to clear */ }
}

/**
 * Cancels the scheduled rest alert, if any (rest skipped, adjusted, workout
 * finished or discarded). Waits for an in-flight schedule first.
 */
export async function cancelRest(reason = "canceled") {
  try {
    const pending = restInFlight;
    restInFlight = null;
    if (pending) await pending.catch(() => undefined);
    const record = rememberedRest();
    write(KEYS.rest, null);
    if (!record) return { ok: true, reason: "none" };
    postToWorker({ type: "SC_CANCEL_REST", ids: [record.timerId, record.notificationId].filter(Boolean) });
    if (!read(KEYS.token) || !record.workoutId) return { ok: true };
    await api("/api/push/cancel", {
      installationId: installationId(), workoutId: record.workoutId,
      notificationId: record.notificationId || record.timerId, timerVersion: 1, reason: String(reason).slice(0, 64)
    });
    return { ok: true };
  } catch (error) {
    // 409/410: already stale or revoked, nothing left to cancel.
    if ([409, 410].includes(Number(error?.status))) return { ok: true };
    return fail(error?.status ? "server" : "offline", { status: error?.status || 0 });
  }
}

/**
 * Schedules (or replaces) the "no workout for N days" reminder. Call on
 * every Finish. `days` 0 cancels. The server caps the delay at 7 days.
 */
export async function scheduleReminder(days) {
  const count = Math.floor(Number(days) || 0);
  if (count <= 0) return cancelReminder();
  if (!canSchedule()) return fail("off");
  try {
    const result = await api("/api/push/reminder", { installationId: installationId(), days: Math.min(count, 30) });
    return { ok: result.status === "scheduled", status: result.status, dueAt: result.dueAt || null };
  } catch (error) {
    return fail(error?.status ? "server" : "offline", { status: error?.status || 0 });
  }
}

/** Cancels the reminder (setting turned off, or alerts disabled). */
export async function cancelReminder() {
  if (!read(KEYS.token)) return { ok: true, reason: "none" };
  try {
    const result = await api("/api/push/reminder", { installationId: installationId(), action: "cancel" });
    return { ok: true, status: result.status };
  } catch (error) {
    if ([401, 410].includes(Number(error?.status))) return { ok: true, status: "revoked" };
    return fail(error?.status ? "server" : "offline");
  }
}

/**
 * Turns alerts off: cancels the reminder and any rest alert, unsubscribes,
 * and revokes the server subscription. The installation id and bearer are
 * kept so a later enable reuses them and remote deletion stays possible.
 */
export async function disablePush() {
  write(KEYS.enabled, null);
  await cancelRest("push-disabled").catch(() => undefined);
  await cancelReminder().catch(() => undefined);
  try {
    const reg = await registration();
    const subscription = await reg?.pushManager?.getSubscription?.();
    if (subscription) await subscription.unsubscribe();
  } catch { /* server revocation below is authoritative */ }
  if (!read(KEYS.token)) return { ok: true };
  try {
    await api("/api/push/revoke", { installationId: installationId() });
    write(KEYS.pendingRevoke, null);
    return { ok: true };
  } catch {
    write(KEYS.pendingRevoke, "1");
    return fail("pending", { message: "Alerts are off on this phone. The server will be told when you are back online." });
  }
}

/**
 * The credentials a pending server revocation needs. Clear this app's data keeps them (and only them) when turning
 * alerts off could not reach the server, so the retry still can (Astra re-review). They hold no workout data.
 */
export function pendingRevokeIdentity() {
  const token = read(KEYS.token), id = read(KEYS.installationId);
  return read(KEYS.pendingRevoke) === "1" && token && id ? { installationId: id, token } : null;
}
export function keepPendingRevoke(identity) {
  if (!identity) return;
  write(KEYS.installationId, identity.installationId);
  write(KEYS.token, identity.token);
  write(KEYS.pendingRevoke, "1");
  write(KEYS.clearRetry, "1"); // kept only for the retry: removed once the server is told (Astra final check)
}

/** Retries a revocation that could not reach the server. Call on start-up and on "online". */
export async function retryPendingRevoke() {
  if (read(KEYS.pendingRevoke) !== "1" || read(KEYS.enabled) === "1") return { ok: true };
  const id = installationId(), token = read(KEYS.token);
  try {
    await api("/api/push/revoke", { installationId: id });
    // Only the revocation this call made is done: if another identity became pending meanwhile, it stays pending
    // with its credentials for its own retry (Astra confirmation).
    if (read(KEYS.installationId) !== id || read(KEYS.token) !== token) return { ok: true };
    write(KEYS.pendingRevoke, null);
    if (read(KEYS.clearRetry) === "1") { write(KEYS.installationId, null); write(KEYS.token, null); write(KEYS.clearRetry, null); }
    return { ok: true };
  } catch { return fail("pending"); }
}
