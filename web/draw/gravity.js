// A flight in its aircraft's envelope: the way of its center of gravity from
// the takeoff to the landing and on to empty tanks, and one ruler from there
// to the limit that matters, whose number stands beyond it. All to scale.

/** @import { ArmAndMass, Balance, BalanceLimit, Breach, Envelope } from "../planner.d.ts" */
/** @import { Attributes } from "./svg.js" */
/** @import { Box, Line } from "./types.d.ts" */

import {
  SMALL,
  extentOf,
  limitsAt,
  lineOf,
  upTo,
  words as smallWords,
} from "./envelope.js";
import { clamp, crosses, grown, lerp, meets, spread } from "./geometry.js";
import { beyondBy, isMass, nearest, unitOf } from "./limits.js";
import { svg, through, widthOf } from "./svg.js";
import { number } from "./words.js";

/** A balance that is known. @typedef {Balance & { envelope: Envelope }} Known */
/** A place in the picture. @typedef {[x: number, y: number]} Spot */

/**
 * Something that has to have room to its left, or its right, and how much.
 *
 * @typedef {object} Bound
 * @property {number} mm where it is
 * @property {boolean} [flies] whether it is a place of the flight, not one
 *   of the envelope
 * @property {number} [left] px
 * @property {number} [right] px
 */

/**
 * What a mark is called, and its figures, of which one stands behind that.
 *
 * @typedef {object} Name
 * @property {string} name
 * @property {string} as the class of the figure
 * @property {string} mass
 * @property {string} arm
 */

/**
 * Where the words stand: each as far from its mark, or the number from its
 * limit, as it does in the end, so that they come along as the flight moves.
 *
 * @typedef {object} Layout
 * @property {boolean} hasLook whether the number has a dot before it
 * @property {Spot} number the end that is nearer to the limit
 * @property {(Name & { by: Spot })[]} names
 * @property {number[]} masses which of the places for them the highest and
 *   the lowest mass have taken, below 0 for none, see #masses
 */

/**
 * A picture as it is laid out, for the next one to begin there.
 *
 * @typedef {object} Stage
 * @property {number[]} scale
 * @property {ArmAndMass[]} path
 * @property {ArmAndMass[]} rest
 * @property {ArmAndMass} where the place the ruler begins at
 * @property {BalanceLimit} limit
 * @property {boolean} isRight
 * @property {Layout} layout
 */

/** The size of the one number. */
const LARGE = 20;
/** From the head of the picture to the lowest mass. */
const TALL = 160;
/** Half of what a mark is wide, and of the dot on the runway. */
const MARK = 7;
const DOT = 5.5;
/** From a limit or a mark to the number, and between two names. */
const GAP = 8;
const LINE = 16.5;
/** The dot before the number of a limit that is passed takes this. */
const LOOK = 13;
/**
 * From this width on "forward" and its figure have room side by side, and the
 * masses beside the envelope: else they stand above and within it.
 */
const WIDE = 280;
/**
 * The least an envelope is wide. A flight so far beyond it that it would get
 * narrower comes nearer, and its ruler is broken to say so: where a long
 * number takes the room for that, too, the envelope is narrower after all.
 */
const LEAST = [54, 44, 34, 24];
/** How far empty tanks may be on the other side of the marks for a name. */
const NEAR = 40;
/** What is seen of a broken ruler at least. */
const BROKEN = 14;
/** Two lines nearer to each other than this can't be told apart. */
const ALONG = 4;

/**
 * Draws the picture, so many px wide: as it is, or, of a flight on its way
 * there from another one's picture, at a share of that way. Behind the names
 * of the marks are their masses, or their arms.
 *
 * @param {Known} balance
 * @param {number} width
 */
export function gravityPicture(balance, width) {
  const label = describe(balance);
  const picture = new Picture(balance, width);
  return (
    /** @type {{ from: Stage, share: number } | null} */ way = null,
    hasArms = false,
  ) => ({ label, ...picture.drawn(way, hasArms) });
}

/**
 * The picture for who doesn't see it, with both figures of each mark.
 *
 * @param {Known} balance
 */
function describe(balance) {
  const { envelope, state, outside, room } = balance;
  const { fore, aft, lowest, top } = extentOf(envelope);
  const far = (/** @type {BalanceLimit} */ side) => {
    const by = room.find(({ limit }) => limit === side)?.by ?? 0;
    return `${number(by)} mm to the ${side} limit`;
  };
  const words = {
    outside: () =>
      `is outside it, ${outside
        .filter(({ tanks }) => !tanks)
        .map(beyondBy)
        .join(" and ")}`,
    tanks: () => `may be outside it, ${beyondBy(outside[0])}`,
    inside: () => `is in it, ${far("forward")} and ${far("aft")}`,
  }[state === "outside" || state === "tanks" ? state : "inside"];
  const [takeoff, landing, dry] = placesOf(balance).map(
    ([mm, kg]) => `${number(kg)} kg at ${number(mm)} mm`,
  );
  return (
    `The envelope, ${number(fore)} to ${number(aft)} mm and ` +
    `${number(lowest)} to ${number(top)} kg. The flight ${words()}. ` +
    `Takeoff ${takeoff}, landing ${landing}, no fuel ${dry}.`
  );
}

/**
 * The takeoff, the landing and no fuel, by the figures the rest of the page
 * goes by: the ends of the ways are rounded.
 *
 * @param {Known} balance
 */
const placesOf = ({ takeoff, landing, noFuel, path, rest }) =>
  [
    { place: takeoff, end: path[0] },
    { place: landing, end: path[path.length - 1] },
    { place: noFuel, end: rest[rest.length - 1] },
  ].map(
    ({ place, end }) =>
      /** @type {ArmAndMass} */ (place ? [place.mm, place.kg] : end),
  );

