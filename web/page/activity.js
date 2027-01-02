/**
 * Which restricted, danger and reserved areas on the way are active as the
 * flight is there, as EasyVFR has it of the day's airspace use plans, NOTAMs and
 * published hours. An area counts as not active only where that is said for
 * sure: where nobody can tell, it may be.
 */

/** @import { NotamLimit, NotamSpace, SpaceKind, Spaces } from "../planner.d.ts" */
/** @import { DrawnSpace, DrawnSpaces } from "../draw/types.d.ts" */
/** @import { Corner, Outlines } from "./notamareas.js" */
/** @import { Stay } from "./notamwords.js" */

import { limitOf, outlinesOf } from "./notamareas.js";
import { limitWords, linkOf, textOf, timeOf } from "./notamwords.js";
import { zulu, zuluOfDay } from "./text.js";

/** What an area is, by EasyVFR's number of it. */
const KINDS = /** @type {Map<unknown, Area["kind"]>} */ (
  new Map([
    [1, "R"],
    [2, "Q"],
    [3, "P"],
    [8, "TRA"],
    [9, "TRA"],
  ])
);

/** The same in words. */
export const KIND_WORDS = /** @type {Record<Area["kind"], string>} */ ({
  P: "Prohibited area",
  R: "Restricted area",
  Q: "Danger area",
  TRA: "Reserved area",
});

/** What EasyVFR's filter calls them. */
export const TYPES = ["prohibited", "restricted", "danger", "tra", "tsa"];

/**
 * When an area is active.
 *
 * @typedef {object} Hold
 * @property {number} from in ms
 * @property {number} until
 * @property {boolean} isNight whether only from sunset to sunrise
 * @property {boolean} isUnsure whether it is possible, not certain
 */

/**
 * Between which limits an area is active when: its published ones come first,
 * then those of what activates it, e.g. a part of its height.
 *
 * @typedef {object} Band
 * @property {NotamLimit | null} low
 * @property {NotamLimit | null} high
 * @property {Hold[]} holds
 * @property {boolean} isOwn whether these are the published limits
 */

/**
 * @typedef {object} Area
 * @property {string} id
 * @property {"P" | "R" | "Q" | "TRA"} kind
 * @property {string} name
 * @property {string} code e.g. "EDR37B", "" for none
 * @property {[string, string]} limits as published
 * @property {Outlines} outlines
 * @property {string} status as EasyVFR has it, "" where it can't say
 * @property {Band[]} bands
 * @property {(Hold & Pick<Band, "low" | "high">)[]} rests when a NOTAM has it
 *   not active, and between which limits, null for the published one
 * @property {Stay} asked the times it was asked for, of which all this is
 * @property {string} link its page, "" for none
 */

/**
 * The areas of a flight.
 *
 * @typedef {object} Areas
 * @property {Area[]} all
 * @property {boolean} isWhole whether these are all there are
 */

/** Statuses of an area that is active at some time of those asked for. */
const ACTIVE = /^active(-|$)/;

/**
 * The areas of answers, which may have some in common.
 *
 * @param {{ records: any[], isWhole: boolean }[]} answers
 * @param {Stay} asked the times they are of
 * @returns {Areas}
 */
export function areasIn(answers, asked) {
  const all = /** @type {Map<string, Area>} */ (new Map());
  let isWhole = answers.every((answer) => answer.isWhole);
  for (const record of answers.flatMap(({ records }) => records)) {
    if (!KINDS.has(record?.type)) {
      continue;
    }
    const area = areaOf(record, asked);
    if (area) {
      all.set(area.id, area);
    } else {
      isWhole = false;
    }
  }
  return { all: [...all.values()], isWhole };
}

/**
 * @param {any} record
 * @param {Stay} asked
 * @returns {Area | null} null for one that doesn't say where it is
 */
