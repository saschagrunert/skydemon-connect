/**
 * What an aircraft does at an altitude, by its values in SkyDemon: a line
 * for each of its powers, then its climb and its descent. The altitude is
 * picked here, and all of it follows.
 */

/** @import { AircraftPage, Lack, Performance, PowerFigures, PowerGap } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { App, Look } from "./types.d.ts" */

import { cell, cells } from "./cells.js";
import { fill, h, refill } from "./dom.js";
import { classes, dot, link } from "./parts.js";
import {
  clock,
  feet,
  listed,
  number,
  tenth,
  valueText,
  weight,
} from "./text.js";

/** A name of a power that is this long has a line of its own on a phone. */
const LONG = 6;
/** With these the name has it too: their figures take the room of it. */
const WIDE = ["IG", "lb"];

/** What stands at an altitude that isn't the pilot's own step. */
const LEVEL_OF = {
  "": "",
  flight: "planned",
  pick: "as on Plan",
  last: "picked last",
  simbrief: "SimBrief's",
};
/** The same of a power: SimBrief's plan has no name for its own. */
const POWER_OF = { ...LEVEL_OF, simbrief: "like SimBrief's" };

/**
 * What stands at a power that is planned, "" for another.
 *
 * @param {Performance} performance
 * @param {string | null} name
 */
export const powerOf = ({ plannedPower, powerOf: whose }, name) =>
  name !== null && name === plannedPower ? POWER_OF[whose] : "";

/**
 * How far below the lowest altitude SkyDemon has a power at it counts as set
 * there, ft: many begin at 1,000 or 2,000 ft, and a true airspeed is 2 % less
 * a 1,000 ft.
 */
const NEAR_FT = 1000;

/** How high a block is at most, and at least, px. */
const HIGHEST = 30;
const LOWEST = 4;

/** What a block means. */
export const BLOCKS =
  "A block is as long as the time and as high as the burn: its area is the fuel.";

/**
 * How a value is said that isn't there: a dash, and why, aloud.
 *
 * @param {string} [why] "" where it stands beside it
 */
export const dash = (why = "") =>
  h(
    "span",
    { class: "none" },
    h("span", { "aria-hidden": "true" }, "–"),
    why && h("span", { class: "sr" }, why),
  );

/**
 * What a step changes, with the room for all it may be: that lies there too,
 * unseen and unsaid, so that no step moves what stands below.
 *
 * @param {Child} now
 * @param {Child[]} all
 */
export const steady = (now, all) =>
  h("div", { class: "steady" }, h("div", null, now), roomOf(all));

/** @param {Child[]} all */
const roomOf = (all) =>
  h(
    "div",
    { class: "room", "aria-hidden": "true" },
    all.map((one) => h("div", null, one)),
  );

/**
 * A part of the page that follows its steps, see AircraftView.update: the
 * buttons stay what they are, so that they keep the focus, and what is read
 * out is only what they changed.
 *
 * @typedef {{ element: HTMLElement, show(page: AircraftPage): void }} Stepped
 */

/**
 * One less, one more: two buttons with the value between them.
 *
 * @param {string} name as button's
 * @param {string} label of both
 * @param {[string, string]} words what a screen reader calls the buttons
 * @param {HTMLSelectElement} [list] all values, to pick one from: it lies
 *   unseen over the value, which has a sign of it
 */
