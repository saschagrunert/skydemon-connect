// A small map of a flight's routes, north up: the route picked in the
// drawing's blue, the others as hairlines, over the ground, with the airfields
// around. Its coasts are as coarse as the cells of the ground, and of airspace it
// has only the areas of NOTAMs.

/** @import { MapField, MapGround, MapPoint, RouteMap } from "../planner.d.ts" */
/** @import { Box, Line, WayArea, WayGafor, WayMark } from "./types.d.ts" */

import { gaforOn } from "./gafor.js";
import { clamp, crosses, grown, lerp, meets } from "./geometry.js";
import { symbolParts } from "./sky.js";
import { cut, html, round, svg, text, through, widthOf } from "./svg.js";

/** The size of the names, px, and that of the ends' own. */
const SMALL = 12;
const ENDS = 13;
/** The longest a name gets, px. */
const LONGEST = 96;
/** How far a name is from what it is of, px. */
const APART = 9;
/** How large the symbols are, of those of the drawing. */
const SCALE = 0.8;
/** The px between two symbols of points, at least. */
const SYMBOL_GAP = 13;
/** How far an airfield's mark is beside its symbol, px. */
const BESIDE = [10, -9];
/** The radius of the ring of an airfield that isn't the flight's, px. */
const OTHER = 3;
/** That of its symbol on the chart, about. */
const ON_CHART = 11;
/** A code to fly to by, which one of a list's own isn't, e.g. "DE-0123". */
const CODE = /^[A-Z]{4}$/;

/**
 * Lengths of the scale, NM: the longest that takes less than a quarter, and
 * has a place.
 */
const SCALES = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];
/** How far apart the places are that the scale has between two corners, px. */
const SCALE_STEP = 8;

/**
 * The colours of the ground, for a light page as for a dark one, as they let it
 * through: the highest hill has all of LAND, the lowest valley a little of it.
 */
const LAND = [128, 132, 138];
const SEA = [58, 130, 190];
const SEA_ALPHA = 0.3;
const [VALLEY, HILL] = [0.03, 0.45];
/** What counts as high at least above the lowest, ft: flat country is flat. */
const LEAST_RISE = 1500;

/**
 * The ground: a pixel for each of its places, which the browser smooths.
 *
 * @param {MapGround} ground
 */
export function groundElement({ across, ft }) {
  const down = ft.length / across;
  const canvas = html("canvas", {
    class: "fd-ground",
    width: across,
    height: down,
  });
  const pen = canvas.getContext("2d");
  if (!pen) {
    return canvas;
  }
  const image = pen.createImageData(across, down);
  shades(ft).forEach((shade, i) => image.data.set(shade, i * 4));
  pen.putImageData(image, 0, 0);
  return canvas;
}

/**
 * The colour of each place of the ground: red, green, blue and alpha to 255.
 *
 * @param {number[]} ft
 */
export function shades(ft) {
  const land = ft.filter((one) => one > 0);
  const lowest = land.reduce((a, b) => Math.min(a, b), Infinity);
  const highest = land.reduce((a, b) => Math.max(a, b), 0);
  const rise = Math.max(highest - lowest, LEAST_RISE);
  return ft.map((one) =>
    one === 0
      ? [...SEA, Math.round(SEA_ALPHA * 255)]
      : [...LAND, Math.round(lerp(VALLEY, HILL, (one - lowest) / rise) * 255)],
  );
}

/**
 * The map over its ground.
 *
 * @param {RouteMap} map
 * @param {{
 *   width: number,
 *   height: number,
 *   picked: string,
 *   nameOf: (route: string) => string,
 *   pick?: (route: string) => void,
 *   held?: number,
 *   marks?: WayMark[],
 *   areas?: WayArea[],
 *   gafor?: WayGafor[],
 *   read?: (station: string) => void,
 *   taken?: Box[],
 *   isCharted?: boolean,
 * }} how its size, the route picked, what a tap on another one does, the
 *   weather, the areas of NOTAMs, the GAFOR, what a tap on an airport with weather does,
 *   and where something else is on it, so that no name is. With held its route
 *   can be changed, and that is which point of it is held, -1 for none. With
 *   isCharted the chart below has the other airfields, but not their names
 */
