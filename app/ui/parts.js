// Small shared markup pieces from the prototype: chips, evidence pills, sheet heads and menu rows.

import { esc } from "./format.js";
import { ic } from "./icons.js";

export function chip(text, kind) { return '<span class="chip ' + kind + '">' + esc(text) + "</span>"; }

/** "[data] your last 6 sessions" -> "Your data · your last 6 sessions" pill; "[lit] ..." -> "Research · ..."; "[conv] ..." -> "Convention · ...". */
export function evPill(t) {
  const m = /^\[(data|lit|conv)\]\s*(.*)$/.exec(t);
  if (!m) return '<span class="epill">' + esc(t) + "</span>";
  return '<span class="epill ' + m[1] + '">' + ic(m[1] === "data" ? "chart" : "book", "s") + (m[1] === "data" ? "Your data" : m[1] === "conv" ? "Convention" : "Research") + (m[2] ? " · " + esc(m[2]) : "") + "</span>";
}

export const EXP = () => chip("Experimental", "exp");

/** Sheet head: grab handle, title (+ context line, already escaped), round close button. */
export function head(title, sub) {
  return '<span class="grab2" aria-hidden="true"></span><div class="mh"><h2>' + esc(title) + (sub ? '<span class="mhs">' + sub + "</span>" : "") + '</h2><button class="icon-btn" data-act="close-modal" aria-label="Close">' + ic("close") + "</button></div>";
}

/** One menu row: icon tile, title, optional subtitle, optional trailing element. Title and sub are HTML. */
export function mi(o) {
  return '<button class="mi' + (o.danger ? " danger" : "") + '" data-act="' + o.act + '"' + (o.id !== undefined && o.id !== null ? ' data-id="' + esc(o.id) + '"' : "") + (o.attrs || "") + (o.disabled ? " disabled" : "") + ">"
    + '<span class="mic ' + (o.tone || "") + '">' + (o.k ? o.k : ic(o.icon, "s")) + '</span><span class="mtx"><b>' + o.title + "</b>" + (o.sub ? "<span>" + o.sub + "</span>" : "") + "</span>" + (o.right || (o.chev ? ic("next", "s chev") : "")) + "</button>";
}
export function grp(...rows) { return '<div class="mgroup">' + rows.join("") + "</div>"; }
export function sw(on) { return '<span class="switch' + (on ? " on" : "") + '"></span>'; }