export function stepper(name, label, words, list) {
  const output = h("output");
  // As wide and as high as any of its values, so that no step moves it.
  const room = h("div", { class: "room", "aria-hidden": "true" });
  const [less, more] = words.map((word, i) => {
    let act = /** @type {(() => void) | null} */ (null);
    const element = h(
      "button",
      {
        type: "button",
        "data-do": `${name}-${i === 0 ? "less" : "more"}`,
        "aria-label": word,
        onclick: () => act?.(),
      },
      i === 0 ? "−" : "+",
    );
    return {
      element,
      /** @param {(() => void) | null} next what it does, null at the end */
      set(next) {
        act = next;
        // Not disabled, or it would lose the focus there.
        element.setAttribute("aria-disabled", String(next === null));
      },
    };
  });
  return {
    element: h(
      "div",
      { class: `step ${name}`, role: "group", "aria-label": label },
      less.element,
      h("div", { class: "at" }, output, room, list),
      more.element,
    ),
    /**
     * @param {string[]} all its values, or the longest of them
     * @param {string} value
     * @param {string} whose what stands below it, "" for nothing
     * @param {(() => void) | null} down
     * @param {(() => void) | null} up
     */
    show(all, value, whose, down, up) {
      refill(
        output,
        value,
        (whose || list) &&
          h("small", null, whose, list && [" ", h("i", { class: "opens" })]),
      );
      refill(
        room,
        all.map((one) => h("span", null, one)),
      );
      less.set(down);
      more.set(up);
    },
  };
}

/**
 * The buttons for the altitude, and the list of all. step has the page
 * follow.
 *
 * @param {Look} look
 * @param {() => void} step
 */
export function levelStepper(look, step) {
  const to = (/** @type {number} */ ft) => {
    look.levelFt = ft;
    step();
  };
  const list = h("select", {
    "data-do": "level",
    "aria-label": "Altitude",
    onchange: () => to(Number(list.value)),
  });
  const { element, show } = stepper(
    "level",
    "Altitude",
    ["Lower", "Higher"],
    list,
  );
  return {
    element,
    /** @param {Performance} performance */
    show({ levelFt, levelsFt, plannedFt, levelOf, lowerFt, higherFt }) {
      const whose = (/** @type {number} */ ft) =>
        ft === plannedFt ? LEVEL_OF[levelOf] : "";
      refill(
        list,
        levelsFt.map((ft) =>
          h(
            "option",
            { value: ft },
            [feet(ft), whose(ft)].filter(Boolean).join(", "),
          ),
        ),
      );
      list.value = String(levelFt);
      show(
        [feet(highestOf(levelsFt))],
        feet(levelFt),
        whose(levelFt),
        lowerFt === null ? null : () => to(lowerFt),
        higherFt === null ? null : () => to(higherFt),
      );
    },
  };
}

/** @param {number[]} levelsFt */
export const highestOf = (levelsFt) => levelsFt[levelsFt.length - 1];

/**
 * The performance of an aircraft alone, or beside SimBrief's.
 *
 * @param {App} app
 * @param {Look} look
 * @param {() => void} step
 * @returns {Stepped}
 */
export function performancePart(app, look, step) {
  const level = levelStepper(look, step);
  const body = h("div");
  const head = h("div", { class: "ph" }, h("h2", null, "Performance"));
  return {
    element: h("section", { class: "perf" }, head, body),
    show(page) {
      const { performance, beside } = page;
      if (!performance?.powers.length) {
        fill(body, withoutCruise(), gapWords(performance?.gaps ?? []));
        return;
      }
      if (!level.element.isConnected) {
        head.append(level.element);
      }
      level.show(performance);
      fill(
        body,
        tooHigh(
          performance,
          beside === "simbrief" ? "plan" : "flight",
          "its ceiling",
        ),
        powersPart(
          app,
          look,
          performance,
          (page.tanks?.usable.length ?? 0) > 0,
          page.weights?.payload ?? null,
        ),
        changesPart(performance),
        restPart(performance),
      );
    },
  };
}

/**
 * A sentence of what to look at.
 *
 * @param {Child[]} words
 */
export const toLookAt = (...words) =>
  h("p", { class: "most" }, h("span", null, dot(), words));

/**
 * That the altitude planned isn't the one shown, as nothing gets there.
 *
 * @param {Performance} performance
 * @param {string} whose
 * @param {string} ceiling
 */
export const tooHigh = ({ plannedFt, levelsFt }, whose, ceiling) =>
  plannedFt !== null &&
  plannedFt > highestOf(levelsFt) &&
  toLookAt(`The ${whose}'s ${feet(plannedFt)} is above ${ceiling}.`);