export function mapElement(map, how) {
  const { width, height, picked, nameOf, pick, taken = [] } = how;
  const { marks = [], areas = [], gafor = [], read, held } = how;
  /** @type {(place: { x: number, y: number }) => [number, number]} */
  const at = ({ x, y }) => [x * width, y * height];
  const own = map.routes.find(({ id }) => id === picked) ?? map.routes[0];
  const others = map.routes.filter((route) => route !== own);
  const names = new Names(width, height);
  names.taken.push(...taken);
  const ends = [own.points[0], own.points[own.points.length - 1]];

  const symbols = withSymbols(own.points, at);
  names.lines.push(...linesOf(own.points.map(at)));
  /** @type {(point: { x: number, y: number }) => Box} */
  const boxOf = (point) => around(at(point), 7);
  names.taken.push(...map.fields.map(boxOf));
  // The rings of the other airfields, too: no name stands on one, nor the
  // scale, and each has room for its own beside it. But the names of the
  // flight's ends and the scale are always there: where one of them has no
  // other place, as among many airfields on a narrow map, the rings below it
  // give way, and it may touch the symbols of the points between.
  /** @type {(field: MapField) => Box} */
  const ringOf = (field) => ringAt(at(field), how.isCharted === true);
  const weather = new Weather(marks, at, symbols.map(at));
  names.yielding = [
    ...map.others.map(ringOf),
    ...symbols.map(boxOf),
    ...weather.boxes,
  ];
  const before = names.taken.length;

  // Its ends first, then the scale, which has other corners, and the
  // alternates.
  const named = map.fields.filter(({ coded }) => coded);
  const isEnd = named.map((field) => ends.some((end) => isSame(end, field)));
  named.forEach((field, i) => {
    if (isEnd[i]) {
      names.set(at(field), field.id, ENDS, "fd-bold");
    }
  });
  const scale = scaleOf(map.nm, width, height, names);
  const set = names.taken.slice(before);
  const rings = map.others.filter(
    (field) =>
      // One with weather has its mark in place of its ring.
      !weather.has(field.id) &&
      ![...set, ...weather.boxes].some((box) => meets(ringOf(field), box)),
  );
  names.yielding = [];
  names.taken.push(
    ...[...weather.boxes, ...rings.map(ringOf), ...symbols.map(boxOf)],
  );
  named.forEach((field, i) => {
    if (!isEnd[i]) {
      names.set(at(field), field.id, SMALL, "fd-pale");
    }
  });
  weather.name(names);
  // Along its line, where it is the furthest from the picked one.
  for (const { id, points } of others) {
    names.setAlong(points.map(at), nameOf(id));
  }
  for (const point of symbols) {
    if (point.coded && !weather.has(point.id)) {
      names.set(at(point), point.id, SMALL, "fd-pale");
    }
  }
  const sight = gaforOn(gafor, at, names);
  nameOthers(names, rings, at, how.isCharted === true);

  return svg(
    "svg",
    { width, height, viewBox: `0 0 ${round(width)} ${round(height)}` },
    ...sight,
    ...areas.map((area) => areaElement(area, at)),
    ...(how.isCharted ? [] : rings).map((field) =>
      fieldElement(field, at(field), OTHER),
    ),
    ...others.map(({ points }) =>
      svg("path", { class: "fd-hair fd-few", d: through(points.map(at)) }),
    ),
    svg("path", { class: "fd-line fd-edge", d: through(own.points.map(at)) }),
    svg("path", { class: "fd-line", d: through(own.points.map(at)) }),
    ...(held === undefined ? [] : handles(own.points.map(at), held)),
    ...symbols.map((point) => pointElement(point, at(point))),
    ...map.fields.map((field) => fieldElement(field, at(field), 5)),
    ...weather.elements,
    scale,
    ...names.elements,
    // Above all else, for the finger.
    ...(pick ? others : []).map(({ id, points }) =>
      hitElement("path", { d: through(points.map(at)) }, () => pick?.(id)),
    ),
    ...(read ? weather.hits(read) : []),
  );
}

