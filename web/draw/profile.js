// The profile opened large: the flight from the side, as much of it as is looked
// at, with the airspace on its way by name. By the mile, not by the minute, as
// airspace and hills stay where they are whatever is picked.

/**
 * @import {
 *   Choice,
 *   DrawnAir,
 *   Ground,
 *   PeakName,
 * } from "../planner.d.ts"
 */
/** @import { Box, DrawnSpace, DrawnSpaces, Line, Sky } from "./types.d.ts" */
/** @import { View } from "./view.js" */

import { ZERO, bandElements, zeroRows } from "./clouds.js";
import { atDistance, atMinute } from "./flight.js";
import { crosses, grown, linesThrough, meets } from "./geometry.js";
import { hillElements, peakOf } from "./hills.js";
import { highestOf, peakNames } from "./peaks.js";
import { outlineOf, shapeClass, spaceClass } from "./spaces.js";
import { cut, svg, text, through, widthOf } from "./svg.js";
import {
  SIGN,
  WEATHER,
  signBox,
  signPlaces,
  stretchesOf,
  weatherSign,
} from "./weather.js";
import { windElements } from "./wind.js";
import { altitudeText, number, pointText } from "./words.js";

/** The room around the sky: at its sides, and below it for names and miles. */
const SIDE = 14;
const FOOT = 40;
/** The sizes of the words: names, and figures. */
const SIZE = 13;
const SMALL = 12;
/** How high a line of words is. */
const LINE = 15;
/** The least px between two lines of altitudes, and between two of miles. */
const APART = { ft: 40, nm: 64 };
/** How far beyond the sky what is cut off there ends, px. */
const BEYOND = 12;
/** How much there is to see above the flight and the ground, ft. */
const ABOVE = 3000;
const THOUSAND = 1000;
/** The least of a way to look at, NM. */
const LEAST_NM = 4;
/** From this width on the arrows of the wind are as large as a PC's, px. */
const WIDE = 700;
/** The radius of a point, px. */
const DOT = 4.5;

/**
 * What is drawn: the flight as picked, its other altitudes for their wind, and
 * what is around it.
 *
 * @typedef {{
 *   pick: Choice,
 *   others: Choice[],
 *   ground: Ground,
 *   air: DrawnAir,
 *   spaces: DrawnSpaces,
 *   peaks: PeakName[],
 * }} Around
 */

/**
 * The smallest share of a profile to look at.
 *
 * @param {Choice} pick
 */
export const leastOf = ({ dist }) => Math.min(1, LEAST_NM / (dist || 1));

/**
 * How much of a profile its sky takes, and what is left of that, as shares.
 *
 * @param {number} width as for profileElement
 * @param {number} height
 */
export const skyOf = (width, height) => ({
  wide: Math.max(width - 2 * SIDE, 1) / width,
  high: Math.max(height - FOOT, 1) / height,
  left: SIDE / width,
});

/**
 * The lowest and the highest altitude drawn, in whole thousands of feet.
 *
 * @param {Around} around
 */
function rangeOf({ pick, ground }) {
  const whole = (/** @type {number} */ ft) => Math.ceil(ft / THOUSAND);
  const highest = ground.ft.reduce((high, ft) => Math.max(high, ft), pick.top);
  return {
    low: (whole(Math.min(...pick.elev)) - 1) * THOUSAND,
    high: whole(highest + ABOVE) * THOUSAND,
  };
}

/**
 * Where everything stands, px: the sky of a view.
 *
 * @param {Around} around
 * @param {View} view
 * @param {number} width
 * @param {number} height
 */