function areaOf({ _id, type, name, lowerLimit, upperLimit, ...more }, asked) {
  const { easyvfr, geometry, geometrySource } = more;
  const kind = KINDS.get(type);
  const id = textOf(_id);
  const outlines = outlinesOf(geometry, geometrySource);
  if (!kind || !id || !outlines) {
    return null;
  }
  const { status, statusUncertainty, activations } =
    easyvfr?.dynamicAirspaceMapping ?? {};
  const own = { low: limitOf(lowerLimit), high: limitOf(upperLimit) };
  /** @type {Band[]} */
  const bands = [{ ...own, holds: [], isOwn: true }];
  /** @type {Area["rests"]} */
  const rests = [];
  let isSure = !statusUncertainty;
  for (const one of Array.isArray(activations) ? activations : []) {
    const hold = {
      from: timeOf(one?.start),
      until: timeOf(one?.end),
      isNight: one?.nightOnly === true,
      isUnsure: one?.uncertain === true,
    };
    if (Number.isNaN(hold.from) || Number.isNaN(hold.until)) {
      isSure = false;
    } else if (one.role === "deactivation") {
      // By day one of the nights says nothing.
      rests.push({
        ...hold,
        isUnsure: hold.isUnsure || hold.isNight,
        low: limitOf(one.lowerLimit),
        high: limitOf(one.upperLimit),
      });
    } else {
      // A limit it doesn't tell is the published one.
      const low = limitOf(one.lowerLimit) ?? own.low;
      const high = limitOf(one.upperLimit) ?? own.high;
      const isSame = (/** @type {Band} */ band) =>
        isLimit(band.low, low) && isLimit(band.high, high);
      let band = bands.find(isSame);
      if (!band) {
        band = { low, high, holds: [], isOwn: false };
        bands.push(band);
      }
      band.holds.push(hold);
    }
  }
  const code = textOf(easyvfr?.designator);
  return {
    id,
    kind,
    name: textOf(name) || code || KIND_WORDS[kind],
    code,
    limits: [textOf(easyvfr?.lowerLimitText), textOf(easyvfr?.upperLimitText)],
    outlines,
    status: isSure ? textOf(status) : "",
    bands,
    rests,
    asked,
    link: linkOf(easyvfr?.links?.map),
  };
}

/** @type {(a: NotamLimit | null, b: NotamLimit | null) => boolean} */
const isLimit = (a, b) => a?.of === b?.of && a?.ft === b?.ft;

/**
 * An area at some of its limits, as the Go part takes it, see notamareas.js.
 *
 * @typedef {{ area: Area, band: Band }} Part
 */

/** @param {Area[]} areas */
export const partsOf = (areas) =>
  areas.flatMap((area) =>
    area.outlines.polygons.flatMap(([outer]) =>
      area.bands.map((band) => ({
        ...{ area, band },
        outline: {
          corners: outer.map(
            ([lon, lat]) => /** @type {Corner} */ ([lat, lon]),
          ),
          ...{ low: band.low, high: band.high },
        },
      })),
    ),
  );

// ---- Whether one is active

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** "on" for active, "may" for where nobody can tell, "off" for neither. */
/** @typedef {"on" | "may" | "off"} State */

/**
 * Whether an area is active between some of its limits while a flight is
 * there, an hour sooner or later.
 *
 * @param {Pick<Area, "status" | "rests" | "bands" | "asked">} area
 * @param {Band} band
 * @param {Stay | null} stay null where nobody knows when: then all times asked
 *   for count
 * @returns {State}
 */
export function stateOf(area, band, stay) {
  const { holds, isOwn } = band;
  const { status, rests, bands, asked } = area;
  const from = stay ? stay.from - HOUR : asked.from;
  const to = stay ? stay.to + HOUR : asked.to;
  if (
    rests.some(
      (rest) =>
        !rest.isUnsure &&
        rest.from <= from &&
        rest.until >= to &&
        isAllOf(rest, band),
    )
  ) {
    return "off";
  }
  const then = holds.filter((hold) => hold.from <= to && hold.until > from);
  if (then.some(({ isUnsure }) => !isUnsure)) {
    return "on";
  }
  if (then.length > 0) {
    return "may";
  }
  if (isOwn && status === "always-active") {
    return "on";
  }
  if (to > asked.to || (stay && stay.from < asked.from)) {
    // What is before and after that isn't told.
    return "may";
  }
  if (!isOwn || status === "not-active") {
    return "off";
  }
  if (status === "deactivated") {
    return rests.length > 0 ? "may" : "off";
  }
  // Of one that is active, but nobody says when, as of one that isn't told.
  return ACTIVE.test(status) && bands.some((band) => band.holds.length > 0)
    ? "off"
    : "may";
}

/**
 * Whether a rest goes as low and as high as a band: where nobody can tell it
 * doesn't.
 *
 * @type {(rest: Pick<Band, "low" | "high">, band: Pick<Band, "low" | "high">) => boolean}
 */
