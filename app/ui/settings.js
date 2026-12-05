// Settings (prototype settingsView): theme, coach preview, units, plates and bar, default rest, lock-screen
// alerts and the no-workout reminder, data (backup, imports, clear) and About.

import { pushStatus } from "../lib/push.js";
import { app } from "./ctx.js";
import { esc, mmss } from "./format.js";
import { ic } from "./icons.js";
import { chip, sw } from "./parts.js";
import { PLATESET, inventory } from "./plates.js";

function equipHTML(state) {
  const u = state.settings.units, I = inventory(state, u);
  const chips = PLATESET[u].map((p) => '<button class="pchip num" data-act="plate" data-id="' + p + '" aria-pressed="' + !!I.have[String(p)] + '" aria-label="' + p + " " + u + ' plates">' + p + "</button>").join("");
  return '<h2 class="h2">Barbell and plates · ' + u + '</h2><div class="card" style="padding:4px 16px">'
    + '<div class="setrow"><span>Bar<span class="sub">Empty bar weight</span></span><div class="ctl"><button class="stp" data-act="bar" data-id="-1" aria-label="Lighter bar">−</button><span class="val num">' + I.bar + " " + u + '</span><button class="stp" data-act="bar" data-id="1" aria-label="Heavier bar">+</button></div></div>'
    + '<div class="setrow" style="border-bottom:0"><span>Plates you have<span class="sub">Tap to switch a size on or off. The plate strip uses only these.</span></span></div>'
    + '<div class="pchips">' + chips + "</div></div>";
}

function alertsHTML(state, ui) {
  const st = pushStatus();
  const on = !!state.settings.restAlerts && st.enabled;
  let note = "";
  if (!st.supported) note = "This browser cannot show lock-screen alerts. The in-app timer still works.";
  else if (st.needsInstall) note = "On iPhone, alerts need the app on the Home Screen: in Safari tap Share, then Add to Home Screen, and open it from there.";
  else if (st.permission === "denied") note = "Notifications are blocked for this app. Allow them in your phone’s settings.";
  const days = state.settings.reminderDays || 0;
  const opts = [0, 3, 4, 5, 7].map((d) => '<button data-act="remind" data-id="' + d + '" aria-pressed="' + (days === d) + '">' + (d ? d + " days" : "Off") + "</button>").join("");
  return '<h2 class="h2">Notifications</h2><div class="card" style="padding:4px 16px">'
    + '<button class="opt" data-act="rest-alerts" role="switch" aria-checked="' + on + '"' + (ui.pushBusy ? " disabled" : "") + '><span>Rest alerts on the lock screen<span class="sub">When a rest ends while the phone is locked or the app is in the background</span></span>' + sw(on) + "</button>"
    + (note ? '<p class="muted set-note">' + ic("info", "s") + "<span>" + esc(note) + "</span></p>" : '<p class="muted set-note">' + ic("info", "s") + "<span>On iPhone this needs the app added to the Home Screen.</span></p>")
    + (ui.pushMsg ? '<div class="hint warn" role="alert" style="margin:0 0 10px">' + esc(ui.pushMsg) + "</div>" : "")
    + '<div class="setrow" style="border-bottom:0"><span>Remind me after days without a workout<span class="sub">' + (on ? "Set again each time you finish a workout" : "Needs lock-screen alerts on") + "</span></span></div>"
    + '<div class="seg seg5" role="group" aria-label="Reminder">' + opts + "</div><div style=\"height:12px\"></div></div>";
}

export function settingsView() {
  const { state, ui } = app;
  const s = state.settings, kg = s.units === "kg";
  const seg = (v, l) => '<button data-act="theme" data-id="' + v + '" aria-pressed="' + ((s.theme || "system") === v) + '">' + l + "</button>";
  return '<main class="page"><header class="top"><button class="icon-btn" data-act="back" aria-label="Back">' + ic("back") + '</button><h1 class="small">Settings</h1></header>'
    + '<h2 class="h2">Appearance</h2><div class="seg" role="group" aria-label="Theme">' + seg("system", "System") + seg("light", "Light") + seg("dark", "Dark") + "</div>"
    + '<h2 class="h2">Coach ' + chip("Experimental", "exp") + '</h2><div class="card" style="padding:4px 16px"><button class="opt" data-act="coach-pref" role="switch" aria-checked="' + !!s.coach + '"><span>Coach preview<span class="sub">Experimental. Coach targets aren’t validated on your data yet. Off shows last time’s numbers.</span></span>' + sw(s.coach) + "</button></div>"
    + '<h2 class="h2">Units</h2><div class="seg two" role="group" aria-label="Units"><button data-act="units" data-id="lb" aria-pressed="' + !kg + '">Pounds (lb)</button><button data-act="units" data-id="kg" aria-pressed="' + kg + '">Kilograms (kg)</button></div>'
    + '<p class="muted" style="font-size:13px;margin:6px 2px 0">For new workouts. Each logged workout keeps the unit it was logged in; nothing is converted or rounded.</p>'
    + equipHTML(state)
    + '<h2 class="h2">Workout</h2><div class="card" style="padding:4px 16px"><div class="setrow"><span>Default rest<span class="sub">For exercises without their own rests yet</span></span><div class="ctl"><button class="stp" data-act="defrest" data-id="-15" aria-label="15 seconds less">−</button><span class="val num">' + mmss(s.defaultRest * 1000) + '</span><button class="stp" data-act="defrest" data-id="15" aria-label="15 seconds more">+</button></div></div></div>'
    + alertsHTML(state, ui)
    + '<h2 class="h2">Data</h2><div class="card roomy" style="padding:4px 16px">'
    + '<button class="opt" data-act="data-export"><span>Export backup<span class="sub">One file with every workout, template and setting</span></span></button>'
    + '<button class="opt" data-act="data-import"><span>Import backup<span class="sub">Replaces this app’s data with a Strong Coach backup. Asks first</span></span></button>'
    + '<button class="opt" data-act="import-strong"><span>Import from Strong<span class="sub">A Strong CSV export. Preview first; nothing is deleted</span></span></button>'
    + '<button class="opt danger" data-act="data-clear"><span>Clear this app’s data<span class="sub">Asks first. Export a backup before you do this</span></span></button></div>'
    + '<p class="muted" style="font-size:13px;margin-top:20px">Strong Coach · <span class="num">' + esc(ui.version) + "</span>. Your data stays on this phone.</p></main>";
}