/**
 * That nobody can fly as long as full tanks last.
 *
 * @param {number | null} payload with full tanks, below 0 for too heavy
 * @param {Child} [whose] of whose tanks, where it isn't the only one
 */
export const tooHeavy = (payload, whose = null) =>
  payload !== null &&
  payload < 0 &&
  toLookAt(
    whose ? [whose, "'s full tanks"] : "Full tanks",
    ` are ${weight(-payload)} too heavy, even with nobody aboard.`,
  );

/** @type {Record<PowerGap["without"], string>} */
const WITHOUT = {
  airspeed: "no airspeed",
  burn: "no burn",
  both: "neither an airspeed nor a burn",
};

/**
 * Which powers aren't there, and what to fill in for them.
 *
 * @param {PowerGap[]} gaps
 * @param {Child} [whose] of whose powers, where it isn't the only one
 */
export function gapWords(gaps, whose = null) {
  if (gaps.length === 0) {
    return null;
  }
  const [{ without, levelFt }] = gaps;
  return toLookAt(
    whose && [whose, "'s "],
    listed(gaps.map(({ name }) => powerName(name))),
    gaps.length > 1
      ? " aren't here: each lacks an airspeed or a burn in SkyDemon."
      : [
          ` isn't here: it has ${WITHOUT[without]}`,
          levelFt !== null && ` at ${feet(levelFt)}`,
          " in SkyDemon.",
        ],
  );
}

const withoutCruise = () =>
  toLookAt(
    "SkyDemon has no cruise with a speed and a burn for it. ",
    "The planner can't count a flight with it until you set one there.",
  );

// ---- The powers

/**
 * Whether a name of them is too long for a phone's columns.
 *
 * @param {PowerFigures[]} powers
 */
export const isLong = (powers) =>
  powers.some(({ name }) => name.length >= LONG);

/**
 * A power's name, whose percentage stays on its line.
 *
 * @param {string} name
 */
export const powerName = (name) => name.replaceAll(" %", "\u00a0%");

/**
 * That the altitude is beyond all those SkyDemon has a power at, "" where it
 * isn't.
 *
 * @param {PowerFigures} power
 * @param {number} levelFt
 */
export function beyond({ fromFt, topFt }, levelFt) {
  if (topFt !== null && levelFt > topFt) {
    return `values up\u00a0to\u00a0${feet(topFt)}`;
  }
  return fromFt !== null && levelFt < fromFt - NEAR_FT
    ? `values from\u00a0${feet(fromFt)}`
    : "";
}

/**
 * All that beyond says of a power from the lowest altitude to the highest.
 *
 * @param {PowerFigures} power
 * @param {number[]} levelsFt
 */
export const endsOf = (power, levelsFt) =>
  [levelsFt[0], highestOf(levelsFt)]
    .map((ft) => beyond(power, ft))
    .filter(Boolean);

/**
 * The head of a column: one without words, the bars', is none for a screen
 * reader, as its cells are none, see figures.
 *
 * @param {readonly [text: string, name: string]} head
 */
const columnHead = ([text, name]) =>
  h(
    "th",
    {
      role: "columnheader",
      scope: "col",
      class: name,
      "aria-hidden": text === "" && "true",
    },
    name === "n" ? h("span", { class: "sr" }, text) : text,
  );

/**
 * @param {App} app
 * @param {Look} look
 * @param {Performance} performance
 * @param {boolean} hasFull whether the size of its tanks is known
 * @param {number | null} payload with them full
 * @returns {Child}
 */