const isAllOf = (rest, { low, high }) =>
  (!rest.low ||
    isLimit(rest.low, low) ||
    heightOf(rest.low) <= heightOf(low)) &&
  (!rest.high ||
    isLimit(rest.high, high) ||
    heightOf(rest.high) >= heightOf(high));

/**
 * A limit in ft, to compare it with another one: NaN where that takes the ground
 * below.
 *
 * @param {NotamLimit | null} limit
 */
const heightOf = (limit) =>
  !limit || (limit.of === "ground" && limit.ft > 0)
    ? NaN
    : limit.of === "ground"
      ? -Infinity
      : limit.ft;

/**
 * When an area is active, as far as that is about the day of a flight, e.g.
 * "13:00 to 16:00Z".
 *
 * @param {Hold[]} holds
 * @param {Stay} stay
 */
export function hoursOf(holds, stay) {
  const first = Math.min(Math.floor(stay.from / DAY) * DAY, stay.from - HOUR);
  const last = Math.max(Math.floor(stay.to / DAY) * DAY + DAY, stay.to + HOUR);
  /** @type {Hold[]} */
  const rows = [];
  for (const hold of [...holds].sort((a, b) => a.from - b.from)) {
    const before = rows.at(-1);
    if (hold.from >= last || hold.until <= first) {
      continue;
    }
    if (
      before &&
      hold.from <= before.until &&
      hold.isNight === before.isNight
    ) {
      before.until = Math.max(before.until, hold.until);
    } else {
      rows.push({ ...hold });
    }
  }
  const words = rows.map(({ from, until, isNight }) => {
    const [begins, ends] = [from > first, until < last];
    const start = zuluOfDay(from, stay.from);
    const end = zuluOfDay(until, stay.from);
    const isPlain = start === zulu(from) && end === zulu(until);
    const time =
      begins && ends
        ? `${isPlain ? start.slice(0, -1) : start} to ${end}`
        : begins
          ? `from ${start}`
          : ends
            ? `until ${end}`
            : "all day";
    return isNight ? `${time} at night` : time;
  });
  return words.length > MOST
    ? `${words.slice(0, MOST).join(", ")} and later`
    : words.join(", ");
}

/** How many times of a day are told. */
const MOST = 3;

// ---- On the way

/**
 * What an area is for a flight.
 *
 * @typedef {object} Verdict
 * @property {State} state what it is as the flight is in it, or passes it
 * @property {boolean} isIn whether the flight is in it at its altitude, active
 *   or not
 * @property {boolean} isLook whether it is or may be active there and then
 * @property {string} words when it is active, e.g. "active 13:00 to 16:00Z"
 * @property {string} told the same as it is for the flight, for the drawing
 */

/**
 * An area on the way of a flight, with what it is for all of that.
 *
 * @typedef {Verdict & {
 *   area: Area,
 *   spaces: Passage[],
 *   at: (place: Pick<NotamSpace, "nm">) => Verdict,
 * }} OnWay spaces are where the way goes through it, and at tells what it is at
 *   one of them, as the flight may come back later
 */

/**
 * The areas that the way goes through, from the start on, at whatever altitude.
 *
 * @param {Part[]} parts
 * @param {NotamSpace[]} spaces where the way goes through them, by their number
 * @param {number | null} leaves when it takes off, in ms, null for not known,
 *   or where that says nothing
 * @returns {OnWay[]}
 */
export function areasOnWay(parts, spaces, leaves) {
  /** @type {Map<Area, { band: Band, space: NotamSpace }[]>} */
  const passed = new Map();
  for (const space of spaces) {
    const { area, band } = parts[space.area];
    passed.set(area, [...(passed.get(area) ?? []), { band, space }]);
  }
  return [...passed]
    .map(([area, all]) => onWay(area, all, leaves))
    .sort((a, b) => a.spaces[0].space.nm[0] - b.spaces[0].space.nm[0]);
}

/** How far above the highest altitude of a flight one is out of its way, ft. */
const CLEAR_OF = 1000;

/**
 * Those that are worth a word: none far above the flight, and what it is in
 * first, then that which isn't active as it is.
 *
 * @param {OnWay[]} areas
 * @param {number[]} levels the altitudes of the flight
 */
export function areasToTell(areas, levels) {
  const highest = Math.max(0, ...levels) + CLEAR_OF;
  const near = areas.filter(({ spaces }) =>
    spaces.some(({ space }) => Math.min(...space.low) < highest),
  );
  return [
    ...near.filter(({ isLook }) => isLook),
    ...near.filter(({ isLook, isIn }) => isIn && !isLook),
    ...near.filter(({ isIn }) => !isIn),
  ];
}

