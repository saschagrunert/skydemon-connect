// The sky: the clock's axis, the pick's line with its points, and the
// hairlines of the other choices.

/** @import { Choice, ChoicePoint, PointKind } from "../planner.d.ts" */
/** @import { Frame, Level, Scene, Shape } from "./types.d.ts" */

import { blockElements } from "./blocks.js";
import { atDistance, atMinute, lasts, levelsOf, lineOf } from "./flight.js";
import { isNarrow } from "./frame.js";
import { isBlown } from "./scene.js";
import { levelsOn, splitLine, spotsOf } from "./shape.js";
import { round, sharp, svg, through } from "./svg.js";
import { isWindy } from "./wind.js";

/**
 * How many times as large as drawn a symbol is.
 *
 * @param {Frame} frame
 */
export const symbolScale = (frame) => (frame.form === "rows" ? 1 : 0.86);

/** Half a symbol's height, px. */
export const SYMBOL_RADIUS = 8;

/**
 * The elements of a point's symbol, as on a chart, about 0,0 and 14 px
 * wide.
 *
 * @param {PointKind} kind
 */
export function symbolParts(kind) {
  switch (kind) {
    case "Aerodrome":
      return [svg("path", { d: "M0-8V8M-8 0H8" }), svg("circle", { r: 4.8 })];
    case "Radio aid":
      return [
        svg("path", { d: "M-3.5-6h7L7 0 3.5 6h-7L-7 0Z" }),
        svg("circle", { r: 1.5, class: "fd-full" }),
      ];
    case "Reporting point":
      return [svg("path", { d: "M0-6.6 6.4 4.8H-6.4Z" })];
    default:
      return [
        svg("path", {
          d: "M0-7.4 2.2-2.2 7.4 0 2.2 2.2 0 7.4-2.2 2.2-7.4 0-2.2-2.2Z",
        }),
      ];
  }
}

/**
 * A symbol, with a ring of the page's colour around it.
 *
 * @param {PointKind} kind
 * @param {number} x
 * @param {number} y
 * @param {number} scale
 */
const symbol = (kind, x, y, scale) =>
  svg(
    "g",
    {
      class: "fd-symbol",
      transform: `translate(${round(x)} ${round(y)}) scale(${scale})`,
    },
    svg("g", { class: "fd-ring" }, ...symbolParts(kind)),
    ...symbolParts(kind),
  );

/**
 * The pick's line, blocks and points, as they stand in shape.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape | null} shape null where the aircraft isn't known
 * @param {{ named: Set<number>, gaps: ({ x: number, width: number } | null)[] }} words
 *   the points with a name, and the room for the altitudes that stand in
 *   their own line
 * @returns {{ line: SVGElement[], points: SVGElement[], full: Set<number> }}
 *   full are the points with a symbol, not only a dot
 */
export function wayElements(frame, pick, shape, { named, gaps }) {
  const spots = spotsOf(frame, pick, shape);
  const scale = symbolScale(frame);
  const full = withSymbol(frame, spots, pick.points, named);
  /** @type {(i: number) => boolean} */
  const isField = (i) => pick.points[i].kind === "Aerodrome";
  const poles = spots
    .filter((_, i) => isField(i))
    .map(({ x, ft }) =>
      svg("path", {
        class: "fd-axis",
        d: `M${sharp(x)} ${Math.round(frame.axis)}V${round(frame.y(ft))}`,
      }),
    );
  /** @type {(i: number, px: number) => boolean} */
  const isFree = (i, px) =>
    [...full].every((j) => distance(frame, spots[i], spots[j]) >= px);
  const points = spots.flatMap(({ x, ft }, i) => {
    const y = frame.y(ft);
    if (full.has(i)) {
      return [symbol(pick.points[i].kind, isField(i) ? sharp(x) : x, y, scale)];
    }
    const { extra } = pick.points[i];
    if (!isFree(i, (extra ? 11 : 14) * scale)) {
      return [];
    }
    if (extra) {
      return [svg("circle", { class: "fd-dot fd-extra", cx: x, cy: y, r: 3 })];
    }
    return spots.length > CROWD
      ? [svg("circle", { class: "fd-speck", cx: x, cy: y, r: 1.6 * scale })]
      : [svg("circle", { class: "fd-dot", cx: x, cy: y, r: 3 })];
  });
  const line = shape
    ? lineElements(frame, pick, shape)
    : guessElements(frame, levelsOn(frame, pick), gaps);
  return { line: [...line, ...poles], points, full };
}

/**
 * The line of a flight and its strip. It ends 1,000 ft above the field: a
 * thin line goes down from there, and one up to where it begins, for an
 * aircraft without a climb.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape} shape
 */
