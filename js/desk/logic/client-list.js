// desk/logic/client-list.js — pure: the brokerage's checklist of which coverage rows
// clients see. Kept for each state as what differs from the starting list.
import { BANDS, isShown, rowsIn, startsShown, tickKey } from "../../keep/logic/coverage-details.js";

// `choices` with one row turned on or off.
export function withChoice(choices, band, key, on) {
  const next = { ...choices };
  if (on === startsShown(band)) delete next[key]; else next[key] = on;
  return next;
}

export function panelCount(panel, choices) {
  const all = BANDS.flatMap((b) => rowsIn(panel, b).map((e) => isShown(b, tickKey(panel.asset, e.key), choices)));
  return { shown: all.filter(Boolean).length, total: all.length };
}

// What a save would change for clients: the rows they lose and the rows they gain,
// each with why hiding it needs a second look, where the panel says so.
export function changes(panels, before, after) {
  const hides = [], shows = [];
  for (const panel of panels) for (const band of BANDS) for (const e of rowsIn(panel, band)) {
    const tick = tickKey(panel.asset, e.key), was = isShown(band, tick, before), is = isShown(band, tick, after);
    if (was && !is) hides.push({ key: e.key, asset: panel.asset, ask: e.ask || "" });
    if (!was && is) shows.push({ key: e.key, asset: panel.asset, ask: "" });
  }
  return { hides, shows };
}