/** @typedef {{ band: Band, state: State, space: NotamSpace }} Passage */

/**
 * @param {Area} area
 * @param {{ band: Band, space: NotamSpace }[]} passed
 * @param {number | null} leaves
 * @returns {OnWay}
 */
function onWay(area, passed, leaves) {
  /** @type {(space: NotamSpace) => Stay | null} */
  const stayAt = ({ min }) =>
    leaves === null || min === null
      ? null
      : {
          from: leaves + min[0] * MINUTE,
          to: leaves + min[1] * MINUTE,
        };
  const spaces = passed
    .map(({ band, space }) => ({
      ...{ band, space },
      state: stateOf(area, band, stayAt(space)),
    }))
    .sort((a, b) => a.space.nm[0] - b.space.nm[0]);
  /** @param {Passage[]} some */
  const said = (some) => verdictOf(area, some, stayAt);
  return {
    ...{ area, spaces },
    ...said(spaces),
    at: ({ nm }) =>
      said(
        spaces.filter(
          ({ space }) =>
            space.nm[0] <= nm[nm.length - 1] &&
            space.nm[space.nm.length - 1] >= nm[0],
        ),
      ),
  };
}

/**
 * What an area is for a flight, by some of its passages through it.
 *
 * @param {Area} area
 * @param {Passage[]} spaces
 * @param {(space: NotamSpace) => Stay | null} stayAt
 * @returns {Verdict}
 */
function verdictOf(area, spaces, stayAt) {
  const within = spaces.filter(({ space }) => space.in.length > 0);
  const isIn = within.length > 0;
  const state = strongest(isIn ? within : spaces);
  const isLook = isIn && state !== "off";
  // What it is for the flight, else when it is active at all.
  const { status, rests } = area;
  const holding = area.bands.filter(({ holds }) => holds.length > 0);
  const own = (isIn ? within : spaces).filter((one) => one.state === state);
  // No time is told that says nothing of this one, or that a NOTAM has taken back.
  const isAlways =
    status === "always-active" && own.some(({ band }) => band.isOwn);
  const isTold = {
    on: !isAlways,
    may: status !== "",
    off: rests.length === 0,
  }[state];
  const counted = holding.filter(
    (held) =>
      isTold && (state === "off" || own.some(({ band }) => band === held)),
  );
  const hours = hoursOf(
    counted.flatMap(({ holds }) => holds),
    stayAt(own[0].space) ?? area.asked,
  );
  const [other] = counted.filter((band) => !band.isOwn);
  const levels = other && counted.length === 1 ? `, ${levelsOf(other)}` : "";
  const active = hours && `active ${hours}${levels}`;
  // It may be active then, but above or below the flight.
  const isBeside =
    isIn &&
    state === "off" &&
    strongest(spaces) !== "off" &&
    rests.length === 0;
  const words = {
    on: active || (isAlways ? "always active" : "active"),
    may: `may be active${hours && ` ${hours}`}${levels}`,
    off: active
      ? `${active}, not ${isBeside ? "at your altitude" : "as you pass"}`
      : "not active",
  }[state];
  const told =
    state === "off" ? `not active ${isBeside ? "there" : "then"}` : words;
  return { state, isIn, isLook, words, told };
}

const MINUTE = 60_000;

/** @param {{ state: State }[]} all @returns {State} */
const strongest = (all) =>
  /** @type {State[]} */ (["on", "may"]).find((one) =>
    all.some(({ state }) => state === one),
  ) ?? "off";

/** @param {Band} band */
const levelsOf = ({ low, high }) =>
  limitWords([limitText(low), limitText(high)]);

/** A limit as EasyVFR writes one, e.g. "FL100", "" for none. */
const limitText = (/** @type {NotamLimit | null} */ limit) => {
  if (!limit) {
    return "";
  }
  const { of, ft } = limit;
  return of === "level"
    ? `FL${Math.round(ft / 100)}`
    : of === "ground" && ft <= 0
      ? "GND"
      : `${Math.round(ft)} FT ${of === "ground" ? "AGL" : "AMSL"}`;
};

// ---- In the drawing

/** The kinds that need a clearance, or say to stay out, the strictest first:
 * those of Spaces.worst, and what only counts where it is active. */
