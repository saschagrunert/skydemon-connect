// The climb and the descent beside the hills: where they are less than 1,000 ft
// above the highest ground around, the flight's line is amber, and below that
// red.

/** @import { Choice, Ground } from "../planner.d.ts" */
/** @import { Frame, Shape } from "./types.d.ts" */

import { atMinute, blocks, lasts, samples } from "./flight.js";
import { CLEAR, hillsOf } from "./hills.js";
import { lerp } from "./geometry.js";
import { placesOf } from "./sky.js";
import { svg, through } from "./svg.js";

/** @typedef {"near" | "under" | null} Low */

/** So many ft above its airfield a flight is in the circuit, as webplan has it. */
const CIRCUIT = 1000;

/**
 * How low a flight is after so many minutes: null in level flight, where the
 * hills say it, see hillElements. By its airfields it is always near to the
 * ground: in the circuit nothing is said, or each takeoff would be low, and
 * above it the flight is near only to what is higher than half of its own height
 * above the field. How high that is the ground says, where nobody knows its
 * elevation: Choice.elev is 0 then.
 *
 * @param {Choice} pick
 * @param {Ground} ground
 * @param {number} minutes
 * @returns {Low}
 */
export function lowAt(pick, ground, minutes) {
  const all = blocks(pick);
  const at = all.findIndex(({ to }) => minutes <= to + 1e-6);
  const phase = all[at]?.phase;
  if (ground.ft.length === 0 || !phase || phase === "cruise") {
    return null;
  }
  const { nm, ft } = atMinute(pick, minutes);
  const above = ft - heightAt(ground, nm);
  const field =
    phase === "climb" && all.slice(0, at).every((one) => one.phase === phase)
      ? ground.ft[0]
      : phase === "descent" && all.slice(at).every((one) => one.phase === phase)
        ? ground.ft[ground.ft.length - 1]
        : -Infinity;
  const own = ft - field;
  if (own < CIRCUIT) {
    return null;
  }
  return above < 0 ? "under" : above < Math.min(CLEAR, own / 2) ? "near" : null;
}

/**
 * The ground so many NM from the start, as the hills are drawn: without the
 * obstacles, as every climb and descent gets past some at their height.
 *
 * @param {Ground} ground
 * @param {number} far
 */
function heightAt(ground, far) {
  const { nm } = ground;
  const ft = hillsOf(ground);
  const i = nm.findIndex((one) => one >= far);
  if (i <= 0) {
    return ft[i < 0 ? ft.length - 1 : 0];
  }
  return lerp(ft[i - 1], ft[i], (far - nm[i - 1]) / (nm[i] - nm[i - 1] || 1));
}

/**
 * The parts of the line that are low, over it: the same samples as its own, so
 * that they go along as it moves.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {Ground} ground
 */
export function lowElements(frame, pick, shape, ground) {
  if (!shape) {
    return [];
  }
  const lows = samples(pick).map(([minutes]) => lowAt(pick, ground, minutes));
  /** @type {{ low: Low, row: [number, number][] }[]} */
  const rows = [];
  placesOf(frame, shape.line).forEach((place, i) => {
    const low = shape.line[i][0] > shape.dry ? null : lows[i];
    const last = rows[rows.length - 1];
    if (last?.low === low) {
      last.row.push(place);
    } else {
      // From where the one before ends.
      rows.push({ low, row: last ? [...last.row.slice(-1), place] : [place] });
    }
  });
  return rows
    .filter(({ low, row }) => low && row.length > 1)
    .map(({ low, row }) =>
      svg("path", { class: `fd-line fd-${low}`, d: through(row) }),
    );
}

/** What is higher so near to the way isn't below it, NM: see Ground. */
const BESIDE = 5;

/**
 * For how long, in NM, a climb or a descent is below the hills, null for no
 * further than these may be beside it, as at many an airfield near to some.
 *
 * @param {Choice} pick
 * @param {Ground} ground
 * @returns {{ nm: number, phase: "climb" | "descent" } | null} the longer one of
 *   both
 */
export function dipOf(pick, ground) {
  // Without its aircraft there is no line.
  if (pick.path.length < 2) {
    return null;
  }
  const under = { climb: 0, descent: 0 };
  let last = 0;
  for (const [minutes] of samples(pick)) {
    const { nm } = atMinute(pick, minutes);
    const phase = blocks(pick).find(({ to }) => minutes <= to + 1e-6)?.phase;
    if (
      (phase === "climb" || phase === "descent") &&
      lowAt(pick, ground, minutes) === "under"
    ) {
      under[phase] += nm - last;
    }
    last = nm;
  }
  const phase = under.climb > under.descent ? "climb" : "descent";
  return under[phase] > BESIDE ? { nm: under[phase], phase } : null;
}

/**
 * How low it is there, in words, "" for not.
 *
 * @param {Choice} pick
 * @param {Ground} ground
 * @param {number} minutes
 */
export function lowWords(pick, ground, minutes) {
  if (minutes > lasts(pick)) {
    return "";
  }
  return {
    near: "less than 1,000 ft above the hills",
    under: "below the hills",
    none: "",
  }[lowAt(pick, ground, minutes) ?? "none"];
}