class Picture {
  /** The envelope's left edge, the head, and how many px a mm and a kg are. */
  #x0 = 1;
  #head = 0;
  #scaleX = 1;
  #scaleY = 1;
  /** How far the flight is drawn from where it would be, px, see LEAST. */
  #shift = 0;
  /** The mass at the head. */
  #most = 0;
  /** The number at the ruler, its unit, and how wide they are with a dot. */
  #figure = "";
  #unit = "";
  #numberWidth = 0;
  /** How much of that the dot takes. */
  #look = 0;
  /** Whether the number stands on its ruler, as the limit slants away. */
  #isOnRuler = false;
  /** Whether the takeoff and the landing are one mark, being so close. */
  #joined = false;
  /** Where the words are, once that is known, and the picture in the end. */
  #layout = /** @type {Layout | null} */ (null);
  #end = /** @type {Stage | null} */ (null);
  /** Whether it is on its way there. */
  #moves = false;
  /** Whether the names have the arms behind them, not the masses. */
  #hasArms = false;
  /** Whether these have their units, which else only the scales have. */
  #hasUnits = true;
  /** Where marks and words are already, and thin lines, for no two to meet. */
  #taken = /** @type {Box[]} */ ([]);
  #lines = /** @type {Line[]} */ ([]);
  /** Below all of them, where the arms begin. */
  #foot = TALL;

  /**
   * @param {Known} balance
   * @param {number} width
   */
  constructor(balance, width) {
    const { envelope, path, rest, state, outside } = balance;
    this.width = width;
    this.places = placesOf(balance);
    this.corners = envelope.corners;
    this.extent = extentOf(envelope);
    this.passed = outside.map(({ limit }) => limit);
    this.breach = state === "outside" ? outside[0] : null;
    // Which tank is used first nobody knows, so there is no one distance.
    this.told =
      state === "tanks" ? null : (this.breach ?? nearest(balance) ?? null);
    this.limit = (this.told ?? outside[0]).limit;
    this.isAft = this.limit === "aft";

    this.path = path;
    this.rest = rest;
    this.way = finely(path);
    this.on = finely(rest);
    this.where = this.#nearest();
    // Whether the number is at the right, and so the names at the left: of a
    // mass where there is less line.
    const [fore, aft] = this.#limits();
    this.isRight = isMass(this.limit)
      ? this.where[0] - fore > aft - this.where[0]
      : this.isAft;
    this.#scale();
  }

  get takeoff() {
    return this.path[0];
  }

  get landing() {
    return this.path[this.path.length - 1];
  }

  get dry() {
    return this.rest[this.rest.length - 1];
  }