const STRICT = /** @type {SpaceKind[]} */ ([
  ...["P", "R", "TRA", "A", "B", "C", "CTR", "D", "Q"],
]);

/** How far apart two outlines of the same area are at most, in NM and ft: each
 * source rounds its own. */
const NEAR = { nm: 0.5, ft: 100 };

/**
 * The airspace on the way with what is known of whether it is active: what is
 * not as the flight is there stands back, and a danger or a reserved area that
 * is stands out. One that openAIP doesn't have is added where the flight is in
 * it. Those of openAIP are known again by where they are, as the two write their
 * names each in its own way.
 *
 * @param {Spaces} spaces
 * @param {OnWay[]} areas
 * @param {boolean} isIFR for which nothing stands out
 * @returns {DrawnSpaces}
 */
export function withActivity(spaces, areas, isIFR) {
  if (areas.length === 0) {
    return spaces;
  }
  /** @type {{ area: Area, space: DrawnSpace }[]} */
  const found = [];
  const known = spaces.spaces.map((space) => {
    const same = (STANDING.has(space.kind) ? areas : []).flatMap((one) => {
      const its = one.spaces.find((its) => isSame(its, space));
      // Also where the flight is but at a limit that the two have a little apart.
      return its
        ? [
            {
              area: one.area,
              isHere: its.state !== "off",
              ...one.at(its.space),
            },
          ]
        : [];
    });
    if (same.length === 0) {
      return space;
    }
    found.push(...same.map(({ area }) => ({ area, space })));
    const then = same.find(({ isLook, isHere }) => isLook || isHere);
    const isOff = !then && same.every(({ state }) => state === "off");
    const isHeld = QUIET.has(space.kind)
      ? Boolean(then) && space.in.length > 0 && !isIFR
      : space.asks && (Boolean(then) || space.kind === "P");
    return {
      ...space,
      asks: isHeld,
      ...{ isOff, told: (then ?? same[0]).told },
    };
  });
  /** @type {DrawnSpace[]} */
  const added = areas
    .filter(({ isLook }) => isLook)
    .flatMap(({ area, spaces: its, at }) => {
      const { kind, name, limits } = area;
      const own = found.filter((one) => one.area === area);
      const standing = [
        ...known.filter((one) => one.asks && one.kind === kind),
        ...own.map(({ space }) => space),
      ];
      return its
        .filter(({ state, space }) => state !== "off" && space.in.length > 0)
        .filter(({ space }) => !standing.some((one) => isOver(one, space)))
        .map(({ space: { nm, low, high, in: parts } }) => ({
          ...{ kind, name, nm, low, high, in: parts, told: at({ nm }).told },
          ...{ floor: limits[0], ceiling: limits[1], asks: !isIFR },
        }));
    });
  const all = [...known, ...added];
  return {
    ...spaces,
    spaces: all,
    worst:
      STRICT.find((kind) => all.some((one) => one.asks && one.kind === kind)) ??
      null,
  };
}

/** What only stands out where it is known to be active. */
const QUIET = /** @type {Set<DrawnSpace["kind"]>} */ (new Set(["Q", "TRA"]));
/** What of openAIP's may be one of EasyVFR's areas. */
const STANDING = /** @type {Set<DrawnSpace["kind"]>} */ (
  new Set(["P", "R", ...QUIET])
);

/**
 * Whether an area as published is the same as an airspace, by where both are.
 *
 * @param {OnWay["spaces"][number]} its
 * @param {Pick<DrawnSpace, "nm" | "low" | "high">} space
 */
function isSame({ band, space: { nm, low, high } }, space) {
  /** @type {(a: number[], b: number[], most: number) => boolean} */
  const areNear = (a, b, most) =>
    Math.abs(a[0] - b[0]) <= most &&
    Math.abs(a[a.length - 1] - b[b.length - 1]) <= most;
  return (
    band.isOwn &&
    areNear(nm, space.nm, NEAR.nm) &&
    areNear(low, space.low, NEAR.ft) &&
    areNear(high, space.high, NEAR.ft)
  );
}

/**
 * Whether the flight is in an airspace wherever it is in an area, as openAIP and
 * EasyVFR may have the same a little differently.
 *
 * @param {Pick<DrawnSpace, "in">} one
 * @param {NotamSpace} space
 */
const isOver = (one, { in: parts }) =>
  parts.every(([from, to]) =>
    one.in.some(([start, end]) => start < to && end > from),
  );