function frameOf(around, { x: left, y: top, share }, width, height) {
  const { low, high } = rangeOf(around);
  const { dist } = around.pick;
  // Of a large text there may be no room left for it at all.
  const sky = {
    width: Math.max(width - 2 * SIDE, 1),
    height: Math.max(height - FOOT, 1),
  };
  const perNM = sky.width / (dist * share || 1);
  const perFt = sky.height / ((high - low) * share);
  const highest = high - top * (high - low);
  /** @type {Sky & typeof sky & { perNM: number, perFt: number, highest: number }} */
  const frame = {
    ...sky,
    ...{ perNM, perFt, highest },
    // A flight by its miles, as one of an aircraft nobody knows.
    form: "blank",
    span: dist,
    x: (nm) => SIDE + (nm - left * dist) * perNM,
    y: (ft) => (highest - ft) * perFt,
    sky: -BEYOND,
    axis: sky.height + BEYOND,
  };
  return frame;
}

/** How often a pattern was drawn, for their names. */
let drawn = 0;

/**
 * The profile, as large as asked for.
 *
 * @param {Around} around
 * @param {View} view
 * @param {number} width px, for a text size of 16 px
 * @param {number} height
 * @param {Box[]} taken what is on it already, which no words go below
 */
export function profileElement(around, view, width, height, taken) {
  const { pick, ground, air, spaces } = around;
  const frame = frameOf(around, view, width, height);
  const { x, y } = frame;
  const way = wayOf(frame, pick);
  // It ends 1,000 ft above the field, and one without a climb begins there.
  const ends = endsOf(pick);
  const poles = ends
    .filter(({ line }) => line !== null)
    .map(({ nm, ft, line }) => ({
      ...{ x1: x(nm), y1: y(line ?? ft) },
      ...{ x2: x(nm), y2: y(ft) },
    }));
  const dots = pick.points.map(({ nm }, i) => {
    const end = i === 0 ? ends[0] : i === pick.points.length - 1 && ends[1];
    return { x: x(nm), y: y(end ? end.ft : heightAt(pick, nm)) };
  });
  const words = new Words(
    frame,
    [...linesThrough(way), ...poles],
    [
      ...taken,
      ...dots.map(({ x: left, y: top }) =>
        grown({ left, top, right: left, bottom: top }, DOT),
      ),
    ],
  );
  const hills = linesThrough(
    ground.nm.map((nm, i) => [x(nm), y(ground.ft[i])]),
  );
  const zero = zeroRows(frame, x, air.zero, pick.dist);
  const figures = [
    ...weatherElements(frame, pick, way, words),
    ...levelElements(frame, pick, words),
    ...peakElements(frame, around, words),
    ...zeroWords(zero, words),
  ];
  const names = spaceNames(frame, spaces.spaces, words, hills);
  // Some of them may be missing between the others.
  const grid = gridElements(frame, words);
  const sky = svg(
    "svg",
    { width, height: frame.height },
    ...grid.lines,
    ...bandElements(frame, x, air.clouds),
    ...zero.map((row) => svg("path", { class: "fd-zero", d: through(row) })),
    ...gapElements(frame, spaces, words),
    ...[...spaces.spaces]
      .sort((a, b) => Number(a.asks) - Number(b.asks))
      .map((space) => spaceElement(frame, space)),
    svg("g", { class: "fd-hills" }, ...hillElements(frame, pick, null, ground)),
    ...poles.map(({ x1, y1, y2 }) =>
      svg("path", { class: "fd-circuit", d: `M${x1} ${y1}V${y2}` }),
    ),
    svg("path", {
      class: pick.path.length > 0 ? "fd-line" : "fd-guess",
      d: through(way),
    }),
    ...arrowsOf(frame, around, words),
    ...dots.map(({ x: cx, y: cy }) =>
      svg("circle", { class: "fd-dot", ...{ cx, cy, r: DOT } }),
    ),
    ...grid.words,
    ...figures,
    ...names,
  );
  return svg(
    "svg",
    { viewBox: `0 0 ${width} ${height}`, "font-size": SIZE },
    sky,
    svg("path", {
      class: "fd-axis",
      d: `M0 ${frame.height + 0.5}H${width}`,
    }),
    ...footElements(frame, pick, width),
  );
}

/**
 * The flight's line, px.
 *
 * @param {ReturnType<typeof frameOf>} frame
 * @param {Choice} pick
 * @returns {[number, number][]}
 */