function lineElements(frame, pick, shape) {
  const { before, after } =
    shape.dry < shape.end
      ? splitLine(shape.line, shape.dry)
      : { before: shape.line, after: [] };
  const parts = [before, after]
    .filter((part) => part.length > 0)
    .map((part) => placesOf(frame, part));
  const last = parts[parts.length - 1];
  const end = last[last.length - 1];
  end[0] = sharp(end[0]);
  const start = parts[0][0];
  const from = frame.y(pick.elev[0]);
  return [
    from - start[1] > 1 &&
      svg("path", {
        class: "fd-circuit",
        d: `M${sharp(start[0])} ${round(from)}V${round(start[1])}`,
      }),
    svg("path", {
      class: "fd-circuit",
      d: `M${end[0]} ${round(end[1])}V${round(frame.y(pick.elev[1]))}`,
    }),
    ...parts.map((part, i) =>
      svg("path", {
        class: i === 0 ? "fd-line" : "fd-line fd-missing",
        d: through(part),
      }),
    ),
    ...(frame.strip
      ? [
          svg(
            "g",
            { class: "fd-strip" },
            ...blockElements(
              frame,
              shape.strip,
              frame.strip.y + frame.strip.height / 2,
              shape.dry < shape.end ? shape.dry : Infinity,
            ),
          ),
        ]
      : []),
  ].filter((element) => element !== false);
}

/**
 * The air below the line of a flight, down to the clock's axis.
 *
 * @param {Frame} frame
 * @param {Shape | null} shape null where the aircraft isn't known
 */
export function belowElements(frame, shape) {
  if (!shape) {
    return [];
  }
  const places = placesOf(frame, shape.line);
  const foot = round(frame.axis);
  const [[from], [to]] = [places[0], places[places.length - 1]];
  const d = `${through(places)}V${foot}H${round(from)}Z`;
  return to > from ? [svg("path", { class: "fd-below", d })] : [];
}

/**
 * The altitudes alone, dashed, as neither climb nor descent is known, with
 * a gap for the words of each.
 *
 * @param {Frame} frame
 * @param {Level[]} levels
 * @param {({ x: number, width: number } | null)[]} gaps
 */
const guessElements = (frame, levels, gaps) =>
  levels.map((level, i) => {
    const y = round(frame.y(level.ft));
    const [from, to] = [frame.x(level.from), frame.x(level.to)];
    const gap = gaps[i];
    const half = gap ? gap.width / 2 + 7 : 0;
    const d = gap
      ? `M${round(gap.x - half)} ${y}H${round(from)}` +
        `M${round(gap.x + half)} ${y}H${round(to)}`
      : `M${round(from)} ${y}H${round(to)}`;
    return svg("path", { class: "fd-guess", d });
  });

/** @typedef {{ x: number, ft: number }} Spot */

/**
 * @param {Frame} frame
 * @param {Spot} a
 * @param {Spot} b
 */
const distance = (frame, a, b) =>
  Math.hypot(a.x - b.x, frame.y(a.ft) - frame.y(b.ft));

/** The px between two symbols, at least. */
const SYMBOL_GAP = 17;
/** From so many points on, those without a name below are dots. */
export const CROWD = 20;

/**
 * The points with room for their symbol, those with a name below the clock
 * first. Among very many the others have none, or they would hide the line, nor
 * do those of a SID or a STAR, which the route hasn't got.
 *
 * @param {Frame} frame
 * @param {Spot[]} spots
 * @param {ChoicePoint[]} points
 * @param {Set<number>} named
 */
function withSymbol(frame, spots, points, named) {
  const px = SYMBOL_GAP * symbolScale(frame);
  /** @type {Set<number>} */
  const full = new Set();
  for (const first of points.length > CROWD ? [true] : [true, false]) {
    spots.forEach((spot, i) => {
      if (
        !points[i].extra &&
        named.has(i) === first &&
        [...full].every((j) => distance(frame, spots[j], spot) >= px)
      ) {
        full.add(i);
      }
    });
  }
  return full;
}

/**
 * Whether a choice that isn't picked has a line.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 */
const hasLine = ({ question }, { plan, levels }) =>
  plan || question !== "altitude" || new Set(levels).size === 1;

/**
 * Of some choices those that have a line beside the pick's: on a phone only the
 * plan.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {Choice[]} some
 */
export const withLine = (frame, scene, some) =>
  some.filter(
    (choice) =>
      choice !== scene.pick &&
      !isBlown(choice) &&
      hasLine(scene, choice) &&
      (choice.plan || !isNarrow(frame)),
  );