  /**
   * Where the flight is nearest to the limit that is told, or furthest beyond
   * it: at the takeoff where that is told to be, though it may get a little
   * nearer.
   *
   * @returns {ArmAndMass}
   */
  #nearest() {
    if (!this.breach && this.told?.min === 0) {
      return this.takeoff;
    }
    return this.way.reduce((best, one) =>
      this.#roomAt(one, this.limit) < this.#roomAt(best, this.limit) - 0.01
        ? one
        : best,
    );
  }

  /**
   * The picture at a share of the way from another one, or in the end.
   *
   * @param {{ from: Stage, share: number } | null} way
   * @param {boolean} hasArms
   */
  drawn(way, hasArms) {
    if (!this.#end) {
      // Also where the words are is known only once it is drawn.
      this.#elements();
      this.#end = this.#stage;
    }
    this.#moves = way !== null;
    this.#hasArms = hasArms;
    this.#stand(way ? between(way.from, this.#end, way.share) : this.#end);
    const elements = this.#elements();
    return { elements, height: this.#height, stage: this.#stage };
  }

  /** @returns {Stage} */
  get #stage() {
    const scale = [
      this.#x0,
      this.#scaleX,
      this.#shift,
      this.#head,
      this.#scaleY,
      this.#most,
    ];
    const { path, rest, where, limit, isRight } = this;
    return { scale, path, rest, where, limit, isRight, layout: this.#laid };
  }

  /**
   * Has the flight, and all else, where a stage has them.
   *
   * @param {Stage} stage
   */
  #stand({ scale, path, rest, where, layout }) {
    [
      this.#x0,
      this.#scaleX,
      this.#shift,
      this.#head,
      this.#scaleY,
      this.#most,
    ] = scale;
    this.path = path;
    this.rest = rest;
    this.way = finely(path);
    this.on = finely(rest);
    this.where = where;
    this.#layout = layout;
  }

  get #height() {
    return this.#foot + this.#ofArms + (this.#isDryNamed ? 0 : LINE);
  }

  /** How much the arms below it take, in one line or in two. */
  get #ofArms() {
    return this.width >= WIDE ? 21 : 37;
  }

  /** Whether the name of empty tanks is beside them, see #namesAt. */
  get #isDryNamed() {
    return this.#laid.names.length > 2;
  }

  /**
   * The limits at a mass, near the flight.
   *
   * @param {number} [kg]
   * @param {number} [mm]
   */
  #limits(kg = this.where[1], mm = this.where[0]) {
    const { lowest, top } = this.extent;
    return limitsAt(this.corners, [mm, clamp(kg, lowest, top)]);
  }

  /**
   * How far a place is from a limit, below 0 for beyond it.
   *
   * @param {ArmAndMass} place
   * @param {BalanceLimit} limit
   */
  #roomAt([mm, kg], limit) {
    const [fore, aft] = this.#limits(kg, mm);
    const { top, lowest } = this.extent;
    return {
      forward: mm - fore,
      aft: aft - mm,
      heavy: top - kg,
      light: kg - lowest,
    }[limit];
  }

  /**
   * Whether a place is beyond a limit the flight is told to pass: what lies
   * outside of another, as empty tanks may, no flight gets to.
   *
   * @param {ArmAndMass} place
   */
  #isOut(place) {
    return this.passed.some((limit) => this.#roomAt(place, limit) < -0.5);
  }

  // ---- To scale

  #x = (/** @type {number} */ mm) =>
    this.#x0 + (mm - this.extent.fore) * this.#scaleX;

  #y = (/** @type {number} */ kg) =>
    this.#head + (this.#most - kg) * this.#scaleY;

  #at = (/** @type {ArmAndMass} */ [mm, kg]) =>
    /** @type {Spot} */ ([this.#x(mm), this.#y(kg)]);

  /** Where a place of the flight is drawn. */
  #flightAt = (/** @type {ArmAndMass} */ [mm, kg]) =>
    /** @type {Spot} */ ([this.#x(mm) + this.#shift, this.#y(kg)]);

  #kgAt = (/** @type {number} */ y) =>
    this.#most - (y - this.#head) / this.#scaleY;

  /**
   * As large as there is room for, each way from one end of the envelope to
   * the other. Beside it are its masses, and the number, a mark or a name
   * beyond a limit: what has no room there makes it narrower.
   */
  #scale() {
    const { width, extent, told, limit } = this;
    const { fore, aft, lowest, highest, top } = extent;
    const least = Math.min(lowest, this.dry[1]);
    this.#most = Math.max(highest, this.takeoff[1]);
    // The names of what is above the top line stand there, too: what the
    // corners above the maximum weight leave of that room is added.
    const marks = [this.takeoff, this.landing, this.dry];
    const above = marks.filter(([, kg]) => kg > top).length;
    const names = above > 0 ? 4 + LINE * above : 0;
    const share = (this.#most - top) / (this.#most - least);
    const isWide = width >= WIDE;
    this.#head = Math.max(
      isWide ? 7 : 19,
      (names - TALL * share) / (1 - share),
    );
    this.#scaleY = (TALL - this.#head) / (this.#most - least);

    this.#figure = told ? number(told.by) : "";
    this.#unit = ` ${unitOf(limit)}`;
    this.#look = this.breach ? LOOK : 0;
    this.#numberWidth =
      this.#look +
      widthOf(this.#figure, LARGE, true) +
      widthOf(this.#unit, SMALL);

    // Beside it, where there is room for its masses there.
    const gutter = isWide ? widthOf(`${number(top)} kg`, SMALL) + GAP : 0;
    /** @type {Bound[]} */
    const bounds = [
      { mm: fore, left: 1 },
      { mm: aft, right: gutter + 1 },
      ...[...this.path, this.dry].map(([mm]) => ({
        mm,
        flies: true,
        left: MARK + 1,
        right: MARK + 1,
      })),
    ];
    this.#hasUnits = isWide;
    this.#fitAll(bounds);
    if (isWide && (this.#shift !== 0 || this.#isCrossed)) {
      // Shorter names may have room, and it may be to scale with them.
      this.#hasUnits = false;
      this.#fitAll(bounds);
    }
  }

  /** Whether a name of a flight inside goes across the envelope's line. */
  get #isCrossed() {
    if (this.breach) {
      return false;
    }
    const names = this.#namesAt(...this.#ends());
    const heights = this.#heights(names.map(({ spot: [, y] }) => y));
    const x = this.#namesX(names, heights);
    const long = longestOf(names);
    const [left, right] = this.isRight ? [x - long, x] : [x, x + long];
    return heights.some((y) => {
      const [fore, aft] = this.#limits(this.#kgAt(y));
      return left < this.#x(fore) + 1 || right > this.#x(aft) - 1;
    });
  }

  /**
   * Fits also the number and the names in. How high these stand, and so how
   * far the limit is from them, may be otherwise once it is narrower.
   *
   * @param {Bound[]} bounds
   */
  #fitAll(bounds) {
    this.#fit(bounds, this.width);
    for (let round = 0; round < 3; round++) {
      this.#fit(
        [...bounds, ...this.#numberBounds(), ...this.#nameBounds()],
        this.width,
      );
    }
  }

  /**
   * The largest scale that has room for all, with the envelope as far to the
   * left as that leaves it.
   *
   * @param {Bound[]} bounds
   * @param {number} width
   */
  #fit(bounds, width) {
    const { fore, aft } = this.extent;
    const lefts = bounds.flatMap(({ left, ...one }) =>
      left === undefined ? [] : [{ ...one, px: left }],
    );
    const rights = bounds.flatMap(({ right, ...one }) =>
      right === undefined ? [] : [{ ...one, px: right }],
    );
    this.#shift = 0;
    this.#scaleX = Math.min(
      ...lefts.flatMap((a) =>
        rights
          .filter((b) => b.mm > a.mm)
          .map((b) => (width - a.px - b.px) / (b.mm - a.mm)),
      ),
    );
    /** @type {(one: { mm: number, px: number }) => number} */
    const from = ({ mm, px }) => px - (mm - fore) * this.#scaleX;
    /** @type {(one: { mm: number, px: number }) => number} */
    const to = ({ mm, px }) => width - px - (mm - fore) * this.#scaleX;
    const arms = [...this.path, this.dry].map(([mm]) => mm);
    const isAft = Math.min(...arms) > aft;
    if (
      this.#scaleX >= LEAST[0] / (aft - fore) ||
      !(isAft || Math.max(...arms) < fore)
    ) {
      // One across the whole envelope can't come nearer.
      this.#scaleX = Math.max(this.#scaleX, LEAST[3] / (aft - fore));
      this.#x0 = Math.max(...lefts.map(from));
      return;
    }
    const own = (/** @type {{ flies?: boolean }} */ { flies }) => !flies;
    const flying = (/** @type {{ flies?: boolean }} */ one) => !own(one);
    for (const wide of LEAST) {
      this.#scaleX = wide / (aft - fore);
      if (isAft) {
        this.#x0 = Math.max(...lefts.filter(own).map(from));
        this.#shift = Math.min(...rights.filter(flying).map(to)) - this.#x0;
      } else {
        this.#x0 = Math.min(...rights.filter(own).map(to));
        this.#shift = Math.max(...lefts.filter(flying).map(from)) - this.#x0;
      }
      const [x] = this.#flightAt(this.where);
      if (Math.abs(this.#at(this.#rulerEnd())[0] - x) >= MARK + BROKEN) {
        return;
      }
    }
  }

  /**
   * How far to one side the way to empty tanks goes between two heights.
   *
   * @param {number} from
   * @param {number} to
   * @param {boolean} isLeft
   * @returns {number} an arm, infinitely far where it isn't there
   */
  #reach(from, to, isLeft) {
    const all = this.on
      .filter(([, kg]) => this.#y(kg) > from - 5 && this.#y(kg) < to + 5)
      .map(([mm]) => mm);
    return isLeft ? Math.min(...all) : Math.max(...all);
  }

  /**
   * How far to one side a limit goes between two heights.
   *
   * @param {number} from
   * @param {number} to
   * @param {boolean} [outward] or to the envelope's inside
   * @returns {number} an arm
   */
  #edge(from, to, outward = true) {
    const all = [0, 0.25, 0.5, 0.75, 1].map(
      (share) =>
        this.#limits(this.#kgAt(lerp(from, to, share)))[this.isAft ? 1 : 0],
    );
    return this.isAft === outward ? Math.max(...all) : Math.min(...all);
  }

  /** The baseline of the number: beside its ruler, or on it. */
  #numberBase() {
    const { where, limit } = this;
    const { top, lowest } = this.extent;
    if (isMass(limit)) {
      return limit === "heavy" ? this.#y(top) - 7 : this.#y(lowest) + LARGE;
    }
    const y = this.#y(where[1]);
    return this.#isOnRuler ? y + 2 : y + LARGE * 0.36;
  }

  /**
   * What the number stands clear of: the limit, the marks and the way as far
   * as they are at its height, each with half of what it is wide.
   *
   * @returns {{ mm: number, flies: boolean, px: number }[]}
   */
  #besideNumber() {
    const { where, breach, limit, isRight } = this;
    const base = this.#numberBase();
    const head = base - LARGE * 0.75;
    const place = (/** @type {number} */ mm, px = 0) => ({
      mm,
      flies: true,
      px,
    });
    const marks = [this.takeoff, this.landing].filter(
      ([, kg]) => this.#y(kg) > head - MARK && this.#y(kg) < base + MARK,
    );
    return [
      ...(isMass(limit)
        ? []
        : [{ mm: this.#edge(head, base), flies: false, px: 0 }]),
      ...(breach ? [place(where[0], MARK)] : []),
      ...marks.map(([mm]) => place(mm, MARK)),
      place(this.#reach(head, base, !isRight)),
    ].filter(({ mm }) => Number.isFinite(mm));
  }

  /** @returns {Bound[]} */
  #numberBounds() {
    if (!this.told) {
      return [];
    }
    if (!isMass(this.limit)) {
      const y = this.#y(this.where[1]);
      const middle = y + LARGE * 0.36;
      const away = this.#edge(middle - LARGE * 0.75, middle) - this.#edge(y, y);
      this.#isOnRuler = Math.abs(away * this.#scaleX) > 4;
    }
    const side = this.isRight ? "right" : "left";
    return this.#besideNumber().map(({ mm, flies, px }) => ({
      mm,
      flies,
      [side]: px + GAP + this.#numberWidth,
    }));
  }

  /**
   * Where the number begins at the right, or ends at the left, and its
   * baseline: beyond the limit, in the middle of its ruler, or on that where
   * the limit slants away from it.
   *
   * @returns {Spot}
   */
  #numberSpot() {
    const { isRight } = this;
    const ends = this.#besideNumber().map(({ mm, flies, px }) => {
      const x = this.#x(mm) + (flies ? this.#shift : 0);
      return isRight ? x + px : x - px;
    });
    return [
      isRight ? Math.max(...ends) + GAP : Math.min(...ends) - GAP,
      this.#numberBase(),
    ];
  }

  /**
   * What the number goes with as the flight moves: the end of its ruler that
   * is on its side.
   *
   * @returns {Spot}
   */
  #besideRuler() {
    const [x, y] = this.#flightAt(this.where);
    const [endX, endY] = this.#at(this.#rulerEnd());
    if (isMass(this.limit)) {
      return [x, endY];
    }
    return [this.isRight ? Math.max(x, endX) : Math.min(x, endX), y];
  }

  /** The words' places, as long as nothing moves. */
  get #laid() {
    this.#layout ??= this.#layOut();
    return this.#layout;
  }

  /** @returns {Layout} */
  #layOut() {
    const ends = this.#ends();
    const [first] = ends;
    const names = this.#namesAt(...ends);
    const heights = this.#heights(names.map(({ spot: [, y] }) => y));
    const x = this.#namesX(names, heights);
    const [besideX, besideY] = this.#besideRuler();
    const [numberX, numberY] = this.#numberSpot();
    return {
      hasLook: !!this.breach && !this.#isBesideMark([numberX, numberY]),
      number: [numberX - besideX, numberY - besideY],
      names: names.map(({ spot, ...own }, i) => ({
        ...own,
        by: [x - first[0], heights[i] - spot[1]],
      })),
      masses: [],
    };
  }

  /**
   * Whether a number at the right has the takeoff's red mark right before
   * it, which then is its own.
   *
   * @param {Spot} number
   */
  #isBesideMark([x, y]) {
    const [dotX, dotY] = this.#flightAt(this.takeoff);
    return (
      this.isRight &&
      !this.#joined &&
      this.#isOut(this.takeoff) &&
      x - dotX < MARK + GAP + 1 &&
      Math.abs(dotY - (y - LARGE * 0.36)) < MARK
    );
  }

  // ---- What is drawn

  /** Everything, in the order it covers each other. */
  #elements() {
    this.#taken = [];
    this.#lines = [];
    const [takeoff, landing] = this.#ends();
    if (this.#joined) {
      this.#take(
        Math.min(takeoff[0], landing[0]) - MARK,
        Math.min(takeoff[1], landing[1]) - MARK,
        Math.max(takeoff[0], landing[0]) + MARK,
        Math.max(takeoff[1], landing[1]) + MARK,
      );
    } else {
      for (const [x, y] of [takeoff, landing]) {
        this.#take(x - 6, y - 6, x + 6, y + 6);
      }
    }
    const [x, y] = this.#flightAt(this.dry);
    this.#take(x - 4, y - 4, x + 4, y + 4);

    const ruler = this.#ruler();
    const words = [...this.#number(), ...this.#names(takeoff, landing)];
    this.#foot = Math.max(TALL, ...this.#taken.map(({ bottom }) => bottom));

    return [
      ...this.#envelope(),
      ...this.#stretch(this.on, "wb-on", true),
      svg("circle", { class: "wb-dry", cx: x, cy: y, r: 2.75 }),
      ...ruler,
      ...this.#marks(takeoff, landing),
      ...words,
      ...this.#masses(),
      ...this.#arms(),
      ...(this.#isDryNamed ? [] : this.#key()),
    ];
  }

  /**
   * Where the takeoff and the landing are: one mark for both where they would
   * be on top of each other.
   *
   * @returns {[Spot, Spot]}
   */
  #ends() {
    const [takeoff, landing] = [this.takeoff, this.landing].map(this.#flightAt);
    this.#joined =
      Math.hypot(takeoff[0] - landing[0], takeoff[1] - landing[1]) < 2 * MARK;
    return [takeoff, landing];
  }

  /**
   * @param {number} left
   * @param {number} top
   * @param {number} right
   * @param {number} bottom
   */
  #take(left, top, right, bottom) {
    this.#taken.push({ left, top, right, bottom });
  }

  #envelope() {
    const { corners, extent } = this;
    const { top, highest } = extent;
    return [
      top < highest &&
        svg("path", { class: "wb-rest", d: this.#path(corners, true) }),
      svg("path", { class: "wb-in", d: this.#path(upTo(corners, top), true) }),
    ].filter((one) => one !== false);
  }

  /**
   * @param {ArmAndMass[]} places
   * @param {boolean} [closed]
   */
  #path(places, closed = false) {
    return through(places.map(this.#at)) + (closed ? "Z" : "");
  }

  /**
   * A part of the way, dotted where it is beyond a limit, but not there on
   * the ruler of a mass, which goes the same way.
   *
   * @param {ArmAndMass[]} places
   * @param {string} name its class
   * @param {boolean} isOpen whether the ruler is seen there, and not within
   *   a mark
   */
  #stretch(places, name, isOpen) {
    /** @type {{ isOut: boolean, places: ArmAndMass[] }[]} */
    const parts = [];
    for (const place of places) {
      const isOut = this.#isOut(place);
      const last = parts[parts.length - 1];
      if (last?.isOut === isOut) {
        last.places.push(place);
      } else {
        const before = last ? [last.places[last.places.length - 1]] : [];
        parts.push({ isOut, places: [...before, place] });
      }
    }
    return parts
      .filter(
        (part) =>
          part.places.length > 1 &&
          !(isOpen && part.isOut && this.#isOnRulerOf(part.places)),
      )
      .map(({ isOut, places: some }) =>
        svg("path", {
          class: isOut ? `${name} wb-out` : name,
          d: through(some.map(this.#flightAt)),
        }),
      );
  }

  /**
   * Whether a part of the way can't be told from the ruler of a mass.
   *
   * @param {ArmAndMass[]} places
   */
  #isOnRulerOf(places) {
    if (!this.breach || !isMass(this.limit)) {
      return false;
    }
    const [x, y] = this.#flightAt(this.where);
    const [, end] = this.#at(this.#rulerEnd());
    return places
      .map(this.#flightAt)
      .every(
        ([placeX, placeY]) =>
          Math.abs(placeX - x) < ALONG &&
          placeY > Math.min(y, end) - 1 &&
          placeY < Math.max(y, end) + 1,
      );
  }

  /** Where the ruler ends: on the limit. */
  #rulerEnd() {
    const { where, limit, isAft } = this;
    const { top, lowest } = this.extent;
    /** @type {ArmAndMass} */
    const end = isMass(limit)
      ? [where[0], limit === "heavy" ? top : lowest]
      : [this.#limits()[isAft ? 1 : 0], where[1]];
    return end;
  }

  /**
   * The ruler, broken where it isn't to scale. One on its way to beyond a
   * limit has none before it is there.
   */
  #ruler() {
    const { told, breach, where, limit } = this;
    if (!told || (breach && this.#roomAt(where, limit) >= 0)) {
      return [];
    }
    const [from, to] = [this.#flightAt(where), this.#at(this.#rulerEnd())];
    this.#lines.push({ x1: from[0], y1: from[1], x2: to[0], y2: to[1] });
    const draw = (/** @type {Spot[]} */ places) =>
      svg("path", {
        class: breach ? "wb-ruler wb-bad" : "wb-ruler",
        d: through(places),
      });
    if (this.#shift === 0) {
      return [draw([from, to])];
    }
    // In the middle of what is seen of it.
    const isAft = limit === "aft";
    const middle = (from[0] + to[0] + (isAft ? -MARK : MARK)) / 2;
    const y = from[1];
    const [near, far] = isAft
      ? [middle + 2.5, middle - 2.5]
      : [middle - 2.5, middle + 2.5];
    const slash = (/** @type {number} */ x) =>
      draw([
        [x - 2, y + 5],
        [x + 2, y - 5],
      ]);
    return [
      draw([from, [near, y]]),
      draw([[far, y], to]),
      slash(near),
      slash(far),
    ];
  }

  /**
   * The takeoff, the landing and the way between them. The limit's line is
   * on top of a mark near it: a flight inside mustn't look outside.
   *
   * @param {Spot} takeoff
   * @param {Spot} landing
   */
  #marks(takeoff, landing) {
    const { corners, limit, extent } = this;
    const line = lineOf(upTo(corners, extent.top), limit, this.#lineSpot());
    const side = svg("path", {
      class: "wb-side",
      d: line.length > 0 && this.#path(line),
    });
    const way = this.#stretch(this.way, "wb-way", !this.#joined);
    const [isOut, isOutLater] = [this.takeoff, this.landing].map((place) =>
      this.#isOut(place),
    );
    const name = (/** @type {string} */ own, /** @type {boolean} */ bad) =>
      bad ? `${own} wb-bad` : own;
    const [x, y] = takeoff;
    if (!this.#joined) {
      return [
        side,
        ...way,
        svg("circle", {
          class: name("wb-ring", isOutLater),
          cx: landing[0],
          cy: landing[1],
          r: 5,
        }),
        svg("circle", { class: name("wb-dot", isOut), cx: x, cy: y, r: DOT }),
      ];
    }
    // Of no length it wouldn't be drawn at all.
    const d = through([landing, [x, y + 0.1]]);
    return [
      svg("path", { class: "wb-gap", d }),
      svg("path", { class: name("wb-pill", isOut || isOutLater), d }),
      svg("path", { class: "wb-hole", d }),
      side,
      ...way,
      svg("circle", {
        class: name("wb-dot wb-small", isOut),
        cx: x,
        cy: y,
        r: 3.5,
      }),
    ];
  }

  /** A place on the limit's line: the ruler's end, or beside the way. */
  #lineSpot() {
    const [mm, kg] = this.#rulerEnd();
    const { lowest, top } = this.extent;
    return /** @type {ArmAndMass} */ ([mm, clamp(kg, lowest, top)]);
  }

  // ---- What is written

  #number() {
    if (!this.told) {
      return [];
    }
    const { hasLook, number: by } = this.#laid;
    const [besideX, besideY] = this.#besideRuler();
    const look = hasLook ? this.#look : 0;
    const long = this.#numberWidth - this.#look + look;
    let x = besideX + by[0] - (this.isRight ? 0 : long);
    let y = besideY + by[1];
    if (this.#moves) {
      x = clamp(x, 0, this.width - long);
      y = Math.max(y, LARGE * 0.7);
    }
    this.#take(x, y - LARGE * 0.8, x + long, y + 3);
    return [
      ...(hasLook
        ? [
            svg("circle", { class: "wb-look", cx: x + 4, cy: y - 7.2, r: 5 }),
            svg("path", {
              class: "wb-cross",
              d: `M${x + 2.2} ${y - 9}l3.6 3.6m0-3.6l-3.6 3.6`,
            }),
          ]
        : []),
      svg(
        "text",
        { class: "wb-off", x: x + look, y },
        svg("tspan", { class: "wb-big", "font-size": LARGE }, this.#figure),
        svg("tspan", { "font-size": SMALL }, this.#unit),
      ),
    ];
  }

  /**
   * The names of the marks, on the side the number isn't, each at the height
   * of its own as far as that leaves room for the others.
   *
   * @param {Spot} takeoff
   * @param {Spot} landing
   */
  #names(takeoff, landing) {
    const isLeft = this.isRight;
    const { names } = this.#laid;
    const spots = [takeoff, landing, this.#flightAt(this.dry)];
    let x = takeoff[0] + names[0].by[0];
    let heights = names.map(({ by }, i) => spots[i][1] + by[1]);
    if (this.#moves) {
      const longest = longestOf(names);
      x = clamp(x, isLeft ? longest : 0, this.width - (isLeft ? 0 : longest));
      heights = spaced(heights).map(within);
    }
    const near = this.#joined ? MARK + 2 : 8;
    const outline = this.#outline();
    const { top, lowest } = this.extent;
    return names.flatMap(({ name, as, mass, arm }, i) => {
      const y = heights[i];
      const figure = this.#hasArms ? arm : mass;
      const long = widthOf(`${name} ${figure}`, SMALL);
      const from = isLeft ? x - long : x;
      const box = {
        left: from - 1,
        top: y - 6,
        right: from + long + 1,
        bottom: y + 5,
      };
      this.#take(from, y - 7, from + long, y + 7);
      const over = outline.some((line) => crosses(line, box));
      const isOff = y < this.#y(top) || y > this.#y(lowest);
      return [
        ...this.#lead([isLeft ? x + 4 : x - 4, y], spots[i], i < 2 ? near : 5),
        smallWords(
          x,
          y,
          [svg("tspan", {}, `${name} `), svg("tspan", { class: as }, figure)],
          {
            class: over ? `wb-of ${isOff ? "wb-off" : "wb-over"}` : "wb-of",
            "text-anchor": isLeft ? "end" : "start",
          },
        ),
      ];
    });
  }

  /** Every line of the envelope, also above the maximum weight. */
  #outline() {
    const { corners, extent } = this;
    return [corners, upTo(corners, extent.top)].flatMap((all) =>
      all.map((one, i) => {
        const [x1, y1] = this.#at(one);
        const [x2, y2] = this.#at(all[(i + 1) % all.length]);
        return { x1, y1, x2, y2 };
      }),
    );
  }

  /**
   * A thin line from a name to its mark, but where they are side by side.
   *
   * @param {Spot} from
   * @param {Spot} to
   * @param {number} near how far from the mark's middle it ends
   */
  #lead([x, y], [toX, toY], near) {
    const far = Math.hypot(toX - x, toY - y);
    if (far <= near + 5) {
      return [];
    }
    const share = near / far;
    const end = /** @type {Spot} */ ([
      lerp(toX, x, share),
      lerp(toY, y, share),
    ]);
    this.#lines.push({ x1: x, y1: y, x2: end[0], y2: end[1] });
    return [svg("path", { class: "wb-lead", d: through([[x, y], end]) })];
  }

  /**
   * @param {Spot} takeoff
   * @param {Spot} landing
   */
  #namesAt(takeoff, landing) {
    const [ofMass, ofArm] = this.#hasUnits ? [" kg", " mm"] : ["", ""];
    const of = (/** @type {ArmAndMass} */ [mm, kg], as = "wb-name") => ({
      as,
      mass: number(kg) + ofMass,
      arm: number(mm) + ofArm,
    });
    const names = [
      { name: "Takeoff", spot: takeoff, ...of(this.places[0]) },
      { name: "Landing", spot: landing, ...of(this.places[1]) },
    ];
    // Of empty tanks only where nothing is between them and their name, as
    // no flight gets there, and where another name would be beside them: on
    // the marks' other side they are to be below these, and not far off. Else
    // they are named below it all, see #key.
    const dry = this.#flightAt(this.dry);
    const [first, last] = [takeoff[0], landing[0]].sort((a, b) => a - b);
    const half = this.#joined ? MARK : DOT;
    const isLevel = Math.abs(dry[1] - landing[1]) < 1.5 * LINE;
    const beyond = isLevel ? Infinity : half + 4;
    const isFree = this.isRight
      ? dry[0] > first - beyond && dry[0] < last + half
      : dry[0] < last + beyond && dry[0] > first - half;
    const off = this.isRight ? dry[0] - last : first - dry[0];
    const isBelow = dry[1] - landing[1] > MARK + 5 && off < NEAR;
    if (isFree || isBelow) {
      names.push({
        name: "No fuel",
        spot: dry,
        ...of(this.places[2], "wb-pale"),
      });
    }
    return names;
  }

  /**
   * Clear of the lines of the highest and the lowest mass, and of a ruler on
   * their side, and not above the picture.
   *
   * @param {number[]} own the heights of their marks
   */
  #heights(own) {
    const { top, lowest } = this.extent;
    const free = [top, lowest].reduce(
      (some, kg) => apart(some, this.#y(kg), 10),
      own,
    );
    const heights = free.map(within);
    const [x, y] = this.#flightAt(this.where);
    const isLong = Math.abs(this.#at(this.#rulerEnd())[0] - x) > MARK + 12;
    return this.breach && !isMass(this.limit) && isLong
      ? apart(heights, y + 0.1, 9)
      : heights;
  }

  /**
   * What the names stand clear of on the side of the flight, and of a flight
   * outside also the limit, as they stand within the envelope then: each with
   * how far from it they end or begin.
   *
   * @param {{ spot: Spot }[]} names
   * @param {number[]} heights
   * @returns {{ mm: number, flies: boolean, px: number }[]}
   */
  #besideNames(names, heights) {
    const half = (this.#joined ? MARK : DOT) + 11;
    const [first, last] = [heights[0], heights[heights.length - 1]];
    return [
      ...[this.takeoff, this.landing].map(([mm]) => ({
        mm,
        flies: true,
        px: half,
      })),
      {
        mm: this.#reach(first - 5, last + 5, this.isRight),
        flies: true,
        px: GAP,
      },
      ...(this.breach && !isMass(this.limit)
        ? [
            {
              mm: this.#edge(first - 6, last + 6, false),
              flies: false,
              px: GAP,
            },
          ]
        : []),
    ].filter(({ mm }) => Number.isFinite(mm));
  }

  /** @returns {Bound[]} */
  #nameBounds() {
    const names = this.#namesAt(...this.#ends());
    const heights = this.#heights(names.map(({ spot: [, y] }) => y));
    const longest = longestOf(names);
    return this.#besideNames(names, heights).map(({ mm, flies, px }) => ({
      mm,
      flies,
      [this.isRight ? "left" : "right"]: px + longest,
    }));
  }

  /**
   * Where the names end that are at the left, and else begin: of a flight
   * inside as near to the marks as keeps them off the envelope's line.
   *
   * @param {(Name & { spot: Spot })[]} names
   * @param {number[]} heights
   */
  #namesX(names, heights) {
    const isLeft = this.isRight;
    const ends = this.#besideNames(names, heights).map(({ mm, flies, px }) => ({
      flies,
      px,
      x: this.#x(mm) + (flies ? this.#shift : 0) + (isLeft ? -px : px),
    }));
    const all = ends.map(({ x }) => x);
    const x = isLeft ? Math.min(...all) : Math.max(...all);
    const longest = longestOf(names);
    if (this.breach) {
      return clamp(
        x,
        isLeft ? longest : 0,
        this.width - (isLeft ? 0 : longest),
      );
    }
    const reach = ends.filter(({ px }) => px === GAP).map((one) => one.x);
    const [fore, aft] = this.#limits(this.#kgAt(heights[0])).map(this.#x);
    return isLeft
      ? Math.max(x, longest, Math.min(fore + longest + 5, x + 6, ...reach))
      : Math.min(
          x,
          this.width - longest,
          Math.max(aft - longest - 5, x - 6, ...reach),
        );
  }

  /**
   * The highest and the lowest mass, beside the envelope or its top line:
   * once in a place, they stay there.
   */
  #masses() {
    const { masses } = this.#laid;
    const { corners, extent, width } = this;
    const { top, lowest, aft } = extent;
    const right = this.#x(aft) + GAP;
    const [first] = lineOf(corners, "heavy", [this.where[0], top]);
    const long = widthOf(`${number(top)} kg`, SMALL);
    const y = this.#y(top);
    /** @type {(which: number, kg: number, spots: Spot[]) => Element[]} */
    const mass = (which, kg, spots) => {
      const words = `${number(kg)} kg`;
      const wide = widthOf(words, SMALL);
      const boxOf = (/** @type {Spot} */ [left, middle]) => ({
        left,
        top: middle - 7,
        right: left + wide,
        bottom: middle + 7,
      });
      masses[which] ??= spots.findIndex((one) => {
        const box = grown(boxOf(one), 4);
        return (
          one[0] >= 0 &&
          one[0] + wide <= width + 1 &&
          !this.#taken.some((other) => meets(box, other)) &&
          !this.#lines.some((line) => crosses(line, box))
        );
      });
      if (masses[which] < 0) {
        return [];
      }
      const [beside, own] = spots[masses[which]];
      // On the way there may not be the room there is in the end.
      const x = this.#moves ? Math.min(beside, width - wide) : beside;
      const middle = this.#moves ? Math.max(own, 6) : own;
      this.#taken.push(boxOf([x, middle]));
      return [smallWords(x, middle, words, { class: "wb-dim" })];
    };
    const isWide = width >= WIDE;
    const inside = (/** @type {number} */ kg) =>
      this.#x(aft) - widthOf(`${number(kg)} kg`, SMALL);
    return [
      ...mass(0, top, [
        ...(isWide ? [] : [/** @type {Spot} */ ([inside(top), y - 11])]),
        [right, y],
        [this.#x(first[0]) - long - GAP, y - 4],
        [right, y - 9],
        [this.#x(aft) - long - 6, y - 11],
        [inside(top) - 5, y + 18],
        [this.#x(first[0]) - long - 2 * GAP, y - 4],
      ]),
      // Above the arm below it, where that comes so far.
      ...mass(1, lowest, [
        [right, this.#y(lowest) - (this.#armsAt()[1] > right - 4 ? 6 : 0)],
        [inside(lowest) - 7, this.#y(lowest) - 11],
      ]),
    ];
  }

  /**
   * Where the foremost arm begins, and the rearmost one ends: below the
   * envelope's own ends, but not on each other.
   *
   * @returns {[number, number]}
   */
  #armsAt() {
    const { fore, aft } = this.extent;
    const wide = (/** @type {string} */ words) => widthOf(words, SMALL);
    const [first, last] = [number(fore), `${number(aft)} mm`];
    const both =
      12 +
      (this.width >= WIDE
        ? wide(`forward ${first}aft ${last}`)
        : Math.max(wide(first), wide("forward")) + wide(last));
    const from = Math.min(this.#x(fore) - 1, this.width - both);
    return [from, Math.max(from + both, this.#x(aft) + 1)];
  }

  /** The foremost and the rearmost arm, below it. */
  #arms() {
    const { fore, aft } = this.extent;
    const isWide = this.width >= WIDE;
    const y = this.#foot + 12;
    /** @type {(x: number, word: string, mm: string, more: Attributes) => Element} */
    const arm = (x, word, mm, more) => {
      const [figure, unit] = mm.split(" ");
      const own = svg("tspan", { class: "wb-pale" }, figure);
      const attributes = { class: "wb-dim", ...more };
      return isWide
        ? smallWords(
            x,
            y,
            [
              svg("tspan", {}, `${word} `),
              own,
              svg("tspan", {}, unit ? ` ${unit}` : ""),
            ],
            attributes,
          )
        : smallWords(
            x,
            y,
            [
              own,
              svg("tspan", {}, unit ? ` ${unit}` : ""),
              svg("tspan", { x, dy: 16 }, word),
            ],
            attributes,
          );
    };
    const [from, to] = this.#armsAt();
    return [
      arm(from, "forward", number(fore), {}),
      arm(to, "aft", `${number(aft)} mm`, { "text-anchor": "end" }),
    ];
  }

  /** What the mark of empty tanks is, below all, where no name is beside it. */
  #key() {
    const [mm, kg] = this.places[2];
    const [x] = this.#armsAt();
    const y = this.#foot + this.#ofArms + 7;
    const figure = this.#hasArms ? `${number(mm)} mm` : `${number(kg)} kg`;
    return [
      svg("circle", { class: "wb-dry", cx: x + 4, cy: y, r: 2.75 }),
      smallWords(
        x + 11,
        y,
        [
          svg("tspan", {}, "No fuel "),
          svg("tspan", { class: "wb-pale" }, figure),
        ],
        { class: "wb-of" },
      ),
    ];
  }
}

/**
 * A picture at a share of the way from one to another. What is written, and
 * on which side, is as it will be from the start.
 *
 * @param {Stage} from
 * @param {Stage} to
 * @param {number} share
 * @returns {Stage}
 */
function between(from, to, share) {
  const mix = (
    /** @type {[number, number]} */ a,
    /** @type {[number, number]} */ b,
  ) =>
    /** @type {[number, number]} */ ([
      lerp(a[0], b[0], share),
      lerp(a[1], b[1], share),
    ]);
  // Beside the same limit, and on the same side of the marks, also the words
  // move from where they were.
  const isAlike = from.isRight === to.isRight;
  const { number: beside, names } = from.layout;
  const { layout } = to;
  return {
    ...to,
    scale: to.scale.map((value, i) => lerp(from.scale[i], value, share)),
    path: to.path.map((place, i) => mix(from.path[i], place)),
    rest: to.rest.map((place, i) => mix(from.rest[i], place)),
    where: mix(from.where, to.where),
    layout: {
      ...layout,
      number:
        isAlike && from.limit === to.limit
          ? mix(beside, layout.number)
          : layout.number,
      names: layout.names.map((one, i) =>
        isAlike && names[i] ? { ...one, by: mix(names[i].by, one.by) } : one,
      ),
    },
  };
}

/**
 * The width of the longest of names, with either figure: from one to the
 * other nothing moves.
 *
 * @param {Pick<Name, "name" | "mass" | "arm">[]} names
 */
const longestOf = (names) =>
  Math.max(
    ...names.flatMap(({ name, mass, arm }) =>
      [mass, arm].map((figure) => widthOf(`${name} ${figure}`, SMALL)),
    ),
  );

/**
 * A name's height, not above the picture, nor above those before it.
 *
 * @param {number} y
 * @param {number} i
 */
const within = (y, i) => Math.max(y, 6 + i * LINE);

/**
 * A way in eight times as many places, as it is told where it passes a
 * limit.
 *
 * @param {ArmAndMass[]} path
 */
const finely = (path) =>
  path.flatMap((place, i) =>
    i === 0
      ? [place]
      : Array.from({ length: 8 }, (_, k) => {
          const [mm, kg] = path[i - 1];
          const share = (k + 1) / 8;
          return /** @type {ArmAndMass} */ ([
            lerp(mm, place[0], share),
            lerp(kg, place[1], share),
          ]);
        }),
  );

/**
 * Heights from the top down, moved apart by as little as they can, and off a
 * line: what is above it stays there.
 *
 * @param {number[]} own
 * @param {number} line
 * @param {number} off
 */
function apart(own, line, off) {
  const above = own.filter((y) => y < line - 0.5);
  const up = spaced(above);
  const down = spaced(own.slice(above.length));
  const high = Math.max(0, up[up.length - 1] - (line - off) || 0);
  const low = Math.max(0, line + off - down[0] || 0);
  return [...up.map((y) => y - high), ...down.map((y) => y + low)];
}

/**
 * Heights from the top down, moved apart by as little as they can.
 *
 * @param {number[]} own
 */
function spaced(own) {
  const all = own.map((x) => ({ x, half: LINE / 2 }));
  spread(all, 0, -Infinity, Infinity);
  return all.map(({ x }) => x);
}