const wayOf = ({ x, y }, { path, heights, points }) =>
  path.length > 0
    ? path.map(([nm, ft]) => [x(nm), y(ft)])
    : heights.flatMap((ft, i) => [
        [x(points[i].nm), y(ft)],
        [x(points[i + 1].nm), y(ft)],
      ]);

/**
 * How high the flight is so far from its start, ft.
 *
 * @param {Choice} pick
 * @param {number} nm
 */
function heightAt(pick, nm) {
  if (pick.path.length > 0) {
    return atDistance(pick, nm).ft;
  }
  const leg = pick.points.findIndex((point) => point.nm >= nm);
  return pick.heights[Math.max(leg - 1, 0)];
}

/**
 * The airfields at both ends, and how high the flight's line is above or below
 * them, null where it ends at them, or where nobody knows its climb.
 *
 * @param {Choice} pick
 * @returns {{ nm: number, ft: number, line: number | null }[]}
 */
export function endsOf({ path, points, elev }) {
  const all = [path[0], path[path.length - 1]];
  return [points[0], points[points.length - 1]].map(({ nm }, i) => {
    const line = all[i]?.[1] ?? elev[i];
    return {
      // Where the line ends, as the way may be a hair longer.
      nm: all[i]?.[0] ?? nm,
      ft: elev[i],
      line: Math.abs(line - elev[i]) > 1 ? line : null,
    };
  });
}

/**
 * The wind: arrows on the flight's line, and at its other altitudes, each where
 * nothing else is.
 *
 * @param {ReturnType<typeof frameOf>} frame
 * @param {Around} around
 * @param {Words} words
 */
function arrowsOf(frame, { pick, others }, words) {
  const { x, y, width, height } = frame;
  /** @type {Parameters<typeof windElements>[0]} */
  const sky = {
    form: width < WIDE ? "keys" : "rows",
    ...{ y, left: x(0), width: width + 2 * SIDE },
  };
  /** @type {(choice: Choice, isOwn: boolean) => Element[]} */
  const blown = (choice, isOwn) =>
    windElements(
      sky,
      {
        xOf: (minutes) => x(atMinute(choice, minutes).nm),
        minuteAt: (at) => atDistance(choice, (at - x(0)) / frame.perNM).min,
      },
      choice,
      ({ left, top, right, bottom }) =>
        top > 0 &&
        bottom < height &&
        words.takes(left, top, right - left, bottom - top, isOwn),
      isOwn,
    );
  return [
    ...blown(pick, true),
    // Those in steps are as high as others.
    ...others
      .filter(({ levels }) => new Set(levels).size === 1)
      .flatMap((choice) => blown(choice, false)),
  ];
}

/**
 * The signs of the weather that the flight runs into, at its line with a word
 * beside each, or alone where there is no room for that.
 *
 * @param {ReturnType<typeof frameOf>} frame
 * @param {Choice} pick
 * @param {[number, number][]} way the line, px
 * @param {Words} words
 */
function weatherElements({ x, width }, pick, way, words) {
  /** @type {(at: number) => number} */
  const lineAt = (at) => {
    const i = Math.max(
      1,
      way.findIndex(([to]) => to >= at),
    );
    const [[x1, y1], [x2, y2]] = [way[i - 1], way[i]];
    return y1 + ((y2 - y1) * (at - x1)) / (x2 - x1 || 1);
  };
  return stretchesOf(pick.weather, x).flatMap(({ kind, ...stretch }) => {
    const left = Math.max(stretch.left, 0);
    const right = Math.min(stretch.right, width + SIDE);
    if (right <= left) {
      return [];
    }
    const { name } = WEATHER[kind];
    const places = signPlaces({ left, right }, lineAt);
    for (const wide of [widthOf(name, SMALL) + 5, 0]) {
      for (const place of places) {
        // The sign and its word are in the middle together.
        const at = { x: place.x - wide / 2, y: place.y };
        const box = signBox(at);
        if (words.takes(box.left, box.top, 2 * SIGN.x + wide, 2 * SIGN.y)) {
          return [
            weatherSign(kind, at.x, at.y),
            ...(wide > 0
              ? [
                  text(box.right + 5, at.y + SMALL * 0.36, name, {
                    class: "fd-halo",
                    "font-size": SMALL,
                  }),
                ]
              : []),
          ];
        }
      }
    }
    return [];
  });
}