/** The radius of what a finger takes, px: a point, the one held, and a leg. */
const [HANDLE, HELD, MIDDLE] = [11, 16, 3.5];
/** How long a leg is at least that shows where it can be taken, px. */
const LONG_LEG = 64;

/**
 * What of the route can be dragged: its points but for the ends, and its legs.
 *
 * @param {[number, number][]} places
 * @param {number} held
 */
function handles(places, held) {
  const disc = (
    /** @type {string} */ as,
    /** @type {number} */ x,
    /** @type {number} */ y,
    /** @type {number} */ r,
  ) => svg("circle", { class: as, cx: round(x), cy: round(y), r });
  const legs = linesOf(places).filter(
    ({ x1, y1, x2, y2 }) => Math.hypot(x2 - x1, y2 - y1) >= LONG_LEG,
  );
  return [
    ...legs.map(({ x1, y1, x2, y2 }) =>
      disc("fd-middle", (x1 + x2) / 2, (y1 + y2) / 2, MIDDLE),
    ),
    ...places
      .slice(1, -1)
      .map(([x, y], i) =>
        i + 1 === held
          ? disc("fd-handle fd-held", x, y, HELD)
          : disc("fd-handle", x, y, HANDLE),
      ),
  ];
}

/**
 * The area of a NOTAM.
 *
 * @param {WayArea} area
 * @param {(place: { x: number, y: number }) => [number, number]} at
 */
const areaElement = ({ polygons, isLook, isAbout }, at) =>
  svg(
    "g",
    {
      class: ["fd-notam", isLook && "fd-asks", isAbout && "fd-about"]
        .filter(Boolean)
        .join(" "),
    },
    ...polygons.map((rings) =>
      svg("path", {
        class: "fd-notam-area",
        d: rings.map((ring) => through(ring.map(at)) + "Z").join(""),
      }),
    ),
  );

/**
 * A point of the route, by its kind.
 *
 * @param {MapPoint} point
 * @param {[number, number]} place
 */
const pointElement = ({ kind }, [x, y]) =>
  svg(
    "g",
    {
      class: "fd-symbol",
      transform: `translate(${round(x)} ${round(y)}) scale(${SCALE})`,
    },
    ...symbolParts(kind),
  );

/**
 * Where a finger taps something.
 *
 * @param {"path" | "circle"} name
 * @param {Record<string, string | number>} shape
 * @param {() => void} act
 */
function hitElement(name, shape, act) {
  const hit = svg(name, { class: "fd-map-hit", ...shape });
  hit.addEventListener("click", act);
  return hit;
}

/** The weather on the map. */
class Weather {
  /**
   * @param {WayMark[]} marks
   * @param {(place: { x: number, y: number }) => [number, number]} at
   * @param {[number, number][]} symbols where those of the route's points are
   */
  constructor(marks, at, symbols) {
    this.all = marks.map((mark) => {
      const [x, y] = at(mark);
      // An airport may be a point of the route.
      const isBeside =
        mark.isOwn ||
        symbols.some(([a, b]) => Math.hypot(a - x, b - y) < SYMBOL_GAP / 2);
      const [right, down] = isBeside ? BESIDE : [0, 0];
      /** @type {[number, number]} */
      const place = [x + right, y + down];
      return { mark, place };
    });
    this.onWay = this.all.filter(({ mark }) => !mark.isOwn);
    this.boxes = this.all.map(({ place }) => around(place, 7));
    this.elements = this.all.map(({ mark, place }) => markElement(mark, place));
  }

  /** @param {string} id */
  has(id) {
    return this.all.some(({ mark }) => mark.id === id);
  }

