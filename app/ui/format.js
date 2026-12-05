// Formatting helpers shared by the views. Pure: no DOM, no storage.
// Loads are shown in the unit they were logged in; nothing is converted (APP_BUILD_SPEC §2).

import { daysBetween, localDate } from "../lib/model.js";

/** A name for a button label: at most `max` characters, with an ellipsis (the full name is shown above it). */
export function short(name, max = 26) {
  const s = String(name ?? "");
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function fmtN(n) { const v = Number(n); return Math.round(Number.isFinite(v) ? v : 0).toLocaleString("en-US"); }

/** A load or other measured number: at most 2 decimals, no trailing zeros. */
export function fw(n) {
  const v = Number(n);
  return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : "";
}

export const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const DOWL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const MONL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A local calendar date string (YYYY-MM-DD) as a local Date at midnight. */
export function dateOf(str) {
  const [y, m, d] = String(str || "").split("-").map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
}
export function fmtDate(str) { const d = dateOf(str); return DOW[d.getDay()] + " " + d.getDate() + " " + MON[d.getMonth()]; }
export function fmtShort(str) { const d = dateOf(str); return d.getDate() + " " + MON[d.getMonth()]; }
export function fmtLong(str) { const d = dateOf(str); return DOWL[d.getDay()] + " " + d.getDate() + " " + MONL[d.getMonth()]; }

export function todayStr() { return localDate(Date.now()); }
export function daysAgo(dateStr, today = todayStr()) { const n = daysBetween(dateStr, today); return Number.isFinite(n) ? Math.max(0, n) : null; }

export function mmss(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(ss).padStart(2, "0");
}

/** Duration from seconds: "52 min", "1 h 05 min". */
export function durTxt(sec) {
  const min = Math.max(1, Math.round((Number(sec) || 0) / 60));
  const h = Math.floor(min / 60), m = min % 60;
  return h ? h + " h " + String(m).padStart(2, "0") + " min" : m + " min";
}

export function ord(n) { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

export const EQUIP_LABEL = Object.freeze({ barbell: "Barbell", dumbbell: "Dumbbell", cable: "Cable", machine: "Machine", bodyweight: "Bodyweight", assisted: "Assisted", other: "Other" });
export function equipLabel(eq) { return EQUIP_LABEL[eq] || "Other"; }
export function isBodyweight(eq) { return eq === "bodyweight" || eq === "assisted"; }

/** "BW" for a bodyweight lift with no added load, and for 0 on an unknown-equipment lift (Strong's "Chin Up"). */
export function loadTxt(load, eq) { return (isBodyweight(eq) && !(Number(load) > 0)) || (eq === "other" && Number(load || 0) === 0) ? "BW" : fw(load ?? 0); }
export function setTxt(load, reps, eq) { return loadTxt(load, eq) + " × " + reps; }
/** "195 × 8, 7" when every set used one load, else "195 × 8, 205 × 6" (Terra r10: never imply one load). */
export function setsTxt(sets, eq) {
  if (!sets.length) return "";
  const same = sets.every((x) => loadTxt(x.load, eq) === loadTxt(sets[0].load, eq));
  return same ? loadTxt(sets[0].load, eq) + " × " + sets.map((x) => x.reps).join(", ") : sets.map((x) => setTxt(x.load, x.reps, eq)).join(", ");
}

export function restTxt(sec) { return sec > 0 ? mmss(sec * 1000) : "Off"; }
export function restRange(vals) {
  const v = vals.filter((x) => x > 0);
  if (!v.length) return "rest off";
  const lo = Math.min(...v), hi = Math.max(...v);
  return "rest " + (lo === hi ? restTxt(lo) : restTxt(lo) + "–" + restTxt(hi));
}

export function initials(name) { return (String(name || "").match(/\b[A-Za-z0-9]/g) || ["?"]).slice(0, 2).join("").toUpperCase(); }
export function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }
export function firstSentenceLower(text) { return String(text || "").split(".")[0].toLowerCase(); }

/** "2026-08-24 06:12:05" (a Strong start) as "Mon 24 Aug, 06:12". */
export function fmtStart(start) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(String(start || ""));
  return m ? fmtDate(m[1]) + ", " + m[2] : String(start || "");
}
