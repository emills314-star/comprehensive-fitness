// "On the bar now" plate strip (prototype plateStrip): a greedy fill per side from the plates he owns,
// using the bar and plates set in Settings for the workout's unit. Loads are never converted.

export const PLATESET = Object.freeze({ lb: [45, 35, 25, 10, 5, 2.5, 1.25], kg: [25, 20, 15, 10, 5, 2.5, 1.25] });
const PGU = {
  lb: { 45: [11, 50], 35: [10, 44], 25: [9, 38], 10: [7, 28], 5: [6, 21], 2.5: [5, 15], 1.25: [4, 12] },
  kg: { 25: [12, 52], 20: [11, 50], 15: [10, 44], 10: [8, 34], 5: [6, 24], 2.5: [5, 17], 1.25: [4, 12] }
};

export function inventory(state, unit) {
  const u = unit === "kg" ? "kg" : "lb";
  const p = state.settings.plates && state.settings.plates[u];
  return { unit: u, bar: p && Number.isFinite(p.bar) ? p.bar : u === "kg" ? 20 : 45, have: (p && p.have) || {} };
}

export function perSide(state, unit, load) {
  const I = inventory(state, unit);
  if (!(load > I.bar)) return { ps: [], rem: 0 };
  let rem = Math.round(((load - I.bar) / 2) * 100);
  const out = [];
  PLATESET[I.unit].forEach((p) => {
    if (!I.have[String(p)]) return;
    const c = Math.round(p * 100);
    while (rem >= c && out.length < 30) { out.push(p); rem -= c; }
  });
  return { ps: out, rem: rem / 100 };
}

export function sideTxt(ps, rem, unit) { return "each side " + (ps.join(" + ") || "empty") + (rem > 0 ? " (" + rem + " " + unit + " short)" : ""); }

export function plateStrip(state, unit, load, prevLoad, caption) {
  const I = inventory(state, unit);
  const P = perSide(state, unit, load), ps = P.ps, prev = prevLoad ? perSide(state, unit, prevLoad).ps.slice() : null, G = PGU[I.unit];
  let h = '<div class="strip"><div class="plates" role="img" aria-label="Each side: ' + (ps.join(" + ") || "empty bar") + '"><span class="shaft"></span><span class="collar"></span>';
  ps.forEach((p) => {
    let isNew = false;
    if (prev) { const i = prev.indexOf(p); if (i >= 0) prev.splice(i, 1); else isNew = true; }
    h += '<span class="pl' + (isNew ? " new" : "") + '" title="' + p + '"><i style="--w:' + G[p][0] + "px;--h:" + G[p][1] + 'px"></i></span>';
  });
  h += '<span class="sleeve"></span></div><div class="cap">' + caption(ps, P.rem) + "</div></div>";
  return h;
}