function powersPart(app, look, performance, hasFull, payload) {
  const { powers, near, unit, levelsFt } = performance;
  const { narrow, tiny } = app.room;
  const shown = look.all
    ? powers
    : powers.filter(({ name }) => near.includes(name));
  // Those that aren't set at each altitude say so once it is there.
  const ends = powers.some((one) => endsOf(one, levelsFt).length > 0);
  const apart = narrow || WIDE.includes(unit) || ends || isLong(powers);
  const tall = tiny || unit === "IG" || (narrow && unit === "lb");
  const [longest, highest] = blocksOf(powers);
  return [
    h(
      "table",
      {
        // Its cells stand in a grid on a phone: it stays a table aloud.
        role: "table",
        class: classes(
          "pw",
          apart && "apart",
          apart && tall && "tall",
          !hasFull && "dry",
          ends && "ends",
        ),
      },
      h(
        "thead",
        { role: "rowgroup" },
        h(
          "tr",
          { role: "row" },
          HEADS.slice(0, hasFull ? undefined : -1).map(columnHead),
        ),
      ),
      h(
        "tbody",
        { role: "rowgroup" },
        shown.map((power) =>
          h(
            "tr",
            { role: "row", class: powerOf(performance, power.name) && "on" },
            powerHead(performance, power),
            figures(performance, power, hasFull, longest, highest),
          ),
        ),
      ),
    ),
    powers.length > near.length &&
      h(
        "p",
        { class: "more" },
        link(
          "powers",
          look.all
            ? `Only ${near.length} powers`
            : `All ${powers.length} powers`,
          () => {
            look.all = !look.all;
            app.draw();
          },
        ),
      ),
    tooHeavy(payload),
    gapWords(performance.gaps),
    h(
      "p",
      { class: "fine" },
      powers.length > 1 && h("span", { class: "wide-only" }, BLOCKS, " "),
      hasFull && `Full tanks: ${fullWords(performance.lacks, STILL)}. `,
      flatWords(powers),
      ends && NEAREST,
    ),
  ];
}

/**
 * The head of a power's row: its name, whose it is, and from or up to where
 * SkyDemon has it if the altitude is beyond that.
 *
 * @param {Performance} performance
 * @param {PowerFigures} power
 */
function powerHead(performance, power) {
  const { levelFt, levelsFt } = performance;
  const whose = powerOf(performance, power.name);
  const note = (/** @type {string} */ end) => [
    end && dot(),
    // Never empty, or its line would stand otherwise beside the name.
    [whose, end].filter(Boolean).join(", ") || "\u00a0",
  ];
  const ends = endsOf(power, levelsFt);
  const end = beyond(power, levelFt);
  return h(
    "th",
    { role: "rowheader", scope: "row" },
    power.name
      ? h("span", { class: "of" }, powerName(power.name))
      : h("span", { class: "sr" }, "Cruise"),
    ends.length > 0
      ? h("small", null, steady(note(end), ends.map(note)))
      : whose && h("small", null, whose),
  );
}

/** @type {[string, string][]} */
const HEADS = [
  ["Power", "n"],
  ["True airspeed", "s"],
  ["Burn", "b"],
  ["", "bl"],
  ["100 NM take", "h"],
  ["Full tanks last", "f"],
];

/**
 * The longest time and the highest burn, which a block is the share of.
 *
 * @param {PowerFigures[]} powers
 */
const blocksOf = (powers) => [
  Math.max(...powers.map(({ kt }) => 1 / kt)),
  Math.max(...powers.map(({ burn }) => burn)),
];

/**
 * A thin line below a figure, as long as its share of the most there is: a
 * phone has no room for the blocks. The figure says the same.
 *
 * @param {number} of
 */
const share = (of) =>
  h("i", { class: "share", style: { width: `${Math.round(80 * of)}%` } });

/**
 * A block for the time and the burn, of the longest and the highest there
 * is. The figures beside it say the same.
 *
 * @param {number} long the share of the longest, 1 for that
 * @param {number} high
 * @param {number} [most] its height at most, px
 */
export const block = (long, high, most = HIGHEST) =>
  h("i", {
    class: "blk",
    "aria-hidden": "true",
    style: {
      width: `${(long * 100).toFixed(1)}%`,
      height: `${Math.max(LOWEST, high * most).toFixed(1)}px`,
    },
  });

