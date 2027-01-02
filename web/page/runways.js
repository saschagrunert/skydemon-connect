/**
 * The takeoff and the landings of a flight: each runway drawn to one scale,
 * what the aircraft needs on it, and what is left. The Go part works out all
 * of it, see PlanField: here is only how it looks. What there is to pick is
 * in the sheets of runwaysheet.js and distancesheet.js.
 */

/** @import { EndSums, Flight, Plan, PlanField } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Mark } from "./parts.js" */
/** @import { Child } from "./dom.js" */

import { alternateName } from "./alternate.js";
import { isComing } from "./byitself.js";
import { compass, galePart } from "./compass.js";
import { dayNote, dayPart } from "./day.js";
import { openOwn } from "./distancesheet.js";
import { h, s } from "./dom.js";
import { factsPart } from "./facts.js";
import { fold } from "./fold.js";
import { key, percent } from "./gauge.js";
import { skyPart } from "./minima.js";
import { closuresOf, toNotams } from "./notams.js";
import { classes, dot, goes, link, sign } from "./parts.js";
import { craftOf } from "./picks.js";
import { reportsLine } from "./reports.js";
import { barKey, reportNote, reportsPart, worseWords } from "./reportwords.js";
import { openRunway, pickedAt } from "./runwaysheet.js";
import {
  aboutWords,
  acrossWords,
  briefHint,
  leftWords,
  isDeclaredLess,
  isOverCross,
  limitOf,
  m,
  needed,
  otherCross,
  overWords,
  runwayName,
  sentence,
  startOf,
  tailDot,
  windAt,
  windWords,
} from "./runwaywords.js";
import { listed, number, unbroken } from "./text.js";
import { addWind } from "./windsheet.js";
import { farWords } from "./windwords.js";

/** What happens at each airfield. */
const ROLES = { from: "Takeoff", to: "Landing", alternate: "Alternate" };

/**
 * The section, for all airfields of the flight.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
export function runwaysPart(app, flight, plan) {
  const { fields } = plan;
  const whole = wholeOf(fields);
  const { name, registration } = craftOf(app, flight, plan);
  const canKeep = name + registration !== "";
  // What is so at each airfield is said once.
  const there = fields.filter(({ sums }) => sums.ends.length > 0);
  const assumed = common(there.map(({ sums }) => sums.assumed));
  const [reason = ""] = common(there.map(reasonsOf));
  const shut = closuresOf(app, flight, plan);
  return [
    h(
      "div",
      { class: "over" },
      // A way to it from a note, see runwaysNote of plannotes.js.
      h("h2", { tabindex: -1 }, "Takeoff and landing"),
      canKeep && !reason && goes("own", "Your own figures", () => openOwn(app)),
    ),
    reason && lacksPart(app, reason, canKeep),
    assumed.length > 0 && assumedPart(app, flight, assumed),
    reportsLine(app, plan),
    h(
      "ul",
      { class: "lanes" },
      fields.map((field, i) =>
        lanePart(app, field, whole, {
          shut: shut[i] ?? "",
          reason,
          assumed,
          canKeep,
          over: overWords(plan),
        }),
      ),
    ),
    fold(app, "keys", {
      tag: "div",
      of: "guide",
      head: (open) => !app.room.big && open(GUIDE),
      more: [
        keysPart(fields),
        h(
          "p",
          { class: "fine" },
          [
            farWords(fields),
            basisOf(fields),
            reportNote(fields),
            dayNote(fields),
            app.room.big && GUIDE,
          ]
            .filter(Boolean)
            .map((part, i) => [i > 0 && " ", part]),
        ),
      ],
    }),
  ];
}

/**
 * What stands of the runways beside the flight's figures: what the note says,
 * see NoteCode "runway", else what is left at each airfield, or that nobody
 * knows. It is always there where there is a figure to have, and always one
 * line, as it changes with the wind, the aircraft and what is on a runway,
 * which mustn't move the drawing below it: less is for where that has no room
 * for text, and least for where not for that either.
 *
 * @param {Plan} plan
 * @param {(field: PlanField) => boolean} isDry whether a dry runway is counted
 *   though the forecast, or the pilot, says that it isn't
 * @returns {{ text: string, less: string, least: string, mark: Mark | null }}
 */
