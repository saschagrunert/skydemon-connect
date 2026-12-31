  // ---- The approach as it was flown --------------------------------------

  // The drawing, in the EFB's px: the way down from the side, SIDE_PX high over
  // the ground, the miles below that, and of an approach with a course that from
  // above, ABOVE_PX high, a dot of it ABOVE_DOT_PX at the beginning. AFTER_M is
  // how much is drawn past the threshold at least.
  const SIDE_TOP_PX = 8;
  const SIDE_PX = 104;
  const MILES_PX = 30;
  const ABOVE_PX = 52;
  const ABOVE_DOT_PX = 13;
  const AFTER_M = 450;
  const WEDGE_PARTS = 24;
  // What counts as right there, a dot either way of the path.
  const FINAL_RIGHT = "#46607a";

  /**
   * The approach flown to end as a drawing in room, from the left: from the
   * side the way down, on what counts as right, a dot either way of its path,
   * which ends where that aims, and, of one with a course, the way from above
   * alike, which says so. Where it was farther off it is amber. The runway is
   * the bar at the end, where the aircraft touched down touchedM past the
   * threshold the dot.
   * @param {Approached} flown
   * @param {RunwayDrawn} end
   * @param {number} touchedM
   * @param {Room} room
   * @returns {Drawing}
   */
  function finalOn({ way, path, course, more }, end, touchedM, room) {
    const { w } = room;
    const size = Math.max(FEET_TEXT * room.font, DRAW_TEXT_PX);
    const from = way[0][0];
    const aims = Math.max(...beamsOf(path).map((b) => b.from));
    const all = from + Math.max(AFTER_M, touchedM + 150, aims + 100);
    const x = (/** @type {number} */ d) => (w * (from - d)) / all;
    const ground = SIDE_TOP_PX + SIDE_PX;
    const high = Math.max(...way.map((p) => p[1]), edgeOf(path, from, 1));
    const y = (/** @type {number} */ h) => ground - (SIDE_PX * h) / high;
    const flat = Math.max(-end.availableM, from - all);
    /** @type {Mark[]} */
    const marks = [
      wedgeMark(path, from, -aims, x, (h) => y(Math.max(0, h))),
      lineMark(
        [
          [0, ground],
          [w, ground],
        ],
        DRAW.ground,
        2,
      ),
    ];
    const runway = (/** @type {number} */ at) =>
      lineMark(
        [
          [x(0), at],
          [x(flat), at],
        ],
        DRAW.pale,
        6,
      );
    marks.push(
      runway(ground),
      ...wayMarks(way, 1, path, PATH_TO_M, x, y),
      ...milesMarks(from, end.name, x, ground + size + 4, size, w),
      ...heightMarks(way[0], x, y, ground, size),
    );
    let h = ground + MILES_PX;
    if (course) {
      const mid = h + ABOVE_PX / 2;
      const each = ABOVE_DOT_PX / dotM(course, from);
      const across = (/** @type {number} */ off) =>
        mid +
        Math.max(-ABOVE_PX / 2 + 3, Math.min(ABOVE_PX / 2 - 3, off * each));
      marks.push(
        wedgeMark(course, from, 0, x, across),
        runway(mid),
        ...wayMarks(way, 2, course, SIDE_TO_M, x, across),
      );
      h += ABOVE_PX;
      const words = [["from above", DRAW.dim]];
      marks.push(
        textMark(0, h + size, /** @type {Words[]} */ (words), "start", size),
      );
      h += size + 8;
    }
    const nm = (from / METERS_PER_NM).toFixed(1);
    return {
      w,
      h,
      scale: room.scale,
      label:
        "The approach from the side" +
        (course ? " and from above" : "") +
        ", from " +
        nm +
        " NM: " +
        more.join(", "),
      marks,
    };
  }

  /** Where what counts as right of beam ends, above for sign 1, below for -1. */
  function edgeOf(
    /** @type {Beam} */ beam,
    /** @type {number} */ d,
    /** @type {number} */ sign,
  ) {
    const edges = beamsOf(beam).map((b) => sign * wayAt(b, d) + dotM(b, d));
    return sign * Math.max(...edges);
  }

  /**
   * What counts as right of beam, from from metres before the threshold to to,
   * a dot either way, x and y where that is drawn.
   * @param {Beam} beam
   * @param {number} from
   * @param {number} to
   * @param {(d: number) => number} x
   * @param {(v: number) => number} y
   * @returns {Mark}
   */
  function wedgeMark(beam, from, to, x, y) {
    const side = (/** @type {number} */ sign) =>
      Array.from({ length: WEDGE_PARTS + 1 }, (_, i) => {
        const d = from + ((to - from) * i) / WEDGE_PARTS;
        return [x(d), y(edgeOf(beam, d, sign))];
      });
    const d = lineOf(side(1).concat(side(-1).reverse())) + "Z";
    return { tag: "path", at: { d, fill: FINAL_RIGHT } };
  }

  /**
   * Whether a point of a way, its height or its side, by k, was more than a dot
   * off beam, as low as that counts.
   * @param {Beam} beam
   * @param {number} k
   * @param {number} lowest
   * @returns {(p: number[]) => boolean}
   */
  function isBeyond(beam, k, lowest) {
    return (p) =>
      p[1] >= lowest && Math.abs(dotsOff(beam, { d: p[0] }, p[k])) > WIDE_DOTS;
  }

  /**
   * The way flown, its height or its side, by k, on beam: amber where it was
   * more than a dot off, as low as that counts, and a dot where it ends.
   * @param {number[][]} way
   * @param {number} k
   * @param {Beam} beam
   * @param {number} lowest
   * @param {(d: number) => number} x
   * @param {(v: number) => number} y
   */
  function wayMarks(way, k, beam, lowest, x, y) {
    const at = (/** @type {number[]} */ p) => [x(p[0]), y(p[k])];
    const isOff = isBeyond(beam, k, lowest);
    const ends = { "stroke-linecap": "round" };
    /** @type {Mark[]} */
    const marks = [lineMark(way.map(at), DRAW.sky, 4, ends)];
    /** @type {number[][]} */
    let off = [];
    for (const p of way.concat([[0, 0, 0]])) {
      if (isOff(p)) {
        off.push(at(p));
      } else {
        if (off.length > 1) {
          marks.push(lineMark(off, DRAW.amber, 4, ends));
        }
        off = [];
      }
    }
    if (k === 1) {
      const [cx, cy] = at(way[way.length - 1]);
      const edge = { stroke: DRAW.card, "stroke-width": 3 };
      marks.push({
        tag: "circle",
        at: Object.assign({ cx, cy: cy - 3, r: 7, fill: DRAW.white }, edge),
      });
    }
    return marks;
  }

  /**
   * The miles to the threshold on the line at, each or, of more than six, each
   * second one, and name, the runway's, there.
   * @param {number} from
   * @param {string} name
   * @param {(d: number) => number} x
   * @param {number} at
   * @param {number} size
   * @param {number} w
   */
  function milesMarks(from, name, x, at, size, w) {
    const wide = wideAs(name, size, true);
    const nameX = Math.min(x(0), w - wide);
    const marks = [
      textMark(nameX, at, [[name, DRAW.white, true]], "start", size),
    ];
    const every = from > 6.5 * METERS_PER_NM ? 2 : 1;
    for (let nm = every; nm * METERS_PER_NM <= from; nm += every) {
      const words = nm + " NM";
      const half = wideAs(words, size) / 2;
      const mid = x(nm * METERS_PER_NM);
      if (mid - half >= 0 && mid + half <= nameX - size) {
        marks.push(textMark(mid, at, [[words, DRAW.dim]], "middle", size));
      }
    }
    return marks;
  }

  /**
   * How high the way begins, first, below it, at a post from there down.
   * @param {number[]} first
   * @param {(d: number) => number} x
   * @param {(h: number) => number} y
   * @param {number} ground
   * @param {number} size
   */
  function heightMarks(first, x, y, ground, size) {
    const ft = Math.round(first[1] / METERS_PER_FT / 100) * 100;
    const words = thousands(ft) + " ft";
    const at = [x(first[0]), y(first[1])];
    return at[1] + 3 * size > ground
      ? []
      : [
          lineMark(
            [
              [1, at[1]],
              [1, ground],
            ],
            DRAW.grey,
            2,
          ),
          textMark(9, ground - 12, [[words, DRAW.pale]], "start", size),
        ];
  }

  /**
   * What the parts of flown's drawing are, as HTML.
   * @param {Approached} flown
   */
  function finalKeyHtml(flown) {
    const box = lineOf(roundBox(0, 0, 18, 18)) + "Z";
    const bar = lineOf(roundBox(0, 6, 18, 12)) + "Z";
    const key = (d, fill, words) =>
      '<div><svg class="sdc-key" viewBox="0 0 18 18">' +
      marksHtml([{ tag: "path", at: { d, fill } }]) +
      "</svg><span>" +
      words +
      "</span></div>";
    const right = flown.path.dot === EYE_DOT ? "\u00bd\u00b0" : "a dot";
    // As far as wayMarks draws it, from one point to the next.
    const isDrawn = (/** @type {(p: number[]) => boolean} */ off) =>
      flown.way.some((p, i) => i > 0 && off(p) && off(flown.way[i - 1]));
    const isOff =
      isDrawn(isBeyond(flown.path, 1, PATH_TO_M)) ||
      (flown.course && isDrawn(isBeyond(flown.course, 2, SIDE_TO_M)));
    return (
      '<div class="sdc-hint sdc-keys">' +
      key(box, FINAL_RIGHT, "within " + right) +
      (isOff ? key(bar, DRAW.amber, "farther off") : "") +
      "</div>"
    );
  }