/**
 * A power's cells behind its name.
 *
 * @param {Performance} performance
 * @param {PowerFigures} power
 * @param {boolean} hasFull whether there is a column for it
 * @param {number} longest
 * @param {number} highest
 */
function figures({ unit, powers }, power, hasFull, longest, highest) {
  const { kt, burn, perUnit, hundred, full } = power;
  // There is nothing a single block could be longer than.
  const alone = powers.length === 1;
  const quickest = Math.max(...powers.map((one) => one.kt));
  const td = (/** @type {string} */ name, /** @type {Child[]} */ ...content) =>
    h("td", { role: "cell", class: name }, content);
  return [
    td("s", large(kt, "kt"), !alone && share(kt / quickest)),
    td(
      "b",
      large(burn, `${unit}/h`),
      small(perUnit, `NM/${unit}`),
      !alone && share(burn / highest),
    ),
    // Told by the figures beside it: no column of the table for a screen
    // reader, which would find its head and each of its cells empty.
    h(
      "td",
      { role: "cell", class: "bl", "aria-hidden": "true" },
      !alone && block(1 / kt / longest, burn / highest),
    ),
    td("h", h("b", null, clock(hundred.min, false)), small(hundred.fuel, unit)),
    hasFull &&
      td(
        "f",
        full
          ? [large(full.min, "min"), small(full.nm, "NM")]
          : [dash(), h("small", null, notEnough())],
      ),
  ];
}

/** @typedef {import("../planner.d.ts").Value["unit"]} Unit */

/**
 * @param {number} amount
 * @param {Unit} unit
 */
const text = (amount, unit) => valueText({ number: amount, unit, text: "" });

/**
 * @param {number} amount
 * @param {Unit} unit
 */
const large = (amount, unit) => h("b", null, text(amount, unit));

/**
 * @param {number} amount
 * @param {Unit} unit
 */
const small = (amount, unit) => h("small", null, text(amount, unit));

/**
 * What there is to say of powers that SkyDemon has no altitudes for: why
 * nothing changes with it.
 *
 * @param {PowerFigures[]} powers
 * @param {Child} [whose] of whose powers, where they aren't the only ones
 * @returns {Child}
 */
export function flatWords(powers, whose = null) {
  const flat = powers.filter(({ topFt }) => topFt === null);
  if (flat.length === 0) {
    return null;
  }
  const names = listed(flat.map(({ name }) => powerName(name) || "cruise"));
  const those = flat.length > 1 ? "these" : "this";
  const all = flat.length === powers.length;
  const of = whose
    ? [whose, `'s ${all && flat.length > 1 ? "powers" : names}`]
    : all
      ? those
      : names;
  const indicated = flat.filter(({ indicatedKt }) => indicatedKt !== null);
  const why =
    indicated.length === 0
      ? "the same at each"
      : flat.length === 1
        ? `${text(indicated[0].indicatedKt ?? 0, "kt")} indicated, made true`
        : "indicated airspeeds, made true";
  return ["SkyDemon has no altitudes for ", of, `: ${why}. `];
}

/** How a power is counted where SkyDemon doesn't have it. */
export const NEAREST =
  "Beyond the altitudes SkyDemon has for a power, the nearest of them counts. ";

/** How full tanks are counted, whatever is set in SkyDemon. */
export const STILL = "in still air, without reserve";

/** Of full tanks that don't last for a flight of nothing but the two ways. */
export const notEnough = () => [
  "not enough",
  h("span", { class: "sr" }, " for the climb and the descent"),
];

/**
 * What a flight on full tanks is counted with beside its cruise, and what
 * without, as SkyDemon doesn't have it.
 *
 * @param {Lack[]} lacks
 * @param {string} [still] STILL, to stand between the two
 */