export function runwaysLine({ notes, fields }, isDry) {
  const note = notes.find(({ code }) => code === "runway");
  if (note) {
    const { text } = note;
    const isShort = fields.some(
      ({ sums }) => sums.ends[0]?.verdict === "short",
    );
    return { text, ...inShort(text), mark: isShort ? "red" : "amber" };
  }
  /** What is left at each, once where a flight starts and ends at one. */
  const left = /** @type {Map<string, number>} */ (new Map());
  const unknown = [];
  /** The same for a short line. */
  const open = [];
  for (const { role, airfield, sums } of fields) {
    const isCalled = airfield.coded || (role !== "alternate" && airfield.name);
    const name = isCalled ? alternateName(airfield) : FIELDS[role];
    const [end] = sums.ends;
    if (end?.needM) {
      left.set(name, Math.min(left.get(name) ?? Infinity, end.leftM));
    } else {
      unknown.push(name);
      open.push(name.length < 6 ? name : SHORT[role]);
    }
  }
  if (left.size === 0) {
    const text = "No runway is checked.";
    return { text, less: text, least: text, mark: "open" };
  }
  const isKnown = fields.every(({ sums }) => sums.assumed.length === 0);
  const [[first, metres], ...others] = left;
  const dry = fields.some(isDry) ? ["if dry"] : [];
  return {
    text: [
      `${m(metres)} left at ${first}`,
      ...others.map(([name, one]) => `${m(one)} at ${name}`),
      ...dry,
      ...(unknown.length > 0 ? [`${listed(unknown)} not checked`] : []),
    ].join(", "),
    less: [
      ...[...left].map(([name, one], i, all) =>
        i < all.length - 1
          ? `${name} ${number(one)}`
          : `${name} ${m(one)} left`,
      ),
      ...dry,
      ...open.map((name) => `${name} ?`),
    ]
      .join(", ")
      .replace("the alternate", "ALTN"),
    least: [
      `At least ${m(Math.min(...left.values()))} left`,
      ...dry,
      ...open.map((name) => `${name} ?`),
    ].join(", "),
    mark: isKnown && unknown.length + dry.length === 0 ? null : "open",
  };
}

/**
 * What the note of the runways says in fewer words where it tells of the
 * crosswind, for runwaysLine: beside too short a runway without the limit, and
 * beside several without where. At last there is room for it on any phone:
 * without where, and of several runways only that some are too short.
 *
 * @param {string} text
 */
function inShort(text) {
  const over = /Crosswind at (.+) is over your (.+)\.$/;
  const at = text.search(over);
  if (at <= 0) {
    return {
      less: text.replace(over, "Crosswind $1 over $2."),
      least: text.replace(over, "Crosswind over your $2."),
    };
  }
  const others = text.slice(0, at);
  if (/ are | is .* is /.test(others)) {
    const some = others.includes("too short") ? "too short" : "tight";
    return {
      less: text.replace(over, "Crosswind >$2."),
      least: text.slice(at).replace(over, `Some ${some}. Crosswind >$2.`),
    };
  }
  const one = text.replace(/ is [\d,]+ m too short/, " is too short");
  return {
    less: one.replace(over, "Crosswind $1."),
    least: one.replace(over, "Crosswind >$2."),
  };
}

/** An airfield that nothing names. */
const FIELDS = {
  from: "the departure",
  to: "the destination",
  alternate: "the alternate",
};

/** An airfield without a code in a short line, the alternate as in a plan. */
const SHORT = { from: "takeoff", to: "landing", alternate: "ALTN" };

/** Why there are none, where none could be kept either. */
const NAMELESS = "No distances known: nothing here names the aircraft.";

/** The one thing to keep in mind, as in the app. */
const GUIDE = "A guide: your handbook and the AIP decide.";

/**
 * What all of the lists have.
 *
 * @param {string[][]} lists
 */