/**
 * How high a flight level really is by the QNH, at its line: the longest part of
 * each says it.
 *
 * @param {ReturnType<typeof frameOf>} frame
 * @param {Choice} pick
 * @param {Words} words
 */
function levelElements({ x, y, width }, pick, words) {
  const { qnh, levels, levelUnits, heights, points } = pick;
  if (qnh === null) {
    return [];
  }
  return [...new Set(levels)].flatMap((level) => {
    const legs = [...levels.keys()].filter(
      (i) => levels[i] === level && levelUnits[i] === "FL",
    );
    if (
      legs.length === 0 ||
      heights[legs[0]] === level ||
      heights[legs[0]] > pick.top
    ) {
      return [];
    }
    const name = altitudeText(level, "FL");
    const short = `${name} is ${number(heights[legs[0]])} ft`;
    const from = Math.max(x(points[legs[0]].nm), 0);
    const to = Math.min(x(points[legs[legs.length - 1] + 1].nm), width + SIDE);
    const at = y(heights[legs[0]]);
    for (const label of [`${short} at QNH ${qnh}`, short]) {
      const wide = widthOf(label, SMALL);
      for (const top of [at - LINE - 7, at + 7, at - LINE - 24, at + 24]) {
        for (let left = (from + to - wide) / 2, by = 0; by < (to - from) / 2;) {
          for (const place of [left - by, left + by]) {
            if (words.takes(place, top, wide, LINE)) {
              return [
                text(place, top + SMALL - 1, label, {
                  class: "fd-halo",
                  "font-size": SMALL,
                }),
              ];
            }
          }
          by += 8;
        }
      }
    }
    return [];
  });
}

/**
 * The height of the highest hill at it, where it is in sight, with its name, and
 * the names of others and of passes.
 *
 * @param {ReturnType<typeof frameOf>} frame
 * @param {Around} around
 * @param {Words} words
 */
function peakElements(frame, { pick, ground, peaks }, words) {
  const peak = peakOf(pick, ground);
  if (!peak) {
    return [];
  }
  const highest = peak.isHill ? highestOf(peaks, ground, peak) : null;
  const others = peaks.filter((one) => one !== highest);
  return [
    ...highestElements(frame, peak, highest, ground, words),
    ...peakNames(frame, ground, others, words),
  ];
}

/**
 * @param {ReturnType<typeof frameOf>} frame
 * @param {NonNullable<ReturnType<typeof peakOf>>} peak
 * @param {PeakName | null} highest
 * @param {Ground} ground
 * @param {Words} words
 */
function highestElements({ x, y, width }, peak, highest, ground, words) {
  const [from, to] = [x(ground.nm[peak.first]), x(ground.nm[peak.last])];
  if (to < 0 || from > width + SIDE) {
    return [];
  }
  const top = y(ground.ft[peak.first]);
  const middle = (Math.max(from, 0) + Math.min(to, width + SIDE)) / 2;
  const named = highest && peak.words.replace(" ", ` ${highest.name}, `);
  for (const label of named ? [named, peak.words] : [peak.words]) {
    const wide = widthOf(label, SMALL);
    // Rather in the hill than above it.
    for (const down of [4, 20, 36, 52, -LINE - 3, -LINE - 19]) {
      for (const by of [0, 12, -12, 24, -24, 40, -40, 60, -60]) {
        const left = middle - wide / 2 + by;
        if (words.takes(left, top + down, wide, LINE)) {
          return [
            text(left, top + down + SMALL - 1, label, {
              class: `${peak.of} fd-halo`,
              "font-size": SMALL,
            }),
          ];
        }
      }
    }
  }
  return [];
}