  /**
   * Sets the codes of the airports on the way, those with something to look at
   * first.
   *
   * @param {Names} names
   */
  name(names) {
    const isLook = (/** @type {WayMark} */ { state }) => state === "look";
    for (const { mark, place } of [
      ...this.onWay.filter(({ mark }) => isLook(mark)),
      ...this.onWay.filter(({ mark }) => !isLook(mark)),
    ]) {
      names.set(place, mark.id, SMALL, isLook(mark) ? "fd-bold" : "fd-pale");
    }
  }

  /** @param {(station: string) => void} read */
  hits(read) {
    return this.onWay.map(({ mark, place: [x, y] }) =>
      hitElement("circle", { cx: round(x), cy: round(y), r: 6 }, () =>
        read(mark.id),
      ),
    );
  }
}

/**
 * The weather at an airport: an amber triangle for what to look at, as
 * elsewhere on the page, a disc where nothing of it is below the minima, and a
 * ring where that isn't known.
 *
 * @param {WayMark} mark
 * @param {[number, number]} place
 */
const markElement = ({ state }, [x, y]) =>
  svg(
    "g",
    {
      class: `fd-weather fd-${state}`,
      transform: `translate(${round(x)} ${round(y)})`,
    },
    ...(state === "look"
      ? [
          svg("path", { d: "M0-6.5 7 5.5H-7Z" }),
          svg("path", { class: "fd-cut", d: "M0-2.5v4M0 3.2v1.3" }),
        ]
      : [svg("circle", { r: 4.5 })]),
  );

/**
 * Where a place of a route is, so many NM from its start, as shares of the map.
 *
 * @param {MapPoint[]} points
 * @param {number} nm
 */
export function placeAt(points, nm) {
  const before = points.filter((point) => point.nm < nm).length;
  const next = clamp(before, 1, points.length - 1);
  const [a, b] = [points[next - 1], points[next]];
  const share = b.nm > a.nm ? clamp((nm - a.nm) / (b.nm - a.nm), 0, 1) : 0;
  return { x: lerp(a.x, b.x, share), y: lerp(a.y, b.y, share) };
}

/**
 * Whether two places on the map are about the same.
 *
 * @param {{ x: number, y: number }} a
 * @param {{ x: number, y: number }} b
 */
const isSame = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.02;

/**
 * The points of a route with room for their symbol, not its ends, which are
 * airfields: one with a name before one without.
 *
 * @param {MapPoint[]} points
 * @param {(place: MapPoint) => [number, number]} at
 */
function withSymbols(points, at) {
  /** @type {[number, number][]} */
  const taken = [at(points[0]), at(points[points.length - 1])];
  /** @type {MapPoint[]} */
  const out = [];
  const inner = points.slice(1, -1).filter(({ extra }) => !extra);
  for (const point of [
    ...inner.filter(({ coded }) => coded),
    ...inner.filter(({ coded }) => !coded),
  ]) {
    const [x, y] = at(point);
    if (taken.every(([a, b]) => Math.hypot(a - x, b - y) >= SYMBOL_GAP)) {
      taken.push([x, y]);
      out.push(point);
    }
  }
  return out;
}

/**
 * An airfield as on a chart: a ring, with its runways through it.
 *
 * @param {MapField} field
 * @param {[number, number]} place
 * @param {number} radius
 */
function fieldElement({ courses }, [x, y], radius) {
  const isOwn = radius > 4;
  const reach = radius + (isOwn ? 3.5 : 0);
  const runways = courses.map((course) => {
    const turn = (course * Math.PI) / 180;
    const [dx, dy] = [Math.sin(turn) * reach, -Math.cos(turn) * reach];
    return `M${round(-dx)} ${round(-dy)}L${round(dx)} ${round(dy)}`;
  });
  return svg(
    "g",
    {
      class: isOwn ? "fd-symbol fd-field" : "fd-field fd-far",
      transform: `translate(${round(x)} ${round(y)})`,
    },
    svg("circle", { r: radius }),
    runways.length > 0 && svg("path", { d: runways.join("") }),
  );
}

