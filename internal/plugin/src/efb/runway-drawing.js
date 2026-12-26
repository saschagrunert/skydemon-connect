  // ---- A runway with the way over it -------------------------------------

  // The drawing, in the EFB's px: the air over the runway, the runway, how far
  // its end stands out of it, and what is needed within it. HIGH_PX is where
  // the way over it is at 50 ft, LOW_PX where it is on the ground.
  const AIR_PX = 40;
  const STRIP_PX = 44;
  const END_PX = 4;
  const NEEDED_TOP_PX = AIR_PX + 6;
  const NEEDED_FOOT_PX = AIR_PX + STRIP_PX - 6;
  const HIGH_PX = 7;
  const LOW_PX = AIR_PX - 5;
  // Its smaller text, of the page's.
  const FEET_TEXT = 0.7143;
  const FEET = "50 ft";
  // Its own colours, beside DRAW's: sky is on the ground.
  const RUNWAY_AIR = "#3b75a1"; // needed, in the air
  const RUNWAY_GRASS = "#3d5434";
  const RUNWAY_MOWN = "#47603c";
  const RUNWAY_UNUSED = "#31353d"; // no part of it for this
  // Longer than this times what is advised, a runway is cut before its end, by
  // a gap that begins CUT_PX before it: what is needed would be too small.
  const CUT_TIMES = 2.2;
  const CUT_PX = 56;
  // What is there is told down to 10 m, see EndSums in distances: a rest
  // below that isn't left out.
  const TOLD_M = 10;
  // The way through the air is drawn in this many straight parts, so that it
  // can be cut where the runway ends.
  const AIR_PARTS = 14;

  /**
   * end as a drawing in room, as the aircraft takes it, from the left, lands
   * whether to land: from the side the way over it, up to 50 ft or from there
   * on, and below that the runway to scale, with what is needed on the ground
   * and in the air, and, hatched, what is advised beyond that. Where that is
   * more than there is, the runway is shorter than the drawing, and what lies
   * past its end is amber, or red what is needed.
   * @param {DistancesEndSums} end
   * @param {boolean} lands
   * @param {Room} room
   */
  function runwayOf(end, lands, room) {
    return new RunwayDrawing(end, lands, room).drawing();
  }

  /** The drawing of a runway while it is made: see runwayOf. */
  class RunwayDrawing {
    /**
     * @param {DistancesEndSums} end
     * @param {boolean} lands
     * @param {Room} room
     */
    constructor(end, lands, room) {
      this.end = end;
      this.lands = lands;
      this.room = room;
      const { w } = room;
      const { availableM: there, needM, advisedM } = end;
      this.needs = end.verdict !== "none";
      const before = lands ? end.thresholdM : 0;
      const rest = end.lengthM - before - there;
      const less = rest < TOLD_M ? 0 : rest;
      const length = before + there + less;
      // In m along the runway: from and till are the part there is, to and
      // advised where what is needed and advised of it end.
      const from = lands ? before : less;
      const till = from + there;
      const to = from + (this.needs ? needM : 0);
      const advised = from + (this.needs ? Math.max(advisedM, needM) : 0);
      // With what is left out at its far end the gap is in that.
      const most = CUT_TIMES * advised;
      const shown =
        till > most ? most : Math.max(most, (till * w) / (w - CUT_PX - 14));
      this.cut = this.needs && length > shown;
      const all = this.cut ? shown : Math.max(length, advised, 1);
      const x = (/** @type {number} */ m) => (w * Math.min(m, all)) / all;
      // The same places in px, but lift, where it leaves the ground or
      // touches it, the same as from where that isn't known.
      this.rolls = this.needs && end.rollM > 0;
      const roll = this.rolls ? Math.min(end.rollM, needM) : 0;
      this.from = x(from);
      this.lift = x(lands && this.rolls ? to - roll : from + roll);
      this.to = x(to);
      this.advised = x(advised);
      this.till = x(till);
      this.length = x(length);
      this.soft = softGround(end.surface);
      this.bars = !this.soft && !frozenGround(end.surface);
      /** @type {Mark[]} */
      this.marks = [];
    }

    drawing() {
      const { end, needs, room } = this;
      this.drawRunway();
      if (needs) {
        this.drawNeeded();
      }
      this.drawPaint();
      if (needs) {
        this.drawWay();
      }
      const says = needs
        ? ": needs " + end.needM + " of " + end.availableM + " m"
        : "";
      return {
        w: room.w,
        h: AIR_PX + STRIP_PX + END_PX,
        scale: room.scale,
        label: "Runway " + end.name + says,
        marks: this.marks,
      };
    }

    /**
     * Fills what each of outlines, of points, is around.
     * @param {number[][][]} outlines
     * @param {string} fill
     * @param {Record<string, string>} [more]
     */
    fill(outlines, fill, more) {
      const d = outlines.map((points) => lineOf(points) + "Z").join("");
      if (d) {
        this.marks.push({ tag: "path", at: Object.assign({ d, fill }, more) });
      }
    }

    /** Fills the runway from x1 to x2, all its width, its corners round. */
    strip(/** @type {number} */ x1, /** @type {number} */ x2, fill) {
      if (x2 - x1 > 0.4) {
        this.fill([roundBox(x1, AIR_PX, x2, AIR_PX + STRIP_PX)], fill);
      }
    }

    /**
     * Fills from x1 to x2 as high as what is needed.
     * @param {number} x1
     * @param {number} x2
     * @param {string} fill
     * @param {Record<string, string>} [more]
     */
    part(x1, x2, fill, more) {
      if (x2 - x1 > 0.4) {
        this.fill([boxOf(x1, NEEDED_TOP_PX, x2, NEEDED_FOOT_PX)], fill, more);
      }
    }

    /** The runway, what is no part of it for this darker. */
    drawRunway() {
      const { end, length, from, till, lands, soft } = this;
      const foot = AIR_PX + STRIP_PX;
      if (end.surface === "") {
        const box = roundBox(1, AIR_PX + 1, length - 1, foot - 1);
        const dashes = { "stroke-dasharray": "8 6" };
        this.marks.push(lineMark(box.concat([box[0]]), DRAW.grey, 2, dashes));
      } else {
        this.strip(0, length, soft ? RUNWAY_GRASS : DRAW.room);
      }
      if (soft) {
        const stripes = [];
        for (let x = 28; x < length; x += 56) {
          stripes.push(boxOf(x, AIR_PX, Math.min(x + 28, length), foot));
        }
        this.fill(stripes, RUNWAY_MOWN);
      }
      // Before the threshold or the intersection, and left out at its end.
      this.strip(0, from, RUNWAY_UNUSED);
      if (lands) {
        this.strip(till, length, RUNWAY_UNUSED);
        this.drawArrows();
      }
    }

    /** What lies before a displaced threshold, by its arrows to that. */
    drawArrows() {
      const { from } = this;
      const mid = AIR_PX + STRIP_PX / 2;
      const lines = [];
      for (let tip = from - 12; tip > 26; tip -= 56) {
        const back = tip - 11;
        lines.push(
          [
            [Math.max(6, tip - 32), mid],
            [tip, mid],
          ],
          [
            [back, mid - 8],
            [tip, mid],
            [back, mid + 8],
          ],
        );
      }
      this.lines(lines, DRAW.grey, 3, { "stroke-linecap": "round" });
    }

    /** What is needed and advised, in colours of its own past the end. */
    drawNeeded() {
      const { from, lift, to, advised, till, rolls, lands } = this;
      const { sky, red, amber, white } = DRAW;
      const [first, then] = lands ? [RUNWAY_AIR, sky] : [sky, RUNWAY_AIR];
      this.part(from, Math.min(lift, till), first);
      this.part(lift, Math.min(to, till), rolls ? then : RUNWAY_AIR);
      this.part(Math.max(from, till), to, red);
      this.hatch(to, Math.min(advised, till), white, "0.45");
      this.hatch(Math.max(to, till), advised, amber, "1");
      const past = advised > till;
      this.part(
        Math.max(to, advised - 3),
        advised,
        past ? amber : white,
        past ? undefined : { "fill-opacity": "0.75" },
      );
    }

    /** Strokes at 45° from x1 to x2, as high as what is needed. */
    hatch(/** @type {number} */ x1, /** @type {number} */ x2, stroke, opacity) {
      const lines = hatched(x1, NEEDED_TOP_PX, x2, NEEDED_FOOT_PX);
      this.lines(lines, stroke, 3, { "stroke-opacity": opacity });
    }

    /**
     * Lines, each of points, in one mark: none for none.
     * @param {number[][][]} lines
     * @param {string} stroke
     * @param {number} width
     * @param {Record<string, string>} more
     */
    lines(lines, stroke, width, more) {
      const d = lines.map(lineOf).join("");
      if (d) {
        this.marks.push(
          lineMark([], stroke, width, Object.assign({ d }, more)),
        );
      }
    }

    /**
     * Where its number begins, wide px of it: on the part there is, else,
     * where that is too short for it, before that, or behind its end. Before
     * an intersection, if it has room there, also where it would hide where
     * the aircraft leaves the ground or, that not known, is at 50 ft.
     */
    nameAt(/** @type {number} */ wide) {
      const { from, lift, to, till, needs, rolls, lands, bars } = this;
      const at = from + (bars ? 30 : 12);
      const before = from - 10 - wide;
      const hides = needs && !lands && at + wide > (rolls ? lift : to);
      if (at + wide <= till - 10 && !(hides && before > 26)) {
        return at;
      }
      const x = before > 26 ? before : till + 10;
      return Math.max(0, Math.min(x, this.room.w - wide - 4));
    }

    /**
     * What is painted on it: its number, its centre line, clear of what is
     * hatched, the bars of its threshold, and its ends, with the gap of one
     * cut.
     */
    drawPaint() {
      const { end, needs, lands, from, to, advised, till, cut } = this;
      const { w, font } = this.room;
      const { white } = DRAW;
      const mid = AIR_PX + STRIP_PX / 2;
      const foot = AIR_PX + STRIP_PX;
      const wide = wideAs(end.name, font, true);
      const nameX = this.nameAt(wide);
      const dashes = [];
      const lineX = Math.max(from + 12, nameX + wide + 8);
      for (let x = lineX; x + 20 < till - 12; x += 40) {
        const isHatched = needs && x + 20 > to - 4 && x < advised + 6;
        if (!isHatched && !(cut && x + 20 > w - CUT_PX - 16)) {
          dashes.push([
            [x, mid],
            [x + 20, mid],
          ]);
        }
      }
      this.lines(dashes, white, 3, { "stroke-opacity": "0.45" });
      const barX = (lands ? from : 0) + 7;
      if (this.bars && barX + 15 < w) {
        const bars = [0, 1, 2, 3].map((i) => {
          const y = AIR_PX + 9.5 + i * 8.3;
          return [
            [barX, y],
            [barX + 15, y],
          ];
        });
        this.lines(bars, white, 3.5, { "stroke-opacity": "0.75" });
      }
      if (from > 0) {
        const x = Math.min(from, w - 1.5);
        this.fill([boxOf(x - 1.5, AIR_PX, x + 1.5, foot)], white);
      }
      if (cut) {
        const x = w - CUT_PX;
        const gap = [
          [x, AIR_PX - 1],
          [x + 14, AIR_PX - 1],
          [x + 4, foot + 1],
          [x - 10, foot + 1],
        ];
        this.fill([gap], DRAW.card);
      }
      const endX = Math.max(till, 5);
      this.fill([boxOf(endX - 5, AIR_PX - END_PX, endX, foot + END_PX)], white);

      // With a dark edge, to read on every colour.
      const y = mid + font * 0.36;
      const edge = textMark(
        nameX,
        y + 1.5,
        [[end.name, "none", true]],
        "start",
        font,
      );
      Object.assign(edge.at, {
        stroke: "#000",
        "stroke-opacity": "0.4",
        "stroke-width": 4,
      });
      this.marks.push(
        edge,
        textMark(nameX, y, [[end.name, white, true]], "start", font),
      );
    }

    /**
     * The way over it, each of its points [x, y]: a climb or a descent, or,
     * where nobody knows how much of it is on the ground, straight.
     */
    wayOver() {
      const { from, lift, to, rolls, lands } = this;
      if (!rolls) {
        return [
          [from, lands ? HIGH_PX : LOW_PX],
          [to, lands ? LOW_PX : HIGH_PX],
        ];
      }
      const [x1, x2] = lands ? [from, lift] : [lift, to];
      const [y1, y2] = lands ? [HIGH_PX, LOW_PX] : [LOW_PX, HIGH_PX];
      // Where the curve bends, of its way: it flares, or rotates.
      const [bend, over] = lands ? [0.45, 0.78] : [0.35, 0.6];
      const [bendY, overY] = lands
        ? [HIGH_PX + 9, LOW_PX]
        : [LOW_PX, HIGH_PX + 10];
      const air = [];
      for (let i = 0; i <= AIR_PARTS; i++) {
        const t = i / AIR_PARTS;
        const [a, b] = [3 * (1 - t) * (1 - t) * t, 3 * (1 - t) * t * t];
        const [first, last] = [Math.pow(1 - t, 3), t * t * t];
        air.push([
          x1 + (x2 - x1) * (bend * a + over * b + last),
          first * y1 + a * bendY + b * overY + last * y2,
        ]);
      }
      return lands ? air.concat([[to, LOW_PX]]) : [[from, LOW_PX], ...air];
    }

    /** The way over it, red past the runway's end, and where it is at 50 ft. */
    drawWay() {
      const { from, to, till, lands } = this;
      const way = this.wayOver();
      const [on, past] = cutAt(way, to > till + 0.5 ? till : Infinity);
      for (const [points, colour] of /** @type {[number[][], string][]} */ ([
        [on, DRAW.sky],
        [past, DRAW.red],
      ])) {
        if (points.length < 2) {
          continue;
        }
        const ends = [points[points.length - 1][0], points[0][0]];
        const below = points.concat(ends.map((x) => [x, AIR_PX]));
        this.fill([below], colour, { "fill-opacity": "0.16" });
        this.marks.push(
          lineMark(points, colour, 5, { "stroke-linecap": "round" }),
        );
      }
      const post = lands ? from : to;
      const line = [
        [post, HIGH_PX],
        [post, AIR_PX],
      ];
      this.marks.push(lineMark(line, DRAW.grey, 2));
      this.nameHeight(post, way);
    }

    /**
     * That it is 50 ft high at post: outside of the way, else below it, where
     * there is room.
     * @param {number} post
     * @param {number[][]} way
     */
    nameHeight(post, way) {
      const { lands, room } = this;
      const size = Math.max(FEET_TEXT * room.font, DRAW_TEXT_PX);
      const wide = wideAs(FEET, size);
      const high = 0.72 * size;
      const away = lands ? -1 : 1;
      const outside = post + away * (12 + wide);
      const inside = post - away * (9 + wide);
      const over = inside >= 0 && inside <= room.w ? yAt(way, inside) : LOW_PX;
      if (outside >= 0 && outside <= room.w) {
        this.feet(post + away * 12, HIGH_PX + high - 3, away, size);
      } else if (over < LOW_PX - 5 - high) {
        this.feet(post - away * 9, LOW_PX - 4, -away, size);
      }
    }

    /** FEET at x, y, on the side away of it: 1 to the right, -1 to the left. */
    feet(x, y, away, size) {
      const anchor = away > 0 ? "start" : "end";
      this.marks.push(textMark(x, y, [[FEET, DRAW.pale]], anchor, size));
    }
  }

  /** The corners of the box from x1, y1 to x2, y2. */
  function boxOf(x1, y1, x2, y2) {
    return [
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
    ];
  }

  /** The same box, its corners round, by 4 px. */
  function roundBox(x1, y1, x2, y2) {
    const r = Math.min(4, (x2 - x1) / 2);
    const points = [];
    boxOf(x1, y1, x2, y2).forEach(([x, y], i) => {
      const [cx, cy] = [x === x1 ? x + r : x - r, y === y1 ? y + r : y - r];
      for (const part of [2, 3, 4]) {
        // From its left side on, clockwise.
        const angle = ((i - 2 + (part - 2) / 2) * Math.PI) / 2;
        points.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
      }
    });
    return points;
  }

  /** Lines at 45° over the box from x1, y1 to x2, y2, cut at its edges. */
  function hatched(x1, y1, x2, y2) {
    const high = y2 - y1;
    const lines = [];
    for (let x = Math.ceil((x1 - high) / 13) * 13; x < x2; x += 13) {
      const [a, b] = [Math.max(x, x1), Math.min(x + high, x2)];
      if (b - a > 1.5) {
        lines.push([
          [a, y2 - (a - x)],
          [b, y2 - (b - x)],
        ]);
      }
    }
    return lines;
  }

  /** The height of way, of points [x, y] from the left, at x. */
  function yAt(way, x) {
    const i = Math.max(
      1,
      way.findIndex((point) => point[0] >= x),
    );
    const [[ax, ay], [bx, by]] = [way[i - 1], way[i]];
    return bx > ax ? ay + ((by - ay) * (x - ax)) / (bx - ax) : by;
  }

  /** way up to x, and from there on. */
  function cutAt(way, x) {
    if (way[way.length - 1][0] <= x) {
      return [way, []];
    }
    const at = [x, yAt(way, x)];
    return [
      way.filter((point) => point[0] < x).concat(way[0][0] < x ? [at] : []),
      (way[0][0] < x ? [at] : []).concat(way.filter((point) => point[0] >= x)),
    ];
  }

  /**
   * What the parts of end's drawing are, as HTML, "" without a figure: in an
   * opened row alone.
   * @param {DistancesEndSums} end
   */
  function runwayKeyHtml(end) {
    if (end.verdict === "none") {
      return "";
    }
    const box = lineOf(roundBox(0, 0, 18, 18)) + "Z";
    const key = (fill, words, more = []) =>
      '<div><svg class="sdc-key" viewBox="0 0 18 18">' +
      marksHtml([{ tag: "path", at: { d: box, fill } }, ...more]) +
      "</svg><span>" +
      words.replace(" ft", NBSP + "ft") +
      "</span></div>";
    const strokes = lineMark([], DRAW.white, 3, {
      d: hatched(0, 0, 18, 18).map(lineOf).join(""),
      "stroke-opacity": "0.6",
    });
    return (
      '<div class="sdc-hint sdc-keys">' +
      (end.rollM > 0
        ? key(DRAW.sky, "on the ground") +
          key(RUNWAY_AIR, "in the air, below " + FEET)
        : key(RUNWAY_AIR, "ground and air, to " + FEET)) +
      key(DRAW.room, "advised beyond it", [strokes]) +
      "</div>"
    );
  }
