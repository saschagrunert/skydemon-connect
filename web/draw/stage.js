// The page's element for the drawing, with a layer for each part of it, in
// the order they cover each other.

import { html, svg } from "./svg.js";

/**
 * A layer a screen reader leaves out: what it shows, the slider and the
 * choices say.
 *
 * @param {string} [name] its class
 * @param {Element[]} children
 */
const mute = (name, ...children) =>
  svg("g", { class: name, "aria-hidden": "true" }, ...children);

/** What is pointed at, a slider for the keys. */
const plotOf = () =>
  svg("rect", {
    class: "fd-plot",
    rx: 6,
    role: "slider",
    tabindex: "0",
    "aria-label": "A place along the flight",
    "aria-valuemin": "0",
    // Until the flight is drawn, which says the place.
    "aria-valuenow": "0",
    "aria-valuetext": "The start",
  });

/** How many there were on the page, for the names of what each refers to. */
let stages = 0;

/** Wider than any drawing, px. */
const WIDE = { x: -100, y: -100, width: 9999, height: 9999 };

/**
 * The line, and what it lacks beside an arrow: a mask takes that from it, as
 * what is behind the line goes on there.
 */
function lineLayers() {
  const id = `fd-line-${++stages}`;
  const crumbs = svg("g", { class: "fd-late" });
  const mask = svg(
    "mask",
    { id, maskUnits: "userSpaceOnUse", ...WIDE },
    svg("rect", { ...WIDE, fill: "#fff" }),
    crumbs,
  );
  return { mask, line: svg("g", { mask: `url(#${id})` }), crumbs };
}

/** The sign of what opens large. */
export const LARGE = "M9.5 2.5h4v4M13 3 9.3 6.7M6.5 13.5h-4v-4M3 13l3.7-3.7";

/** What opens the drawing large, where the page does that. */
const largeButton = () =>
  html(
    "button",
    {
      type: "button",
      class: "fd-large",
      hidden: "",
      "data-do": "profile",
      "aria-label": "Open the profile large",
    },
    svg(
      "svg",
      { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": "true" },
      svg("path", { d: LARGE }),
    ),
  );

/**
 * The layers of the drawing.
 *
 * @param {HTMLElement} el
 */
export function stageOf(el) {
  const ground = mute();
  // The lines of 0 °C and of the sunset, with gaps for the words, too.
  const marks = mute();
  const others = mute();
  // The wind waits until the line has moved: on the pick's own above it.
  const wind = mute("fd-late");
  const ownWind = mute("fd-late");
  const peek = mute();
  // Of the gaps in the hairlines and the words those that wait until the
  // line has moved.
  const lateGaps = svg("g", { class: "fd-late" });
  const stillGaps = svg("g");
  // Over the gaps, which are in the page's colour: the night and the clouds,
  // and before them the air below the line, and the hills.
  const air = mute();
  const below = mute();
  const hills = mute("fd-hills");
  const way = mute();
  const { mask, line, crumbs } = lineLayers();
  const options = svg("g", { class: "fd-options", role: "radiogroup" });
  const stillWords = svg("g");
  const lateWords = svg("g", { class: "fd-late" });
  const legs = mute("fd-legs fd-late");
  const readout = mute("fd-readout");
  const plot = plotOf();
  // The same places at the fuel below: the slider has them for the keys.
  const bar = svg("rect", { class: "fd-bar", "aria-hidden": "true" });
  const picture = svg(
    "svg",
    {},
    mask,
    ground,
    marks,
    others,
    wind,
    peek,
    mute("", stillGaps, lateGaps),
    air,
    below,
    hills,
    way,
    ownWind,
    options,
    svg("g", { class: "fd-words" }, stillWords, lateWords),
    legs,
    readout,
    plot,
    bar,
  );
  const ask = html("div", { class: "fd-ask" });
  const large = largeButton();
  // It changes with the drawing's width and the reader's text size, but,
  // unlike el, not with what is drawn.
  const ruler = html("span", { class: "fd-ruler", "aria-hidden": "true" });
  el.classList.add("fd");
  el.replaceChildren(ask, picture, large, ruler);
  return {
    el,
    ask,
    large,
    picture,
    ruler,
    ground,
    marks,
    others,
    wind,
    ownWind,
    peek,
    stillGaps,
    lateGaps,
    air,
    below,
    hills,
    way,
    line,
    crumbs,
    options,
    stillWords,
    lateWords,
    legs,
    readout,
    plot,
    bar,
  };
}

/** @typedef {ReturnType<typeof stageOf>} Stage */