/**
 * The line of a choice that isn't picked, px. One of another altitude ends
 * where it starts down: the ways down are a tangle. One the wind is too
 * strong for has none.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {Choice} choice
 * @returns {[number, number][]}
 */
export function hairline(frame, scene, choice) {
  if (isBlown(choice) || !hasLine(scene, choice)) {
    return [];
  }
  if (choice.path.length === 0) {
    return levelsOf(choice).flatMap((level) => {
      const y = frame.y(level.ft);
      return /** @type {[number, number][]} */ ([
        [frame.x(level.from), y],
        [frame.x(level.to), y],
      ]);
    });
  }
  const line = lineOf(choice, !isWhole(scene, choice));
  return placesOf(frame, inSky(frame, line));
}

/**
 * The part of a line of minutes and feet up to the right edge of the drawing:
 * above keys a flight longer than the pick goes beyond, see spanOf.
 *
 * @param {Frame} frame
 * @param {[number, number][]} line
 */
const inSky = (frame, line) =>
  splitLine(line, (frame.width - frame.left) / frame.scaleX).before;

/**
 * Where a line of minutes and feet stands, px.
 *
 * @param {Frame} frame
 * @param {[number, number][]} line
 * @returns {[number, number][]}
 */
export const placesOf = (frame, line) =>
  line.map(([minutes, ft]) => [frame.x(minutes), frame.y(ft)]);

/**
 * Whether the way down of a choice that isn't picked is drawn too.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 */
export const isWhole = (scene, choice) =>
  choice.plan || scene.question !== "altitude";

/**
 * The hairlines of the choices not picked, the plan above them. The points
 * of a route are dots. In the wind the others' level parts are its arrows,
 * see windElements: only their climb is a line.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @returns {{ elements: SVGElement[], dots: [number, number][] }}
 */
export function otherElements(frame, scene) {
  const { question, others } = scene;
  /** @type {[number, number][]} */
  const dots = [];
  const kind = question === "altitude" ? "fd-hair" : "fd-hair fd-few";
  const elements = withLine(frame, scene, others)
    .sort((a, b) => Number(a.plan) - Number(b.plan))
    .flatMap((choice) => {
      const line = svg("path", {
        class: choice.plan ? "fd-was" : kind,
        "data-id": choice.id,
        d:
          isWindy(scene) && !choice.plan
            ? slopesThrough(hairline(frame, scene, choice))
            : through(hairline(frame, scene, choice)),
      });
      const points = isDotted(frame, scene, choice)
        ? choice.points.slice(1, -1).filter(({ extra }) => !extra)
        : [];
      return [
        line,
        ...points.flatMap((point) => {
          const place = atDistance(choice, point.nm);
          const [x, y] = [frame.x(place.min), frame.y(place.ft)];
          if (x + DOT_RADIUS > frame.width) {
            return [];
          }
          dots.push([x, y]);
          return svg("circle", {
            class: choice.plan ? "fd-point fd-was" : "fd-point",
            cx: x,
            cy: y,
            r: DOT_RADIUS,
          });
        }),
      ];
    });
  return { elements, dots };
}

/**
 * The path through places without its level parts.
 *
 * @param {[number, number][]} places
 */
const slopesThrough = (places) =>
  places
    .slice(1)
    .map((to, i) => [places[i], to])
    .filter(([from, to]) => Math.abs(from[1] - to[1]) > 0.05)
    .map(([from, to], i, all) =>
      i > 0 && all[i - 1][1] === from
        ? `L${through([to]).slice(1)}`
        : through([from, to]),
    )
    .join("");

/** Up to so many routes all have their points. */
const DOTTED = 4;

/**
 * Whether another choice has its points as dots, where routes are compared:
 * on a phone or among many routes only the plan, as more are a tangle, and
 * beside rows none that isn't one of them.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {Choice} choice
 */
function isDotted({ form }, { question, list }, choice) {
  if (question !== "route" || choice.path.length === 0) {
    return false;
  }
  return form === "rows"
    ? list.includes(choice) && (choice.plan || list.length <= DOTTED)
    : choice.plan;
}

/** The radius of another route's point, px. */
export const DOT_RADIUS = 2.2;

/**
 * How far a choice's line is above or below a place, px, 99 beside it, and
 * for one without a line, as in too strong a wind.
 *
 * @param {Frame} frame
 * @param {Choice} choice
 * @param {number} x
 * @param {number} y
 */
export function farFrom(frame, choice, x, y) {
  const minutes = (x - frame.left) / frame.scaleX;
  if (choice.path.length === 0 || minutes < 0 || minutes > lasts(choice)) {
    return 99;
  }
  return Math.abs(frame.y(atMinute(choice, minutes).ft) - y);
}