export function fullWords(lacks, still = "") {
  const has = (/** @type {Lack} */ what) => !lacks.includes(what);
  const ways = [
    has("climb") && "the climb from sea level",
    has("descent") && `the descent to ${has("climb") ? "it" : "sea level"}`,
  ].filter(Boolean);
  const not = lacks
    .filter((what) => ["climb", "descent", "taxi-fuel"].includes(what))
    .map((what) => what.replace("-", " "));
  return [
    ways.length > 0 && `with ${ways.join(" and ")}`,
    has("taxi-fuel") && "after taxiing",
    still,
    not.length > 0 && `without ${listed(not)}, which SkyDemon doesn't have`,
  ]
    .filter(Boolean)
    .join(", ");
}

// ---- The climb, the descent and the limits

/**
 * What the ways up and down are called.
 *
 * @param {string} altitude
 */
export const changeNames = (altitude) => ({
  climb: `Climb from sea level to ${altitude}`,
  descent: `Descent from ${altitude} to sea level`,
});

/** What the planner does without one, and what to do about it. */
const NONE = "The planner counts none. Set it in SkyDemon.";

/** @param {Performance} performance */
function changesPart({ climb, descent, unit, levelFt, lacks }) {
  if (!climb && !descent) {
    return cells(
      [
        cell(
          "Climb and descent",
          null,
          "The planner counts neither. Set them in SkyDemon.",
        ),
      ],
      "two",
    );
  }
  const names = changeNames(feet(levelFt));
  const noCeiling = lacks.includes("ceiling");
  const way = (/** @type {{ min: number, fuel: number, nm: number }} */ w) =>
    [text(w.min, "min"), text(w.fuel, unit), text(w.nm, "NM")].join(", ");
  return cells(
    [
      cell(
        names.climb,
        climb && way(climb),
        climb
          ? [
              [
                rate(climb.rateSeaLevel) +
                  (noCeiling ? " all the way up" : " at sea level"),
                !noCeiling &&
                  (climb.rateCeiling === null
                    ? "0 at the ceiling (not filled in)"
                    : `${number(climb.rateCeiling)} at the ceiling`),
                `${text(climb.indicatedKt, "kt")} indicated`,
                climb.burnCeiling === climb.burnSeaLevel
                  ? text(climb.burnSeaLevel, `${unit}/h`)
                  : `${tenth(climb.burnSeaLevel)} to ${text(climb.burnCeiling, `${unit}/h`)}`,
              ]
                .filter(Boolean)
                .join(", "),
              noCeiling &&
                h(
                  "span",
                  { class: "also" },
                  dot(),
                  "SkyDemon has no ceiling for it: the climb takes longer.",
                ),
            ]
          : NONE,
      ),
      cell(
        names.descent,
        descent && way(descent),
        descent
          ? [
              rate(descent.rate),
              `${text(descent.indicatedKt, "kt")} indicated`,
              text(descent.burn, `${unit}/h`),
            ].join(", ")
          : NONE,
      ),
    ],
    "two",
  );
}

/** @param {number} fpm */
const rate = (fpm) => `${number(fpm)}\u00a0ft/min`;

/** @param {Performance} performance */
function restPart({ ceilingFt, fastest, glideKt, glideRatio, lacks }) {
  const ratio = glideRatio !== null && `1\u00a0:\u00a0${glideRatio}`;
  return cells(
    [
      // The climb needs it.
      (ceilingFt !== null || lacks.includes("ceiling")) &&
        cell("Ceiling", ceilingFt && feet(ceilingFt)),
      fastest &&
        cell(
          "Fastest",
          text(fastest.kt, "kt"),
          `${fastest.power && `${powerName(fastest.power)} `}at ${
            fastest.levelFt === 0 ? "sea level" : feet(fastest.levelFt)
          }`,
        ),
      glideKt !== null
        ? cell(
            "Best glide",
            text(glideKt, "kt"),
            ["indicated", ratio].filter(Boolean).join(", "),
          )
        : ratio && cell("Best glide", ratio),
    ],
    "few",
  );
}