/**
 * How long some NM are, in a corner where nothing else is, else between two of
 * them, at the lower edge or the upper one: there on what gives way where it
 * has no other place. Only without any it is at the right edge or the left
 * one, as beside a flight to the north on a narrow map, and a shorter one
 * where the longest has no place at all. null without any.
 *
 * @param {number} nm how wide the map is
 * @param {number} width
 * @param {number} height
 * @param {Names} names
 */
function scaleOf(nm, width, height, names) {
  const least = SCALES.filter((one) => one / nm < 0.25);
  const lengths = least.length > 0 ? least.reverse() : [SCALES[0]];
  for (const length of lengths) {
    const scale = scaleOfLength(length, nm, width, height, names);
    if (scale) {
      return scale;
    }
  }
  return null;
}

/**
 * The scale of one length, see scaleOf, null without a place for it.
 *
 * @param {number} length NM
 * @param {number} nm
 * @param {number} width
 * @param {number} height
 * @param {Names} names
 */
function scaleOfLength(length, nm, width, height, names) {
  const px = (length / nm) * width;
  const words = `${length} NM`;
  const all = px + 6 + widthOf(words, SMALL);
  const [left, right] = [10, width - all - 10];
  const [low, high] = [height - 10, 18];
  /** @type {number[]} */
  const between = [];
  for (let x = right - SCALE_STEP; x > left; x -= SCALE_STEP) {
    between.push(x);
  }
  /** @type {number[]} */
  const beside = [];
  for (let y = low - SCALE_STEP; y > high; y -= SCALE_STEP) {
    beside.push(y);
  }
  const edges = [
    [right, low],
    [left, low],
    [right, high],
    [left, high],
    ...between.map((x) => [x, low]),
    ...between.map((x) => [x, high]),
  ];
  const sides = [
    ...beside.map((y) => [right, y]),
    ...beside.map((y) => [left, y]),
  ];
  // Each kind of place first where nothing is, then on what gives way.
  const tries = [edges, sides].flatMap((places) =>
    [false, true].flatMap((isOver) =>
      places.map(([x, y]) => ({ x, y, isOver })),
    ),
  );
  for (const { x, y, isOver } of tries) {
    const box = { left: x, top: y - SMALL, right: x + all, bottom: y + 3 };
    if (names.isFree(box, isOver)) {
      names.taken.push(box);
      return svg(
        "g",
        { class: "fd-scale" },
        svg("path", { d: `M${round(x)} ${y - 7}v5h${round(px)}v-5` }),
        text(x + px + 6, y, words, { class: "fd-d", "font-size": SMALL }),
      );
    }
  }
  return null;
}

/** @type {(place: [number, number], px: number) => Box} */
const around = ([x, y], px) =>
  grown({ left: x, top: y, right: x, bottom: y }, px);

/**
 * The lines from place to place.
 *
 * @param {[number, number][]} places
 * @returns {Line[]}
 */
const linesOf = (places) =>
  places
    .slice(1)
    .map(([x2, y2], i) => ({ x1: places[i][0], y1: places[i][1], x2, y2 }));

/** @type {(place: [number, number], isCharted: boolean) => Box} */
const ringAt = (place, isCharted) =>
  around(place, isCharted ? ON_CHART : OTHER + 1);

/**
 * Names the other airfields: on the chart all with a code.
 *
 * @param {Names} names
 * @param {MapField[]} fields
 * @param {(field: MapField) => [number, number]} at
 * @param {boolean} isCharted see mapElement
 */
function nameOthers(names, fields, at, isCharted) {
  const apart = isCharted ? ON_CHART + 2 : APART;
  for (const field of fields) {
    if (isCharted ? CODE.test(field.id) : field.coded) {
      names.set(at(field), field.id, SMALL, "fd-d", apart);
    }
  }
}