const common = ([first = [], ...others]) =>
  first.filter((one) => others.every((list) => list.includes(one)));

/**
 * Why there is no figure for the aircraft, where that is why: without a
 * runway it is another reason.
 *
 * @param {PlanField} field
 */
const reasonsOf = ({ sums: { reason, ends } }) =>
  reason && ends.length > 0 ? [reason] : [];

/**
 * That there are no figures for the aircraft, and the way to some.
 *
 * @param {App} app
 * @param {string} reason
 * @param {boolean} canKeep whether the aircraft has a name to keep them by
 */
const lacksPart = (app, reason, canKeep) =>
  h(
    "div",
    { class: "lacks" },
    h(
      "p",
      null,
      dot("open"),
      h("span", null, canKeep ? `${reason}.` : NAMELESS),
    ),
    canKeep && goes("own", "Enter your own distances", () => openOwn(app)),
  );

/** What the Go part says where a forecast would tell, e.g. "none". */
const COUNTED = /^(?:wind|temperature|pressure) not known, (.+) counted$/;

/**
 * What was counted in place of what nobody knows, the weather's in one line.
 *
 * @param {string[]} assumed
 */
function inPlaceOf(assumed) {
  const weather = assumed.flatMap((one) => COUNTED.exec(one)?.[1] ?? []);
  const others = assumed.filter((one) => !COUNTED.test(one));
  return [
    weather.length > 0 &&
      sentence(
        `${weather.map((one) => (one === "none" ? "no wind" : one)).join(", ")} counted`,
      ),
    ...others.map(sentence),
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * What was counted for want of a forecast, and the way to one.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {string[]} assumed
 */
const assumedPart = (app, flight, assumed) =>
  h(
    "p",
    { class: "assumed" },
    dot("open"),
    h(
      "span",
      null,
      `${inPlaceOf(assumed)} `,
      app.flightState(flight.id).air === null &&
        (isComing(flight.id)
          ? "Getting the forecast."
          : link("runway-wind", "Add forecast", () => addWind(app))),
    ),
  );

/**
 * Whose figures these are.
 *
 * @param {PlanField[]} fields
 */
function basisOf(fields) {
  const [takeoff, landing] = [fields.slice(0, 1), fields.slice(1)].map(
    (some) => some.find(({ sums }) => sums.by)?.sums.by ?? "",
  );
  const lower = (/** @type {string} */ by) =>
    by.slice(0, 1).toLowerCase() + by.slice(1);
  const by =
    takeoff && landing && takeoff !== landing
      ? `Takeoff ${lower(takeoff)}, landing ${lower(landing)}`
      : takeoff || landing;
  return by && `${by}.`;
}

// ---- An airfield

/** The least there is room for, m, where a longer runway is cut. */
const ROOM_M = 1600;
/** How much longer than the room one is that is cut: less isn't worth it. */
const CUT_FROM = 1.25;

/**
 * How much ground all pictures have room for, m: all of the longest runway,
 * but for those much longer than twice what is needed. They are cut, or they
 * have the others as stubs.
 *
 * @param {PlanField[]} fields
 */
function wholeOf(fields) {
  const taken = fields.flatMap(({ role, sums }) =>
    sums.ends.slice(0, 1).map((end) => ({ role, end })),
  );
  const needs = taken.map(({ role, end }) =>
    end.needM > 0 ? startOf(role, end) + end.advisedM : 0,
  );
  const most = Math.max(...needs, 0);
  const room = Math.max(most * 2, ROOM_M);
  const drawn = taken.map(({ end }) =>
    end.lengthM > room * CUT_FROM ? room : end.lengthM,
  );
  return Math.max(most * 1.02, ...drawn);
}

/** How each verdict looks, and what it is called aloud. */
const VERDICTS = {
  ok: { class: "", words: "" },
  tight: { class: "tight", words: ", tight" },
  short: { class: "lacking", words: ", too short" },
  none: { class: "", words: "" },
};

/**
 * @param {App} app
 * @param {PlanField} field
 * @param {number} whole see wholeOf
 * @param {{ shut: string, reason: string, assumed: string[], canKeep: boolean, over: Child }} said
 *   what closes it, what is said for all of them, whether the aircraft can have
 *   own distances, and what is said of too much crosswind
 */
function lanePart(app, field, whole, said) {
  const { shut, reason, assumed, canKeep, over } = said;
  const { role, airfield, sums } = field;
  /** @type {EndSums | undefined} */
  const end = sums.ends[0];
  const own = reasonsOf(field).filter((one) => one !== reason);
  const others = sums.assumed.filter((one) => !assumed.includes(one));
  return h(
    "li",
    { class: classes("lane", end && VERDICTS[end.verdict].class) },
    h(
      "div",
      { class: "ident" },
      h(
        "span",
        { class: "role" },
        role !== "alternate" && sign(role === "from" ? "takeoff" : "landing"),
        ROLES[role],
      ),
      h("b", null, h("bdi", null, alternateName(airfield))),
      " ",
      (end || field.code) && runwayButton(app, field),
    ),
    end && end.needM > 0 && sparePart(end),
    shut &&
      h(
        "p",
        { class: "barred" },
        dot(),
        h("b", null, shut),
        toNotams(airfield.id, `barred-${role}`),
      ),
    end ? picture(role, end, whole) : lacksRunway(field),
    skyPart(field),
    toldPart(app, field, { own, others, canKeep, over }),
    factsPart(app, field),
    dayPart(field),
    reportsPart(field),
  );
}

/**
 * What the wind does at an airfield, with its compass, and of what the figure
 * of its runway is.
 *
 * @param {App} app
 * @param {PlanField} field
 * @param {object} said
 * @param {string[]} said.own why there is no figure
 * @param {string[]} said.others what is assumed here alone
 * @param {boolean} said.canKeep see lanePart
 * @param {Child} said.over
 */
function toldPart(app, field, said) {
  /** @type {EndSums | undefined} */
  const end = field.sums.ends[0];
  const wind = windAt(field);
  if (!wind) {
    return (
      end && h("div", { class: "breeze" }, aboutPart(app, field, end, said))
    );
  }
  const isBlown =
    end && end.headKt !== null && wind.kt > 0 && wind.from !== null;
  const other = otherCross(field, end, said.over);
  return h(
    "div",
    { class: "breeze aired" },
    compass(field, wind),
    h(
      "div",
      null,
      galePart(wind),
      isBlown &&
        h(
          "p",
          { class: "gale" },
          tailDot(end),
          windWords(field, end, said.over),
          acrossWords(field, true),
        ),
      // The wind from any side stands above, and all of it may be across.
      wind.from === null &&
        !other &&
        isOverCross(field) &&
        h("p", { class: "gale" }, dot("amber"), "maybe across", said.over),
      !isBlown &&
        field.spread.across.length > 0 &&
        h("p", { class: "gale" }, acrossWords(field, false)),
      end && aboutPart(app, field, end, said),
    ),
  );
}

/**
 * @param {App} app
 * @param {PlanField} field
 * @param {EndSums} end
 * @param {{ own: string[], others: string[], canKeep: boolean, over: Child }} said
 *   see toldPart
 */
const aboutPart = (app, field, end, { own, others, canKeep, over }) =>
  h(
    "p",
    { class: "tells" },
    worseWords(field, otherCross(field, end, over)),
    field.spread.words.map((one) =>
      h("span", { class: "says" }, dot("open"), one),
    ),
    end.reason &&
      h(
        "span",
        { class: "says" },
        dot(end.verdict === "short" ? "red" : "amber"),
        h("b", null, unbroken(end.reason)),
      ),
    own.map((one) =>
      h(
        "span",
        { class: "says" },
        dot("open"),
        `${one}. `,
        canKeep && goes("own-" + field.role, "Enter it", () => openOwn(app)),
      ),
    ),
    aboutWords(end, pickedAt(app, field).state),
    isDeclaredLess(field.role, end) && [
      ", ",
      h("span", { class: "nb" }, `${m(end.availableM)} declared`),
    ],
    field.tempC !== null && [
      ", ",
      h(
        "span",
        { class: "nb" },
        `${number(field.tempC)}\u00a0°C`,
        field.tempBy && ` by ${field.tempBy}`,
      ),
    ],
    others.map((one) =>
      h("span", { class: "says" }, dot("open"), sentence(one)),
    ),
    field.hint &&
      !pickedAt(app, field).state &&
      h(
        "span",
        { class: "says" },
        dot("open"),
        `${briefHint(field)} `,
        goes("ground-" + field.role, "Set condition", () =>
          openRunway(app, field.role),
        ),
      ),
  );

/** @param {PlanField} field */
const lacksRunway = ({ code, sums }) =>
  h(
    "p",
    { class: "asks" },
    dot("open"),
    h(
      "span",
      null,
      code
        ? `${sums.reason} here. Set its length to see what is left.`
        : `${sums.reason} here.`,
    ),
  );

/**
 * The button with the runway, which opens what there is to pick.
 *
 * @param {App} app
 * @param {PlanField} field
 */
function runwayButton(app, field) {
  const { role, airfield, sums } = field;
  const end = sums.ends[0];
  const isPicked = sums.why === "picked" || pickedAt(app, field).state !== "";
  const words = end ? runwayName(end) : "Set runway";
  return h(
    "button",
    {
      type: "button",
      class: classes("rwy", isPicked && "on"),
      "data-do": "runway-" + role,
      "aria-label": `${words}, ${alternateName(airfield)}, change`,
      onclick: () => openRunway(app, role),
    },
    h("span", null, words, h("i", { class: "opens" })),
  );
}

/** @param {EndSums} end */
const sparePart = (end) =>
  h(
    "p",
    { class: "spare" },
    end.verdict !== "ok" && dot(end.verdict === "short" ? "red" : "amber"),
    h("b", null, number(Math.abs(end.leftM)), h("small", null, "\u00a0m")),
    " ",
    h("span", null, leftWords(end)),
    end.verdict === "tight" &&
      h("small", null, `${m(end.advisedM - end.needM)} advised`),
  );

// ---- The picture

/** The height of the line above the runway, and where it is at 50 ft, px. */
const [SKY, TOP, FLOOR] = [40, 7, 38.5];

/**
 * The runway from above, flown to the right, and above it the same from the
 * side: on the ground, and up to 50 ft or down from there. What is needed
 * goes on past a runway that is too short, and there it is of another colour.
 *
 * @param {PlanField["role"]} role
 * @param {EndSums} end
 * @param {number} whole see wholeOf
 */
function picture(role, end, whole) {
  const { name, surface, lengthM, needM, availableM, verdict } = end;
  const from = startOf(role, end);
  const seen = Math.min(lengthM, whole);
  const limit = limitOf(role, end);
  // A pilot's own length may be without what is before the threshold.
  const threshold = role === "from" && end.own ? 0 : end.thresholdM;
  return h(
    "div",
    {
      class: classes(
        "needs",
        { asphalt: "hard", concrete: "hard", paved: "hard", "": "unknown" }[
          /** @type {string} */ (surface)
        ] ?? "grass",
        lengthM > whole && "cut",
        needM === 0 && "bare",
      ),
      role: "img",
      "aria-label":
        needM > 0
          ? `Needs ${needed(end, " to ")} of ${m(availableM)}${VERDICTS[verdict].words}`
          : `${m(lengthM)} long`,
    },
    needM > 0 && way(role, end, whole),
    h(
      "div",
      { class: "ground" },
      h(
        "div",
        { class: "strip", style: { width: percent(seen, whole) } },
        from > 0 && h("u", { style: { width: percent(from, seen) } }),
        limit < seen &&
          h("u", { class: "off", style: { left: percent(limit, seen) } }),
      ),
      needM > 0 && blocks(role, end, whole, threshold),
      threshold > 0 && arrows(role, percent(threshold, whole)),
      h(
        "div",
        {
          class: "paint",
          style: {
            left: percent(threshold, whole),
            width: percent(Math.max(0, seen - threshold), whole),
          },
        },
        h("s"),
        // As the button has it: here it is only drawn.
        /^\d/.test(name) &&
          painted(
            name,
            needM > 0
              ? percent(partsOf(role, end).to - threshold, seen - threshold)
              : "100%",
          ),
      ),
    ),
    h(
      "div",
      { class: "feet" },
      h(
        "span",
        // As far in as it is wide, on a runway that is hardly to be seen.
        { style: { left: `max(${percent(seen, whole)}, 3.25rem)` } },
        m(lengthM),
      ),
    ),
  );
}

/**
 * The runway's number, in two parts, as it may be across the blocks' end: that
 * on them, and that beyond them, on the ground, which may need another colour.
 *
 * @param {string} name
 * @param {string} to how far the blocks go from the threshold on
 */
const painted = (name, to) =>
  [
    `inset(-9px calc(100% - ${to}) -9px -9px)`,
    `inset(-9px -9px -9px ${to})`,
  ].map((clip, i) =>
    h(
      "span",
      { class: i > 0 && "beyond", style: { "clip-path": clip } },
      h("em", { "data-name": name }),
    ),
  );

/**
 * The arrows before a displaced threshold, as they are painted there, as many
 * as there is room for.
 *
 * @param {PlanField["role"]} role
 * @param {string} width
 */
const arrows = (role, width) =>
  h(
    "div",
    { class: "arrows", style: { width } },
    s(
      "svg",
      { "aria-hidden": "true" },
      s(
        "pattern",
        {
          id: `arrows-${role}`,
          width: 24,
          height: 34,
          patternUnits: "userSpaceOnUse",
        },
        s("path", { d: "M5 17H19M14 12l5 5-5 5" }),
      ),
      s("rect", {
        width: "100%",
        height: "100%",
        fill: `url(#arrows-${role})`,
      }),
    ),
  );

/**
 * Where what is needed begins and ends, m from the runway's near end, and
 * where between them the aircraft leaves the ground, or gets to it.
 *
 * @param {PlanField["role"]} role
 * @param {EndSums} end
 */
function partsOf(role, end) {
  const from = startOf(role, end);
  const to = from + end.needM;
  const between = role === "from" ? from + end.rollM : to - end.rollM;
  return { from, between, to };
}

/**
 * The blocks on the runway, each cut where it ends, see limitOf. Each knows
 * where its threshold is, whose paint the hatching leaves out, see
 * style/runways.css.
 *
 * @param {PlanField["role"]} role
 * @param {EndSums} end
 * @param {number} whole
 * @param {number} threshold as it is drawn
 */
function blocks(role, end, whole, threshold) {
  const { from, between, to } = partsOf(role, end);
  const isTakeoff = role === "from";
  /** @type {[string, number, number][]} */
  const flown =
    end.rollM === 0
      ? [[isTakeoff ? "blend" : "blend down", from, to]]
      : [
          [isTakeoff ? "roll" : "aloft", from, between],
          [isTakeoff ? "aloft" : "roll", between, to],
        ];
  /** @type {[string, number, number][]} */
  const parts = [...flown, ["adv", to, from + end.advisedM]];
  const limit = limitOf(role, end);
  return parts
    .flatMap(([name, a, b]) => [
      { name, a, b: Math.min(b, limit) },
      { name: `${name} past`, a: Math.max(a, limit), b },
    ])
    .filter(({ a, b }) => b > a)
    .map(({ name, a, b }) =>
      h("i", {
        class: name,
        style: {
          left: percent(a, whole),
          width: percent(b - a, whole),
          "--threshold": percent(threshold - a, b - a),
        },
      }),
    );
}

/** How wide the line's own measures are, stretched to the picture's width. */
const WIDE = 1000;

/**
 * The line above the runway, and how much is needed where it ends.
 *
 * @param {PlanField["role"]} role
 * @param {EndSums} end
 * @param {number} whole
 */
function way(role, end, whole) {
  const { from, between, to } = partsOf(role, end);
  const isTakeoff = role === "from";
  const x = (/** @type {number} */ at) => ((at / whole) * WIDE).toFixed(1);
  const mix = (/** @type {number} */ share) =>
    isTakeoff
      ? between + (to - between) * share
      : from + (between - from) * share;
  let line = isTakeoff
    ? `M${x(from)} ${FLOOR}H${x(between)}C${x(mix(0.35))} ${FLOOR} ${x(mix(0.6))} ${TOP + 10} ${x(to)} ${TOP}`
    : `M${x(from)} ${TOP}C${x(mix(0.5))} ${TOP + 14} ${x(mix(0.75))} ${FLOOR} ${x(between)} ${FLOOR}H${x(to)}`;
  if (end.rollM === 0) {
    // Nobody knows what it does in between.
    line = isTakeoff
      ? `M${x(from)} ${FLOOR}L${x(to)} ${TOP}`
      : `M${x(from)} ${TOP}L${x(to)} ${FLOOR}`;
  }
  const limit = limitOf(role, end);
  const past = limit < to;
  const drawn = (/** @type {string} */ name, /** @type {object} */ more = {}) =>
    s(
      "svg",
      {
        class: name,
        viewBox: `0 0 ${WIDE} ${SKY}`,
        preserveAspectRatio: "none",
        "aria-hidden": "true",
        ...more,
      },
      s("path", {
        class: "air",
        d: `${line}V${FLOOR}H${x(from)}Z`,
      }),
      s("path", {
        class: classes("line", end.rollM === 0 && "rough"),
        d: line,
      }),
    );
  const at = percent(limit, whole);
  return [
    h(
      "div",
      { class: "flown" },
      drawn("", past ? { style: { "clip-path": cutTo(at, true) } } : {}),
      past && drawn("past", { style: { "clip-path": cutTo(at, false) } }),
      h("i", {
        class: "post",
        style: { left: percent(isTakeoff ? to : from, whole) },
      }),
    ),
    h(
      "span",
      {
        class: classes("reach", !isTakeoff && "down"),
        style: { left: percent(to, whole) },
      },
      "needs ",
      h("b", null, needed(end)),
    ),
  ];
}

/**
 * The part of the line before a place, or behind it, with room for how thick
 * it is.
 *
 * @param {string} at
 * @param {boolean} isBefore
 */
const cutTo = (at, isBefore) =>
  isBefore
    ? `inset(-9px calc(100% - ${at}) -9px -9px)`
    : `inset(-9px -9px -9px ${at})`;

/** What the colours are, as far as they are there. */
const keysPart = (/** @type {PlanField[]} */ fields) => {
  const ends = fields.flatMap(({ sums }) =>
    sums.ends.slice(0, 1).filter(({ needM }) => needM > 0),
  );
  const hasRoll = ends.some(({ rollM }) => rollM > 0);
  const isBlind = ends.some(({ rollM }) => rollM === 0);
  /** @type {[string, string, boolean][]} */
  const all = [
    ["roll", "on the ground", hasRoll],
    ["aloft", "in the air, below 50\u00a0ft", hasRoll],
    [
      "blend",
      `${hasRoll ? "both" : "ground and air"}: how much of each isn't known`,
      isBlind,
    ],
    ["adv", "advised beyond it", ends.length > 0],
  ];
  const bar = barKey(fields);
  return (
    (ends.length > 0 || bar) &&
    h(
      "p",
      { class: "fine keys" },
      all.map(
        ([name, words, isThere]) =>
          isThere && [h("span", null, key(name), words), " "],
      ),
      bar,
    )
  );
};

/**
 * Has the words of a picture beside its line where that leaves them no room.
 *
 * @param {HTMLElement} section
 */
export function fitRunways(section) {
  for (const words of section.querySelectorAll(".reach")) {
    words.classList.remove("late");
    const around = words.parentElement?.getBoundingClientRect();
    if (around && words.getBoundingClientRect().right > around.right + 1) {
      words.classList.add("late");
    }
  }
}