/**
 * The words of the line of 0 °C, above it or below.
 *
 * @param {[number, number][][]} rows its parts
 * @param {Words} words
 */
function zeroWords(rows, words) {
  const wide = widthOf(ZERO, SMALL);
  for (const [x, y] of rows.flat().reverse()) {
    for (const top of [y - LINE - 1, y + 3]) {
      for (const left of [x - wide - 4, x + 4]) {
        if (words.takes(left, top, wide, LINE)) {
          return [
            text(left, top + SMALL - 1, ZERO, {
              class: "fd-d fd-halo",
              "font-size": SMALL,
            }),
          ];
        }
      }
    }
  }
  return [];
}

/** The words in the sky: each where it covers nothing else. */
export class Words {
  /**
   * @param {Pick<Sky, "sky"> & { width: number, height: number }} frame
   * @param {Line[]} lines the flight's, which no word covers
   * @param {Box[]} taken
   */
  constructor({ width, height }, lines, taken) {
    this.room = { left: SIDE / 2, top: 2, right: width + SIDE, bottom: height };
    this.lines = lines;
    this.taken = [...taken];
  }

  /**
   * Takes the room for lines of words, if it is free, or for an arrow.
   *
   * @param {number} left
   * @param {number} top
   * @param {number} width
   * @param {number} height
   * @param {boolean} [isOnLine] whether it may be on the flight's line
   */
  takes(left, top, width, height, isOnLine = false) {
    const box = { left, top, right: left + width, bottom: top + height };
    const { room } = this;
    const isFree =
      left >= room.left &&
      top >= room.top &&
      box.right <= room.right &&
      box.bottom <= room.bottom &&
      !this.taken.some((other) => meets(grown(box, 3), other)) &&
      (isOnLine || !this.lines.some((line) => crosses(line, grown(box, 4))));
    if (isFree) {
      this.taken.push(box);
    }
    return isFree;
  }
}

/**
 * The first of the steps that are so many px apart at least.
 *
 * @param {number} per px for 1
 * @param {number} apart
 * @param {number} unit the smallest step
 */
function stepOf(per, apart, unit) {
  for (let ten = unit; ; ten *= 10) {
    const step = [ten, 2 * ten, 5 * ten].find((one) => one * per >= apart);
    if (step) {
      return step;
    }
  }
}

/**
 * The altitudes, as lines with their figures at the left.
 *
 * @param {ReturnType<typeof frameOf>} frame
 * @param {Words} words
 */
function gridElements(frame, words) {
  const { perFt, highest, width, height, y } = frame;
  const step = stepOf(perFt, APART.ft, 100);
  /** @type {Element[]} */
  const lines = [];
  /** @type {Element[]} */
  const figures = [];
  const last = highest - height / perFt;
  for (let ft = Math.floor(highest / step) * step; ft > last; ft -= step) {
    const at = Math.round(y(ft)) + 0.5;
    lines.push(svg("path", { class: "fd-grid", d: `M0 ${at}H${2 * width}` }));
    const label = `${number(ft)} ft`;
    if (words.takes(8, at - SMALL - 2, widthOf(label, SMALL), SMALL + 2)) {
      figures.push(
        text(8, at - 4, label, { class: "fd-d fd-halo", "font-size": SMALL }),
      );
    }
  }
  return { lines, words: figures };
}

/**
 * An airspace, as far as it is in sight.
 *
 * @param {ReturnType<typeof frameOf>} frame
 * @param {DrawnSpace} space
 */
function spaceElement(frame, space) {
  const outline = outlineOf(frame, frame.x, space);
  return svg("path", {
    class: shapeClass(space),
    d: outline.length > 0 ? through(outline) + "Z" : "",
  });
}

/**
 * Between which limits an airspace is: of a NOTAM one of them may be missing.
 *
 * @param {DrawnSpace} space
 */