/** The names on the map, each only where it touches nothing. */
class Names {
  /** The boxes nothing may touch, and the lines. */
  taken = /** @type {Box[]} */ ([]);
  lines = /** @type {Line[]} */ ([]);
  /** Those that give way to what has no other place, see isFree. */
  yielding = /** @type {Box[]} */ ([]);
  elements = /** @type {Element[]} */ ([]);

  /**
   * @param {number} width
   * @param {number} height
   */
  constructor(width, height) {
    this.width = width;
    this.height = height;
  }

  /**
   * @param {Box} box
   * @param {boolean} [isOver] whether it may be on what gives way
   */
  isFree(box, isOver = false) {
    const kept = isOver ? this.taken : [...this.taken, ...this.yielding];
    return (
      box.left >= 3 &&
      box.top >= 1 &&
      box.right <= this.width - 3 &&
      box.bottom <= this.height - 1 &&
      !kept.some((other) => meets(grown(box, 1), other)) &&
      !this.lines.some((line) => crosses(line, grown(box, 2)))
    );
  }

  /**
   * Sets a name beside a place, or nowhere where none is free: on what gives
   * way only where it has no other place.
   *
   * @param {[number, number]} place
   * @param {string} words
   * @param {number} size
   * @param {string} as its class
   * @param {number} [apart] how far from the place, px
   */
  set([x, y], words, size, as, apart = APART) {
    const name = cut(words, LONGEST, size, as === "fd-bold");
    const wide = widthOf(name, size, as === "fd-bold");
    const beside = apart + wide / 2;
    // Right and left of it, then above and below, and at its corners.
    const places = [
      [beside, 0],
      [-beside, 0],
      [0, -1],
      [0, 1],
      [wide / 2, -1],
      [-wide / 2, -1],
      [wide / 2, 1],
      [-wide / 2, 1],
    ];
    // All of them where nothing is, then again on what gives way.
    for (const [i, [across, down]] of [...places, ...places].entries()) {
      const left = x + across - wide / 2;
      // A capital letter is 0.72 of its size high, and others go below it.
      const off = apart + (down < 0 ? 3 : 1) + size * 0.36;
      const base = y + size * 0.36 + down * off;
      const box = {
        left,
        top: base - size * 0.76,
        right: left + wide,
        bottom: base + size * 0.22,
      };
      if (this.isFree(box, i >= places.length)) {
        // Two beside each other would read as one.
        this.taken.push({ ...box, left: left - 4, right: left + wide + 4 });
        this.elements.push(
          text(left, base, name, { class: as, "font-size": size }),
        );
        return true;
      }
    }
    return false;
  }

  /**
   * Sets the name of another route beside its line, where that is the furthest
   * from the picked one's, if it has one.
   *
   * @param {[number, number][]} places
   * @param {string} words
   */
  setAlong(places, words) {
    if (!words) {
      return;
    }
    const spots = linesOf(places).flatMap(({ x1, y1, x2, y2 }) =>
      [0.1, 0.3, 0.5, 0.7, 0.9].map((share) => {
        const x = lerp(x1, x2, share);
        const y = lerp(y1, y2, share);
        const far = Math.min(...this.lines.map((line) => farFrom(line, x, y)));
        return { x, y, far };
      }),
    );
    spots.sort((a, b) => b.far - a.far);
    // On the picked route's own line it would name that.
    spots.some(
      ({ x, y, far }) =>
        far > APART && this.set([x, y], words, SMALL, "fd-pale"),
    );
  }
}

/**
 * How far a place is from a line, px.
 *
 * @param {Line} line
 * @param {number} x
 * @param {number} y
 */
function farFrom({ x1, y1, x2, y2 }, x, y) {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const all = dx * dx + dy * dy;
  const share =
    all > 0 ? clamp(((x - x1) * dx + (y - y1) * dy) / all, 0, 1) : 0;
  return Math.hypot(x - lerp(x1, x2, share), y - lerp(y1, y2, share));
}
