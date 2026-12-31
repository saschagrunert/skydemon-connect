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
  const FEET_TEXT = 0.7857;
  const FEET = "50 ft";
  // Its own colours, beside DRAW's: sky is on the ground.
  const RUNWAY_AIR = "#2f6c98"; // needed, in the air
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
  // Of where the aircraft touched down: how much higher the drawing is with
  // that told below the runway, how far the runway's number keeps from it, and
  // how far the aircraft reaches to both sides of its middle, see planeMarks.
  const TOLD_PX = 28;
  const NAME_APART_PX = 16;
  const PLANE_PX = 23;
  // The runway ahead, as the pilot sees it, beside those words: how wide it is
  // at its foot and at its top, how high, how far below the runway and beside
  // the words, how much higher it makes the drawing, and how far down it, of
  // its height, the aircraft touched down.
  const AHEAD_PX = 176;
  const AHEAD_LEAST_PX = 128;
  const AHEAD_SHARE = 0.22;
  const AHEAD_TOP_PX = 52;
  const AHEAD_HIGH_PX = 56;
  const AHEAD_BELOW_PX = 10;
  const AHEAD_APART_PX = 20;
  const AHEAD_MORE_PX = 34;
  const AHEAD_TOUCHED = 0.7;
  // The way through the air is drawn in this many straight parts, so that it
  // can be cut where the runway ends.
  const AIR_PARTS = 14;

  /**
   * A runway end as it is drawn, see DistancesEndSums, without a figure of
   * verdict none.
   * @typedef {Pick<DistancesEndSums, "name" | "surface" | "lengthM" | "thresholdM" | "availableM" | "verdict" | "needM" | "coolM" | "rollM" | "advisedM">} RunwayDrawn
   */

  /**
   * What of end is drawn.
   * @param {DistancesEndSums} end
   * @returns {RunwayDrawn}
   */
  function drawnEnd(end) {
    const { name, surface, lengthM, thresholdM, availableM } = end;
    const { verdict, needM, coolM, rollM, advisedM } = end;
    return Object.assign(
      { name, surface, lengthM, thresholdM, availableM },
      { verdict, needM, coolM, rollM, advisedM },
    );
  }

  /**
   * end as a drawing in room, as the aircraft takes it, from the left, lands
   * whether to land: from the side the way over it, up to 50 ft or from there
   * on, and below that the runway to scale, with what is needed on the ground
   * and in the air, and, hatched, what is advised beyond that. Where that is
   * more than there is, the runway is shorter than the drawing, and what lies
   * past its end is amber, or red what is needed. Of landings on it, touched
   * is where the aircraft touched down, how far past the threshold, in metres,
   * below 0 short of it, the last one last: that is marked, and told below
   * the runway, with beside, how far beside its centre line, see besideText,
   * those before are dots alone. Where there is room a small one, ahead of the
   * aircraft, has them as far left and right as across, of the same landings,
   * says. Of a takeoff, touched is how far the aircraft rolled, once.
   * @param {RunwayDrawn} end
   * @param {boolean} lands
   * @param {Room} room
   * @param {number[]} [touched]
   * @param {string} [beside]
   * @param {(Across | null)[]} [across]
   */
  function runwayOf(end, lands, room, touched = [], beside = "", across = []) {
    const drawn = new RunwayDrawing(end, lands, room, touched, beside);
    drawn.across = across;
    return drawn.drawing();
  }

  /**
   * How far right of its centre line on a runway, below 0 left, of the width
   * of that, and whether that is well off it, see offCentre.
   * @typedef {{ share: number, isFar: boolean }} Across
   */

  /** The drawing of a runway while it is made: see runwayOf. */
  class RunwayDrawing {
    /**
     * @param {RunwayDrawn} end
     * @param {boolean} lands
     * @param {Room} room
     * @param {number[]} touched
     * @param {string} beside
     */
    constructor(end, lands, room, touched, beside) {
      this.end = end;
      this.beside = beside;
      this.lands = lands;
      this.room = room;
      const { w } = room;
      const { availableM: there, needM, advisedM } = end;
      this.needs = end.verdict !== "none";
      const before = lands ? end.thresholdM : 0;
      const rest = end.lengthM - before - there;
      const less = rest < TOLD_M ? 0 : rest;
      // How far before the runway begins the aircraft touched down.
      const lead = Math.max(0, ...touched.map((m) => -before - m));
      const length = lead + before + there + less;
      // In m along the runway: from and till are the part there is, to and
      // advised where what is needed and advised of it end.
      const from = lead + (lands ? before : less);
      const till = from + there;
      const to = from + (this.needs ? needM : 0);
      const advised = from + (this.needs ? Math.max(advisedM, needM) : 0);
      // With what is left out at its far end the gap is in that, and where the
      // aircraft touched down before it.
      const most = Math.max(
        CUT_TIMES * advised,
        ...touched.map((m) => ((from + m) * w) / (w - CUT_PX - 26)),
      );
      const shown =
        till > most ? most : Math.max(most, (till * w) / (w - CUT_PX - 14));
      this.cut = this.needs && length > shown;
      const all = this.cut ? shown : Math.max(length, advised, 1);
      const x = (/** @type {number} */ m) => (w * Math.min(m, all)) / all;
      // The same places in px, but lift, where it leaves the ground or
      // touches it, the same as from where that isn't known.
      this.rolls = this.needs && end.rollM > 0;
      const roll = this.rolls ? Math.min(end.rollM, needM) : 0;
      this.touched = touched.map((m) => x(from + m));
      this.touchedM = touched[touched.length - 1];
      /** @type {(Across | null)[]} */
      this.across = [];
      this.hasAhead = false;
      // The middle of the aircraft drawn there, NaN for none.
      const last = this.touched[touched.length - 1];
      this.planeX = Math.max(PLANE_PX, Math.min(last, w - PLANE_PX));
      this.start = x(lead);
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
      if (this.touched.length > 0) {
        this.drawTouched();
      }
      const says = needs
        ? ": needs " +
          neededText(end, " to ") +
          " of " +
          thousands(end.availableM) +
          " m"
        : "";
      const touched =
        this.touched.length > 0
          ? (this.lands ? ", touched down " : ", rolled ") +
            [
              this.lands
                ? pastThreshold(this.touchedM).join(" ")
                : thousands(toTen(this.touchedM)) + " m",
            ]
              .concat(this.beside || [])
              .join(", ")
          : "";
      const more = AHEAD_MORE_PX - AHEAD_HIGH_PX * (1 - this.aheadScale());
      const told = TOLD_PX + (this.hasAhead ? Math.round(more) : 0);
      return {
        w: room.w,
        h: AIR_PX + STRIP_PX + END_PX + (touched ? told : 0),
        scale: room.scale,
        label: "Runway " + end.name + says + touched,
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
        const box = roundBox(this.start + 1, AIR_PX + 1, length - 1, foot - 1);
        const dashes = { "stroke-dasharray": "8 6" };
        this.marks.push(lineMark(box.concat([box[0]]), DRAW.grey, 2, dashes));
      } else {
        this.strip(this.start, length, soft ? RUNWAY_GRASS : DRAW.room);
      }
      if (soft) {
        const stripes = [];
        for (let x = this.start + 28; x < length; x += 56) {
          stripes.push(boxOf(x, AIR_PX, Math.min(x + 28, length), foot));
        }
        this.fill(stripes, RUNWAY_MOWN);
      }
      // Before the threshold or the intersection, and left out at its end.
      this.strip(this.start, from, RUNWAY_UNUSED);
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
      for (let tip = from - 12; tip > this.start + 26; tip -= 56) {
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
      const first = from + (bars ? 30 : 12);
      // Behind where the aircraft touched down, where that is on it.
      const [mark] = this.touched.slice(-1);
      const on =
        mark + NAME_APART_PX > first && mark - NAME_APART_PX < first + wide;
      const at = on ? mark + NAME_APART_PX : first;
      const before = from - 10 - wide;
      const hides = needs && !lands && at + wide > (rolls ? lift : to);
      if (at + wide <= till - 10 && !(hides && before > 26)) {
        return at;
      }
      const x = before > this.start + 26 ? before : till + 10;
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
      if (from > this.start) {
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

    /**
     * Where the aircraft touched down: the last time by the aircraft on the
     * ground, and a line to how far past the threshold that was, below the
     * runway, before that by dots on its edge alone.
     */
    drawTouched() {
      const { touched, touchedM, beside, room } = this;
      const { white, pale, card } = DRAW;
      const foot = AIR_PX + STRIP_PX;
      const size = Math.max(FEET_TEXT * room.font, DRAW_TEXT_PX);
      const last = touched[touched.length - 1];
      for (const x of touched.slice(0, -1)) {
        this.dot(Math.max(7, Math.min(x, room.w - 7)), foot, 5, pale);
      }
      const stem = [
        [Math.max(4, last), AIR_PX],
        [Math.max(4, last), foot + END_PX],
      ];
      // With a dark edge, to be seen on every colour.
      this.marks.push(lineMark(stem, card, 8), lineMark(stem, white, 3));
      this.marks.push(...planeMarks(this.planeX, LOW_PX));
      const wideOf = (/** @type {Words[]} */ of) =>
        of.reduce((sum, [text, , bold]) => sum + wideAs(text, size, bold), 0);
      const all = this.lands
        ? touchedWords(touchedM, beside)
        : rolledWords(touchedM, beside);
      const spare = room.w - AHEAD_PX * this.aheadScale() - AHEAD_APART_PX;
      // Beside the runway ahead all is told but how far beside in short.
      const near =
        beside && this.across[touched.length - 1]
          ? all.slice(0, 4).find((of) => wideOf(of) <= spare)
          : undefined;
      this.hasAhead = near !== undefined;
      const words = near || all.find((of) => wideOf(of) <= room.w) || all[4];
      const wide = wideOf(words);
      // The first of them, how far it is, below the line.
      const half = wideAs(words[0][0], size, true) / 2;
      const most = (near ? spare : room.w) - wide;
      const x = Math.max(0, Math.min(last - half, most));
      const y = foot + END_PX + TOLD_PX - 6;
      this.marks.push(textMark(x, y, words, "start", size));
      if (near) {
        this.drawAhead();
      }
    }

    /** A dot of the radius r, with a dark edge. */
    dot(cx, cy, r, fill) {
      const edge = { stroke: DRAW.card, "stroke-width": 3 };
      const at = Object.assign({ cx, cy, r, fill }, edge);
      this.marks.push({ tag: "circle", at });
    }

    /** How large the runway ahead is, of AHEAD_PX: smaller in a narrow room. */
    aheadScale() {
      const wide = Math.max(AHEAD_LEAST_PX, this.room.w * AHEAD_SHARE);
      return Math.min(1, wide / AHEAD_PX);
    }

    /**
     * The runway ahead, as the pilot sees it, with how far left or right of its
     * centre line the aircraft touched down, to the scale of its width: amber
     * where that is far off, the times before pale.
     */
    drawAhead() {
      const { across, room } = this;
      const { white, pale, amber } = DRAW;
      const scale = this.aheadScale();
      const mid = room.w - (AHEAD_PX * scale) / 2;
      const top = AIR_PX + STRIP_PX + AHEAD_BELOW_PX;
      const wideAt = (share) =>
        (AHEAD_TOP_PX + (AHEAD_PX - AHEAD_TOP_PX) * share) * scale;
      const y = (share) => top + AHEAD_HIGH_PX * scale * share;
      const edges = [-1, 1].map((side) =>
        [0, 1].map((share) => [mid + (side * wideAt(share)) / 2, y(share)]),
      );
      const outline = edges[0].concat(edges[1].slice().reverse());
      this.fill([outline], this.soft ? RUNWAY_GRASS : DRAW.room);
      this.lines(edges, white, 2, { "stroke-opacity": "0.45" });
      const dashes = [
        [0.04, 0.16],
        [0.28, 0.46],
        [0.62, 1],
      ].map(([from, to]) => [
        [mid, y(from)],
        [mid, y(to)],
      ]);
      this.lines(dashes, white, 3, { "stroke-opacity": "0.45" });
      across.forEach((one, i) => {
        if (one) {
          const isLast = i === across.length - 1;
          const share = Math.max(-0.5, Math.min(one.share, 0.5));
          const x = mid + share * wideAt(AHEAD_TOUCHED);
          const fill = one.isFar ? amber : isLast ? white : pale;
          this.dot(x, y(AHEAD_TOUCHED), isLast ? 7 : 5, fill);
        }
      });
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
        this.fill([below], colour, { "fill-opacity": "0.22" });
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
      } else if (over < LOW_PX - 3 - high) {
        this.feet(post - away * 9, LOW_PX - 4, -away, size);
      }
    }

    /**
     * FEET at x, y, on the side away of it: 1 to the right, -1 to the left,
     * but where the aircraft is drawn over it.
     */
    feet(x, y, away, size) {
      const wide = wideAs(FEET, size);
      const mid = x + (away * wide) / 2;
      if (Math.abs(mid - this.planeX) < wide / 2 + PLANE_PX) {
        return;
      }
      const anchor = away > 0 ? "start" : "end";
      this.marks.push(textMark(x, y, [[FEET, DRAW.pale]], anchor, size));
    }
  }

  /**
   * How far past the threshold metres is, see pastThreshold, and beside its
   * centre line, see besideText, "" for not told: whole, and ever shorter for less
   * room, e.g. "280 m past · 3 m left of centre", "280 m past · 3 m left" and
   * "280 m past".
   * @param {number} metres
   * @param {string} beside
   * @returns {Words[][]}
   */
  function touchedWords(metres, beside) {
    const [far, from] = pastThreshold(metres);
    const at = far === "at";
    const short = at ? from : from.split(" ")[0];
    return shorterWords(at ? "At" : far, from, short, at ? short : "", beside);
  }

  /**
   * How far the aircraft rolled at its takeoff, metres, and beside, how far
   * beside the centre line it was at most, as touchedWords has them.
   * @param {number} metres
   * @param {string} beside
   */
  function rolledWords(metres, beside) {
    const far = thousands(toTen(metres)) + " m";
    return shorterWords(far, "on the ground", "rolled", "", beside);
  }

  /**
   * far, bold, and what it is, whole, short and least of all, with beside, see
   * touchedWords.
   * @param {string} far
   * @param {string} whole
   * @param {string} short
   * @param {string} least
   * @param {string} beside
   * @returns {Words[][]}
   */
  function shorterWords(far, whole, short, least, beside) {
    const brief = beside.replace(/ of centre| the| line/g, "");
    return [
      [whole, beside],
      [short, beside],
      [short, brief],
      [least, brief],
      [short, ""],
    ].map(([past, by]) => [
      [far, DRAW.white, true],
      [(past && " " + past) + (by && " · " + by), DRAW.pale],
    ]);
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
   * opened row, and after a landing, see touchedHtml.
   * @param {RunwayDrawn} end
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