const limitsOf = ({ floor, ceiling }) =>
  floor && ceiling
    ? `${floor} – ${ceiling}`
    : floor
      ? `from ${floor}`
      : ceiling && `up to ${ceiling}`;

/**
 * A way to write what an airspace is: its words, one line or two, and whether
 * they go up, as in one that is higher than wide.
 *
 * @typedef {{ name: string, second: string, isUp: boolean }} Form
 */

/**
 * The ways to write it, best first: all of its name before its limits, and a
 * name that is cut, or its kind alone, only where nothing else has room.
 *
 * @param {DrawnSpace} space
 * @param {number} room px across
 * @returns {Form[]}
 */
function formsOf(space, room) {
  const { told } = space;
  const limits = limitsOf(space);
  // When it is active is more than how high it is.
  const seconds = told ? [`${limits} · ${told}`, told, limits] : [limits];
  const name = space.name && ` ${space.name}`;
  const rest = room - widthOf(space.kind, SIZE, true);
  // As much of its name as says something.
  const short = rest >= 40 ? cut(name, rest, SIZE) : "";
  return [
    ...seconds.flatMap((second) => [
      { name, second, isUp: false },
      { name, second, isUp: true },
    ]),
    { name, second: "", isUp: false },
    { name, second: "", isUp: true },
    { name: short, second: told ?? limits, isUp: false },
    { name: short, second: "", isUp: false },
    { name: "", second: "", isUp: false },
  ];
}

/**
 * The names of the airspaces and their limits, each within its own, what the
 * flight is in first: less of it where there is little room, and only what is
 * above the hills.
 *
 * @param {ReturnType<typeof frameOf>} frame
 * @param {DrawnSpace[]} spaces
 * @param {Words} words
 * @param {Line[]} hills
 */
function spaceNames(frame, spaces, words, hills) {
  /** @type {(box: Box) => boolean} */
  const isAbove = ({ left, right, bottom }) =>
    !hills.some(
      ({ x1, x2, y1, y2 }) =>
        x1 < right && x2 > left && Math.min(y1, y2) < bottom,
    );
  const { x, y, width, height } = frame;
  const boxes = spaces.map((space) => {
    const { nm, low, high } = space;
    return {
      space,
      left: Math.max(x(nm[0]), 0) + 6,
      right: Math.min(x(nm[nm.length - 1]), width + 2 * SIDE) - 6,
      top: Math.max(y(Math.min(...high)), 0) + 5,
      bottom: Math.min(y(Math.max(...low)), height) - 4,
    };
  });
  const sizeOf = (/** @type {Box} */ box) =>
    (box.right - box.left) * (box.bottom - box.top);
  /** @type {(box: Box, size: { wide: number, high: number }) => Box | null} */
  const placeIn = (box, { wide, high }) => {
    for (let top = box.top; top + high <= box.bottom; top += 7) {
      for (let left = box.left; left + wide <= box.right; left += 6) {
        const own = { left, top, right: left + wide, bottom: top + high };
        if (isAbove(own) && words.takes(left, top, wide, high)) {
          return own;
        }
      }
    }
    return null;
  };
  return boxes
    .filter((box) => box.right > box.left && box.bottom > box.top)
    .sort(
      (a, b) =>
        Number(b.space.asks) - Number(a.space.asks) || sizeOf(b) - sizeOf(a),
    )
    .flatMap((box) => {
      const { space } = box;
      const own = widthOf(space.kind, SIZE, true);
      for (const form of formsOf(space, box.right - box.left)) {
        const { name, second, isUp } = form;
        const long = Math.max(
          own + widthOf(name, SIZE),
          second ? widthOf(second, SMALL) : 0,
        );
        const lines = second ? 2 * LINE : LINE;
        const at = placeIn(
          box,
          isUp ? { wide: lines, high: long } : { wide: long, high: lines },
        );
        if (at) {
          return nameElements(space, form, at);
        }
      }
      return [];
    });
}

/**
 * @param {DrawnSpace} space
 * @param {Form} form
 * @param {Box} box
 */
function nameElements(space, { name, second, isUp }, { left, top, bottom }) {
  const transform = isUp ? `translate(${left} ${bottom}) rotate(-90)` : null;
  const [x, y] = isUp ? [0, 0] : [left, top];
  const of = spaceClass(space) ? "fd-halo fd-in-space" : "fd-halo";
  return [
    text(
      x,
      y + SIZE - 1,
      [
        { text: space.kind, as: "bold" },
        { text: name, as: "" },
      ],
      { class: of, transform },
    ),
    ...(second
      ? [
          text(x, y + SIZE - 1 + LINE, second, {
            class: "fd-d fd-halo",
            "font-size": SMALL,
            transform,
          }),
        ]
      : []),
  ];
}

/**
 * Where nobody knows of any airspace: hatched, so that it isn't taken for none.
 *
 * @param {ReturnType<typeof frameOf>} frame
 * @param {DrawnSpaces} spaces
 * @param {Words} words
 */
function gapElements({ x, height, width }, { known, gaps }, words) {
  if (!known || gaps.length === 0) {
    return [];
  }
  const id = `fd-gap-${++drawn}`;
  const label = "No airspace data";
  const wide = widthOf(label, SMALL);
  return [
    svg(
      "pattern",
      {
        id,
        ...{ width: 8, height: 8, patternUnits: "userSpaceOnUse" },
        patternTransform: "rotate(45)",
      },
      svg("path", { class: "fd-hatch", d: "M0 0V8" }),
    ),
    ...gaps.flatMap(([from, to]) => {
      const [left, right] = [x(from), x(to)];
      const seen = Math.max(left, 0) + 8;
      const isSaid =
        seen + wide <= Math.min(right, width + SIDE) &&
        words.takes(seen, 8, wide, LINE);
      return [
        svg("rect", {
          ...{ x: left, y: 0, width: right - left, height },
          fill: `url(#${id})`,
        }),
        ...(isSaid
          ? [
              text(seen, 8 + SMALL, label, {
                class: "fd-d fd-halo",
                "font-size": SMALL,
              }),
            ]
          : []),
      ];
    }),
  ];
}

/**
 * The points below the sky, and the miles.
 *
 * @param {ReturnType<typeof frameOf>} frame
 * @param {Choice} pick
 * @param {number} width
 */
function footElements({ x, height, perNM }, { points, dist }, width) {
  /** @type {Element[]} */
  const out = [];
  const last = points.length - 1;
  /** @type {[number, number][]} */
  const said = [];
  // The ends come first, then the others from the start on.
  const order = [0, last, ...points.keys()].filter(
    (at, i, all) => all.indexOf(at) === i,
  );
  for (const i of order) {
    const at = x(points[i].nm);
    if (at < 0 || at > width) {
      continue;
    }
    out.push(
      svg("path", {
        class: "fd-axis",
        d: `M${Math.round(at) + 0.5} ${height}v6`,
      }),
    );
    const isEnd = i === 0 || i === last;
    const name = points[i].coded ? points[i].id : pointText(points[i]);
    const half = widthOf(name, SIZE, isEnd) / 2;
    const middle = Math.min(Math.max(at, half + 2), width - half - 2);
    if (said.some(([a, b]) => middle + half + 6 > a && middle - half - 6 < b)) {
      continue;
    }
    said.push([middle - half, middle + half]);
    out.push(
      text(middle, height + 19, name, {
        class: isEnd ? "fd-bold" : "",
        "text-anchor": "middle",
      }),
    );
  }
  const step = stepOf(perNM, APART.nm, 1);
  for (let nm = step; nm < dist; nm += step) {
    const at = x(nm);
    if (at > 20 && at < width - 20) {
      out.push(
        text(at, height + 35, `${number(nm)} NM`, {
          class: "fd-d",
          "font-size": SMALL,
          "text-anchor": "middle",
        }),
      );
    }
  }
  return out;
}
