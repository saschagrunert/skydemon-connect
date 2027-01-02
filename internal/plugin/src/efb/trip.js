  // ---- The trip from the side --------------------------------------------

  // Of the drawing, in the EFB's px: the space at its ends, the size of its
  // text of the page's, and how high its air is, of that too, on the page
  // Plan and, lower, on the page Flight.
  const TRIP_PAD = 11;
  const TRIP_TEXT = 0.7857;
  const TRIP_AIR = { plan: 3.1, flight: 2.3 };
  // An aircraft from the left, its middle at 0, 0.
  const PLANE_PATH =
    "M17 1C15 -3 9 -5 3 -5L-10 -4L-15 -12H-19L-16 0C-15 3 -10 4 -4 4H11C15 4 17 3 17 1Z";
  // How far its tail is behind that, and its nose before, in px as drawn.
  const PLANE_TAIL = 23;
  const PLANE_NOSE = 21;
  // A point's name longer than this isn't told, e.g. a position.
  const TRIP_NAME_MAX = 9;
  // An aircraft going down this close to where its descent is to begin has
  // begun it, and one that is to begin within DUE_NM is due.
  const BEGUN_NM = 1;
  const DUE_NM = 0.05;
  // A descent of less feet than this one is none, as on the planner's page.
  // No rate of it is told closer to its end than this, nor one above
  // MOST_FPM, or MOST_SHARE of the rate planned.
  const LEAST_DESCENT_FT = 100;
  const LAST_NM = 1;
  const MOST_FPM = 1500;
  const MOST_SHARE = 2;
  // From ARRIVAL_PRESET_NM before its end on, the page Flight shows a trip's
  // last ones alone, where it is GAINS_NM longer, until the way to go is
  // KEEPS_NM more again, so that it doesn't change to and fro: see showsLast.
  const GAINS_NM = 10;
  const KEEPS_NM = 5;
  // The top of the drawing grows by STEP_FT once the aircraft is ABOVE_FT over
  // it, and falls again only STAYS_FT lower, so that level flight at its edge
  // doesn't scale it to and fro.
  const STEP_FT = 500;
  const ABOVE_FT = 200;
  const STAYS_FT = 300;
  const FT_PER_NM = METERS_PER_NM / METERS_PER_FT;

  /**
   * The aircraft beside the trip planned: its altitude, ft, by the altimeter
   * altFt, and the one of its leg, legFt, see Line, how far along it is, here,
   * of all the way, total, in NM, of which before is how far on the plan
   * starts, the line it flies on, see pathOf, from here, null without, what it
   * does, whether the elevation of the trip's end is known, and, on a
   * diversion, how far along that began, left, and to where: to, its level,
   * levelFt, with flightLevel a flight level. final is what it flies on past
   * the final approach fix, null elsewhere, see toRunway.
   * @typedef {{ ft: number, altFt: number, legFt: number, here: number, total: number, before: number, ahead: Corner[] | null, does: Does, known: boolean, left: number | null, to: string, levelFt: number, flightLevel: boolean, final: Final | null }} Flying
   */

  /**
   * A final: path its glidepath in degrees, e.g. "3.0", "" where not known, and
   * kt the ground speed on it.
   * @typedef {{ path: string, kt: number }} Final
   */

  /**
   * An altitude planned from one place to another, NM along.
   * @typedef {{ from: number, to: number, ft: number, flightLevel: boolean }} Step
   */

  /**
   * The altitudes d's route is planned at, one after the other: a leg without
   * one has that of the leg before.
   * @param {RouteDetails} d
   */
  function stepsOf(d) {
    /** @type {Step[]} */
    const steps = [];
    let nm = 0;
    for (const { nm: way, levelFt, flightLevel } of d.legs.legs) {
      const last = steps[steps.length - 1];
      if (last && (!levelFt || levelFt === last.ft)) {
        last.to = nm + way;
      } else if (levelFt > 0) {
        steps.push({ from: nm, to: nm + way, ft: levelFt, flightLevel });
      }
      nm += way;
    }
    return steps;
  }

  /**
   * The part of the flight each leg of d's route is on, see partsOf, and
   * where it ends, NM along: a SID's go to its points, a STAR's and an
   * approach's from them, but the last goes to the runway of one without any.
   * @param {RouteDetails} d
   */
  function waysOf(d) {
    const parts = partsOf(d);
    let nm = 0;
    return d.legs.legs.map((leg, i) => {
      nm += leg.nm;
      const [from, to] = [parts[i], parts[i + 1]];
      const last = i === d.legs.legs.length - 1;
      return {
        nm,
        part:
          to === "sid" || (last && to === "approach")
            ? to
            : from === "sid"
              ? ""
              : from,
      };
    });
  }

  /** The colour of the way ahead on part, see waysOf. */
  function colourOf(/** @type {string} */ part) {
    return part ? DRAW[part] : DRAW.sky;
  }

  /** The altitude of path at nm. */
  function ftAt(/** @type {Corner[]} */ path, /** @type {number} */ nm) {
    let i = 1;
    while (i < path.length - 1 && path[i][0] < nm) {
      i++;
    }
    const [a, b] = [path[i - 1], path[i]];
    const share = (nm - a[0]) / (b[0] - a[0] || 1);
    return a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, share));
  }

  /**
   * path from one place to another.
   * @param {Corner[]} path
   * @param {number} from
   * @param {number} to
   * @returns {number[][]}
   */
  function partOf(path, from, to) {
    return [
      [from, ftAt(path, from)],
      ...path.filter(([nm]) => nm > from && nm < to - LEAST_CORNER_NM),
      [to, ftAt(path, to)],
    ];
  }

  /**
   * Where the last way down of path begins, null without one.
   * @param {Corner[]} path
   */
  function descentOf(path) {
    let i = path.length - 1;
    while (i > 0 && path[i - 1][1] > path[i][1] + 1) {
      i--;
    }
    return i < path.length - 1 ? path[i] : null;
  }

  /**
   * A climb or a descent of a path, from one corner to another.
   * @typedef {{ from: Corner, to: Corner }} Turning
   */

  /**
   * The climbs and descents of path, each also over a bend.
   * @param {Corner[]} path
   */
  function turnsOn(path) {
    /** @type {Turning[]} */
    const turns = [];
    path.slice(1).forEach((to, i) => {
      const from = path[i];
      const last = turns[turns.length - 1];
      const by = to[1] - from[1];
      if (Math.abs(by) <= 1) {
        return;
      }
      if (last && last.to === from && by * (from[1] - last.from[1]) > 0) {
        last.to = to;
      } else {
        turns.push({ from, to });
      }
    });
    return turns;
  }

  /**
   * Where the aircraft of live is beside the trip of d, null where that isn't
   * known. A way longer than the one planned, e.g. from beside the route's
   * start, begins before the plan, so that all of it is on one scale.
   * @param {RouteDetails} d
   * @param {Live} live
   * @returns {Flying | null}
   */
  function flyingOf(d, live) {
    const { legs, nm } = d.legs;
    const end = live.at[legs.length];
    const { trip } = live;
    if (!end || !trip) {
      return null;
    }
    const straight = live.alternate ? live.alternate.to : undefined;
    const alternate = straight ? alternatePoint(d.route) : null;
    const { does } = trip;
    if (straight && alternate) {
      const { began, line } = straight;
      const total = began.along + Math.max(began.nm, straight.nm);
      return {
        ft: line.ft,
        altFt: line.altFt,
        legFt: line.legFt,
        here: total - straight.nm,
        total,
        before: 0,
        ahead: line.path,
        does,
        // Nothing says how high it is.
        known: false,
        left: began.along,
        to: alternate.code || position(alternate),
        levelFt: alternate.levelFt || line.ft,
        flightLevel: !!alternate.flightLevel,
        final: null,
      };
    }
    const before = Math.max(0, end.nm - nm);
    return {
      ft: trip.ft,
      altFt: trip.altFt,
      legFt: trip.legFt,
      here: before + nm - end.nm,
      total: before + nm,
      before,
      ahead: trip.path,
      does,
      known: !!d.legs.toKnown,
      left: null,
      to: legs[legs.length - 1].to,
      levelFt: 0,
      flightLevel: false,
      final: null,
    };
  }

  /**
   * flying, but once it is on the final of approach, see ApproachShown.past, to
   * the trip's end: from its altitude straight down to the elevation there, as
   * the avionics have the destination at the runway, or where that isn't known,
   * e.g. an alternate's, to the ground as drawn, the lower one of legs' ends.
   * What is counted ends CLEAR_FT above it, which nobody flies to from there.
   * @param {Flying} flying
   * @param {ApproachShown | null} approach
   * @param {number} kt the ground speed
   * @param {RouteDetails["legs"]} legs
   * @returns {Flying}
   */
  function toRunway(flying, approach, kt, { fromFt, toFt }) {
    const { does, to, altFt, here, total, known } = flying;
    if (
      !approach ||
      !approach.past ||
      approach.airport !== to ||
      does === "starts" ||
      does === "landed"
    ) {
      return flying;
    }
    return Object.assign({}, flying, {
      ft: altFt,
      ahead: [
        [0, altFt, 0],
        [total - here, known ? toFt : Math.min(fromFt, toFt), 0],
      ],
      final: { path: approach.path, kt },
    });
  }

  /**
   * The trip of d from the side, as planned or, with live, as flown: the
   * altitudes over the NM, the points, and what comes next in words. On the
   * page Flight the plan is thin and grey, and in the colour of each part of
   * the flight, see waysOf, is how the aircraft goes on from its altitude now,
   * by the figures all of the page is counted by. Null without a room, a leg
   * or an altitude, or where the aircraft isn't known to be. Without figures of
   * the climb and the descent, each altitude is a step. Near its end it shows
   * the last of it alone, see showsLast. was is the one shown before, whose
   * height and part of the trip it keeps to, and approach the one shown, see
   * toRunway.
   * @param {RouteDetails} d
   * @param {Live | null} live
   * @param {Room | null} room
   * @param {Trip | null} [was]
   * @param {ApproachShown | null} [approach]
   * @returns {Trip | null}
   */
  function tripOf(d, live, room, was = null, approach = null) {
    const steps = stepsOf(d);
    const flies = live ? flyingOf(d, live) : null;
    if (!room || steps.length === 0 || (live && !flies)) {
      return null;
    }
    const flying =
      live && flies ? toRunway(flies, approach, live.gs, d.legs) : null;
    return new TripDrawing(d, steps, flying, room, was).drawn(live);
  }

  /**
   * The drawing of a trip: all, whether each altitude planned is told in it,
   * topFt, the altitude at its top, near, whether it shows its last NM alone,
   * see showsLast, and to, where it ends.
   * @typedef {Drawing & { all: boolean, topFt: number, near: boolean, to: string }} Trip
   */

  /**
   * Whether flying is so near the trip's end, along the way to go, that its
   * last NM alone are drawn, as they were in was, the drawing before.
   * @param {Flying} flying
   * @param {Trip | null} was
   */
  function showsLast({ here, total }, was) {
    const keeps = was && was.near ? KEEPS_NM : 0;
    return (
      total - here <= ARRIVAL_PRESET_NM + keeps &&
      total >= ARRIVAL_PRESET_NM + GAINS_NM - keeps
    );
  }

  /** The drawing of a trip while it is made: see tripOf. */
  class TripDrawing {
    /**
     * @param {RouteDetails} d
     * @param {Step[]} steps
     * @param {Flying | null} flying
     * @param {Room} room
     * @param {Trip | null} was
     */
    constructor(d, steps, flying, room, was) {
      this.route = d.route;
      this.legs = d.legs;
      this.flying = flying;
      this.room = room;
      const { path, fromFt, toFt } = d.legs;
      const start = flying ? flying.before : 0;
      this.before = start;
      this.planned =
        path && path.length > 1
          ? path.map(
              ([nm, ft, sec]) => /** @type {Corner} */ ([start + nm, ft, sec]),
            )
          : null;
      this.ahead = this.planned && flying ? aheadOf(flying) : null;
      this.total = flying ? flying.total : d.legs.nm;
      this.here = flying ? flying.here : 0;
      // Drawn is the trip from there on, from the px left, and what goes on
      // before that, up to the drawing's edge.
      this.near = !!flying && showsLast(flying, was);
      const way = Math.max(ARRIVAL_PRESET_NM, this.total - this.here);
      this.from = this.near ? Math.max(0, this.total - way) : 0;
      this.left = this.near ? PLANE_TAIL : TRIP_PAD;
      this.wide = room.w - this.left - TRIP_PAD;
      const before = (this.left / this.wide) * (this.total - this.from);
      this.edge = Math.max(0, this.from - before);
      // The plan's line ends where a diversion began.
      const left = flying ? flying.left : null;
      this.end = left === null ? this.total : left;
      this.parts =
        left === null
          ? waysOf(d).map(({ nm, part }) => ({ nm: start + nm, part }))
          : [];
      this.steps = steps.map((step) =>
        Object.assign({}, step, {
          from: start + step.from,
          to: start + step.to,
        }),
      );
      const slopes = slopesOf(d.route.performance);
      this.ceilingFt = slopes ? slopes.topFt : Infinity;
      if (flying && left !== null) {
        const { levelFt: ft, flightLevel } = flying;
        this.steps = steps
          .filter((step) => step.from < left)
          .map((step) =>
            Object.assign({}, step, { to: Math.min(step.to, left) }),
          )
          .concat({ from: left, to: this.total, ft, flightLevel });
      }

      const { w, font } = room;
      this.size = Math.max(TRIP_TEXT * font, DRAW_TEXT_PX);
      this.lowFt = this.near && left === null ? toFt : Math.min(fromFt, toFt);
      const flown = Math.max(
        flying ? flying.ft : -Infinity,
        ...(this.ahead || []).map(([, ft]) => ft),
      );
      const over = (/** @type {number} */ ft) =>
        Math.max(
          this.lowFt + STEP_FT,
          ...this.shownFts(),
          Math.ceil((ft - ABOVE_FT) / STEP_FT) * STEP_FT,
        );
      const { legs } = d.legs;
      this.to = flying ? flying.to : legs[legs.length - 1].to;
      const kept = was && was.near === this.near ? was.topFt : 0;
      // Near the same end it never falls: the descent stays on one scale.
      const stays = this.near && was && was.to === this.to;
      this.topFt = Math.max(
        over(flown),
        stays ? kept : Math.min(kept, over(flown + STAYS_FT)),
      );
      this.w = w;
      this.high = (flying ? TRIP_AIR.flight : TRIP_AIR.plan) * font;
      this.top = (this.planned ? this.size * 1.5 : 0) + (flying ? 14 : 8);
      this.bottom = this.top + this.high;
      this.h = this.bottom + this.size * 1.55;
      /** @type {Mark[]} */
      this.marks = [];
    }

    /** The altitudes planned of what is drawn. */
    shownFts() {
      const { planned, steps, near, edge, end } = this;
      if (!near) {
        const corners = (planned || []).map((corner) => corner[1]);
        return steps.map((step) => step.ft).concat(corners);
      }
      if (!planned) {
        return steps.filter((step) => step.to > edge).map((step) => step.ft);
      }
      const [line, to] =
        end > edge ? [planned, end] : [this.strayed(planned), this.here];
      return partOf(line, edge, to).map((corner) => corner[1]);
    }

    /**
     * From where a diversion began, on planned, to the aircraft: straight, as
     * nobody kept it.
     * @param {Corner[]} planned
     * @returns {Corner[]}
     */
    strayed(planned) {
      const { end, here, flying } = this;
      const ft = ftAt(planned, end);
      return [
        [end, ft, 0],
        [here, flying ? flying.ft : ft, 0],
      ];
    }

    /** @param {Live | null} live */
    drawn(live) {
      this.drawLines();
      const { points, next } = this.pointsOf(live);
      const written = this.drawLevels(next);
      const all = this.steps.every(({ ft }) =>
        written.some((told) => Math.abs(told - ft) < 1),
      );
      const { flying, here } = this;
      if (next) {
        this.drawPole(next);
      }
      // Those ahead go over the aircraft, which would hide the next one, but
      // not where it stands, before the takeoff or after the landing.
      const over = (/** @type {TripPoint} */ point) =>
        !!flying &&
        flying.does !== "landed" &&
        point !== points[0] &&
        point.nm >= here;
      this.drawPoints(points, next, (point) => !over(point));
      this.drawNames(points, next);
      if (!flying || flying.does === "starts") {
        if (this.planned && this.end === this.total) {
          this.sayPlanned(this.planned);
        }
      } else if (flying.final) {
        this.sayGlidepath(flying, flying.final);
      } else if (this.ahead) {
        this.sayNext(this.ahead);
      }
      if (flying) {
        this.drawPlane(flying.ft);
        this.drawPoints(points, next, over);
      }
      const { w, h, marks, legs, topFt, near, to } = this;
      const label = near
        ? "The last " + this.nmDrawn() + " to " + to
        : legs.from + " to " + legs.legs[legs.legs.length - 1].to;
      return {
        w,
        h,
        scale: this.room.scale,
        label: label + " from the side",
        marks,
        all,
        topFt,
        near,
        to,
      };
    }

    /**
     * Where nm along and an altitude are: in flight in whole px, so that what
     * moves is drawn again only once it moved by one.
     */
    x(/** @type {number} */ nm) {
      const { total, from } = this;
      const share =
        total > 0 ? (Math.min(nm, total) - from) / (total - from) : 0;
      const x = this.left + share * this.wide;
      return this.flying ? Math.round(x) : x;
    }
    y(/** @type {number} */ ft) {
      const share = Math.max(0, ft - this.lowFt) / (this.topFt - this.lowFt);
      const y = this.bottom - share * this.high;
      return this.flying ? Math.round(y) : y;
    }

    /**
     * @param {number[][]} points of the drawing
     * @param {string} stroke
     * @param {number} width
     * @param {Record<string, string>} [more]
     */
    line(points, stroke, width, more) {
      this.marks.push(lineMark(points, stroke, width, more));
    }

    /** The flight's line, points each [NM along, altitude]. */
    way(/** @type {number[][]} */ points, stroke, width) {
      const line = points.map(([nm, ft]) => [this.x(nm), this.y(ft)]);
      this.line(line, stroke, width, { "stroke-linecap": "round" });
    }

    /** The air below points, each [NM along, altitude]. */
    area(/** @type {number[][]} */ points, fill, opacity) {
      const line = points.map(([nm, ft]) => [this.x(nm), this.y(ft)]);
      const { bottom } = this;
      const d = lineOf(
        [[line[0][0], bottom]].concat(line, [
          [line[line.length - 1][0], bottom],
        ]),
      );
      this.marks.push({
        tag: "path",
        at: { d: d + "Z", fill, "fill-opacity": opacity },
      });
    }

    /**
     * @param {number} x
     * @param {number} y
     * @param {Words[]} words
     * @param {string} [anchor]
     * @param {number} [size]
     */
    text(x, y, words, anchor = "start", size = this.size) {
      this.marks.push(textMark(x, y, words, anchor, size));
    }

    /**
     * line, the way ahead, in pieces of one part of the flight each, in its
     * colour: all of it in one without a SID, a STAR and an approach.
     * @param {number[][]} line
     */
    runsOf(line) {
      const [from, to] = [line[0][0], line[line.length - 1][0]];
      /** @type {{ from: number, to: number, colour: string }[]} */
      const runs = [];
      for (const { nm, part } of this.parts) {
        const colour = colourOf(part);
        const last = runs[runs.length - 1];
        const at = last ? last.to : from;
        if (nm - at < LEAST_CORNER_NM || at >= to) {
          continue;
        }
        if (last && last.colour === colour) {
          last.to = Math.min(nm, to);
        } else {
          runs.push({ from: at, to: Math.min(nm, to), colour });
        }
      }
      return runs.length > 1
        ? runs.map((run, i) => ({
            colour: run.colour,
            line: partOf(
              /** @type {Corner[]} */ (line),
              run.from,
              i === runs.length - 1 ? to : run.to,
            ),
          }))
        : [{ colour: runs[0] ? runs[0].colour : DRAW.sky, line }];
    }

    /** The ground, the plan, and in flight how the aircraft goes on. */
    drawLines() {
      const { planned, ahead, here, end, total, flying, bottom, edge } = this;
      const { white, grey } = DRAW;
      this.line(
        [
          [0, bottom],
          [this.w, bottom],
        ],
        DRAW.ground,
        2,
      );
      if (!planned) {
        this.drawSteps();
        return;
      }
      if (flying && here > end) {
        const flown = partOf(this.strayed(planned), Math.max(end, edge), here);
        this.area(flown, white, "0.06");
        this.way(flown, grey, 2);
      }
      const flownTo = Math.min(here, end);
      if (flownTo > edge) {
        this.area(partOf(planned, edge, flownTo), white, "0.06");
      }
      if (ahead) {
        const runs = this.runsOf(ahead);
        runs.forEach(({ line, colour }) => this.area(line, colour, "0.22"));
        // On final not ahead: it ends 1,000 ft above the runway.
        const from = Math.max(this.before, edge);
        const to = flying && flying.final ? flownTo : end;
        if (to > from) {
          this.way(partOf(planned, from, to), grey, 2);
        }
        runs.forEach(({ line, colour }) => this.way(line, colour, 5));
      } else {
        const from = Math.max(this.before, here);
        if (from < end) {
          const runs = this.runsOf(partOf(planned, from, end));
          runs.forEach(({ line, colour }) => this.area(line, colour, "0.22"));
          runs.forEach(({ line, colour }) => this.way(line, colour, 5));
        }
        if (flownTo > edge) {
          this.way(partOf(planned, edge, flownTo), grey, 2);
        }
      }
      // The counting ends 1,000 ft above the field, a final on it.
      const line = ahead || planned;
      const x = this.x(total);
      this.line(
        [
          [x, this.y(line[line.length - 1][1])],
          [x, bottom],
        ],
        colourOf(this.parts.length > 0 ? this.parts.slice(-1)[0].part : ""),
        2,
        { "stroke-dasharray": "4 4" },
      );
    }

    /** Each altitude as a step, without figures of the ways between them. */
    drawSteps() {
      const { here, bottom, edge } = this;
      for (const { from, to, ft } of this.steps) {
        if (to <= edge) {
          continue;
        }
        const now = Math.max(from, Math.min(to, here));
        const ahead =
          now < to
            ? this.runsOf([
                [now, ft],
                [to, ft],
              ])
            : [];
        for (const [
          a,
          b,
          colour,
        ] of /** @type {[number, number, string][]} */ ([
          [from, now, ""],
          ...ahead.map(({ line, colour }) => [line[0][0], line[1][0], colour]),
        ])) {
          const over = colour === "";
          // A little apart from the next one.
          const x1 =
            this.x(Math.max(a, edge)) + (a === from && a >= edge ? 3 : 0);
          const x2 = this.x(b) - (b === to ? 3 : 0);
          if (a === b || x2 <= x1) {
            continue;
          }
          const y = this.y(ft);
          const line = [
            [x1, y],
            [x2, y],
          ];
          this.marks.push({
            tag: "path",
            at: {
              d: lineOf([[x1, bottom], ...line, [x2, bottom]]) + "Z",
              fill: over ? DRAW.white : colour,
              "fill-opacity": over ? "0.05" : "0.22",
            },
          });
          this.line(line, over ? DRAW.grey : colour, over ? 2 : 5);
        }
      }
    }

    /**
     * The points of the route, on a diversion those before it and the
     * alternate, each how far along, nm, its altitude, ft, and its name, with
     * the last end of the trip, and next, the one flown to, null on the page
     * Plan.
     * @param {Live | null} live
     * @returns {{ points: TripPoint[], next: TripPoint | null }}
     */
    pointsOf(live) {
      const { legs, from, fromFt, toFt } = this.legs;
      const { flying, planned, ahead, here, end } = this;
      /** @type {TripPoint[]} */
      const points = [
        { nm: this.before, name: from, ft: fromFt, change: false },
      ];
      legs.forEach((leg, i) => {
        const nm = points[i].nm + leg.nm;
        const line = ahead && nm > here ? ahead : planned;
        const ft = line ? ftAt(line, nm) : this.stepAt(nm);
        const { levelFt } = legs[i + 1] || leg;
        const change = levelFt > 0 && levelFt !== leg.levelFt;
        points.push({ nm, name: leg.to, ft, change });
      });
      const last = /** @type {TripPoint} */ (points.pop());
      if (flying && flying.left !== null) {
        const to = { nm: this.total, name: flying.to, ft: toFt, change: false };
        return {
          points: points.filter((point) => point.nm <= end).concat(to),
          next: to,
        };
      }
      points.push(Object.assign(last, { ft: toFt }));
      return { points, next: live ? points[Number(live.legIndex)] : null };
    }

    /** The altitude planned on the way to nm, where each is a step. */
    stepAt(/** @type {number} */ nm) {
      const { steps } = this;
      return (steps.find((step) => step.to >= nm - 0.01) || steps[0]).ft;
    }

    /** ft, an altitude at nm along, in words, a flight level as planned. */
    levelAt(/** @type {number} */ nm, /** @type {number} */ ft) {
      const flightLevel = this.steps.some(
        (step) =>
          step.flightLevel &&
          step.from <= nm + 0.1 &&
          step.to >= nm - 0.1 &&
          Math.abs(step.ft - ft) < 60,
      );
      return levelText(Math.round(ft / 10) * 10, flightLevel);
    }

    /**
     * The altitudes ahead, below their lines, else above them, clear of the
     * aircraft, of its line and of the one below next, where there is a place:
     * those written. None on a diversion, nor on final, where the plan's line
     * ahead isn't drawn.
     * @param {TripPoint | null} next
     */
    drawLevels(next) {
      const { planned, steps, here, flying, size, bottom } = this;
      /** @type {number[]} */
      const written = [];
      if (flying && (flying.left !== null || (flying.final && planned))) {
        return written;
      }
      /** @type {{ from: number, to: number, ft: number }[]} */
      const levels = planned ? [] : steps;
      (planned || []).forEach(([to, ft], i, path) => {
        if (i > 0 && Math.abs(path[i - 1][1] - ft) < 1) {
          levels.push({ from: path[i - 1][0], to, ft });
        }
      });
      const pole = next && this.hasPole(next) ? this.x(next.nm) : -Infinity;
      for (const { from, to, ft } of levels) {
        if (flying && to <= here) {
          continue;
        }
        const on = !!flying && here >= from;
        const x1 = this.x(on ? here : from) + (on ? 26 : 3);
        const x2 = this.x(to) - 3;
        const y = this.y(ft);
        const told = this.levelAt((from + to) / 2, ft);
        const texts = [told, told.replace(" ft", "")];
        const placeOf = (
          /** @type {number} */ clear,
          /** @type {number} */ base,
        ) => {
          for (const text of texts) {
            const half = wideAs(text, size, true) / 2;
            const x = [(x1 + x2) / 2, (x1 + pole) / 2, (pole + x2) / 2].find(
              (x) =>
                x - half >= x1 &&
                x + half <= x2 &&
                Math.abs(x - clear) > half + 5 &&
                !this.crossed(x - half, x + half, base),
            );
            if (x !== undefined) {
              return { x, text };
            }
          }
          return null;
        };
        const [under, above] = [y + size * 1.35, y - 13];
        const below = bottom - y > size * 1.6 ? placeOf(pole, under) : null;
        const over = above - size > (planned ? size * 1.6 : 0);
        const place = below || (over ? placeOf(-Infinity, above) : null);
        if (place) {
          this.text(
            place.x,
            below ? under : above,
            [[place.text, DRAW.white, true]],
            "middle",
          );
          written.push(ft);
        }
      }
      return written;
    }

    /** Whether the line ahead crosses a text from x1 to x2 on the line base. */
    crossed(
      /** @type {number} */ x1,
      /** @type {number} */ x2,
      /** @type {number} */ base,
    ) {
      const corners = (this.ahead || []).map(([nm, ft]) => [
        this.x(nm),
        this.y(ft),
      ]);
      return corners.slice(1).some(([bx, by], i) => {
        const [ax, ay] = corners[i];
        const at = (/** @type {number} */ x) =>
          ay +
          ((by - ay) * (Math.max(ax, Math.min(bx, x)) - ax)) / (bx - ax || 1);
        const [y1, y2] = [at(x1), at(x2)];
        return (
          ax < x2 &&
          bx > x1 &&
          Math.min(y1, y2) < base + 4 &&
          Math.max(y1, y2) > base - this.size * 0.75 - 4
        );
      });
    }

    /** Whether point has a line down to its name: not the drawing's ends. */
    hasPole(/** @type {{ nm: number }} */ point) {
      return point.nm > this.from && point.nm < this.total;
    }

    /** The line from the next point down to its name. */
    drawPole(/** @type {TripPoint} */ next) {
      if (this.hasPole(next)) {
        const x = this.x(next.nm);
        const line = [
          [x, this.y(next.ft)],
          [x, this.bottom],
        ];
        this.line(line, DRAW.magenta, 2);
      }
    }

    /** How much of the trip is drawn, in words. */
    nmDrawn() {
      return Math.round(this.total - this.from) + " NM";
    }

    /** Whether what is at nm along has its place in the drawing. */
    isShown(/** @type {number} */ nm) {
      return this.x(nm) >= TRIP_PAD;
    }

    /**
     * A dot on the line for each point shown that is one of those, the fields
     * as rings on the ground: the next in magenta.
     * @param {TripPoint[]} points
     * @param {TripPoint | null} next
     * @param {(point: TripPoint) => boolean} those
     */
    drawPoints(points, next, those) {
      const { white, grey, card, magenta } = DRAW;
      const shown = points.filter((p) => those(p) && this.isShown(p.nm));
      for (const point of shown) {
        const field =
          point === points[0] || point === points[points.length - 1];
        const over = !!this.flying && point.nm < this.here;
        const colour = point === next ? magenta : over ? grey : white;
        this.marks.push({
          tag: "circle",
          at: {
            cx: this.x(point.nm),
            cy: field ? this.bottom : this.y(point.ft),
            r: field ? 7 : point === next ? 9 : over ? 4.5 : 6.5,
            fill: field ? card : colour,
            stroke: field ? colour : card,
            "stroke-width": 3,
          },
        });
      }
    }

    /**
     * The points' names on the ground, those that fit, in this order: the
     * trip's end, the next, its start, where the altitude changes, the
     * others, those passed. Of the last NM alone then how many they are, on
     * the left.
     * @param {TripPoint[]} points
     * @param {TripPoint | null} next
     */
    drawNames(points, next) {
      const { size, w, flying, here } = this;
      const { white, pale, dim, magenta } = DRAW;
      const [start, end] = [points[0], points[points.length - 1]];
      const over = (/** @type {TripPoint} */ p) => !!flying && p.nm < here;
      const rank = (/** @type {TripPoint} */ p) =>
        p === end
          ? 0
          : p === next
            ? 1
            : p === start
              ? 2
              : over(p)
                ? 6
                : p.change
                  ? 3
                  : 4;
      /** @type {[number, number][]} */
      const taken = [];
      const y = this.bottom + size * 1.4;
      const ranked = points
        .filter(
          ({ nm, name }) => this.isShown(nm) && name.length <= TRIP_NAME_MAX,
        )
        .map((point, i) => ({ point, by: rank(point) * points.length + i }))
        .sort((a, b) => a.by - b.by);
      for (const { point } of ranked) {
        const bold = point === next || point === start || point === end;
        const half = wideAs(point.name, size, bold) / 2;
        const x = this.x(point.nm);
        const at =
          point === start && start.nm === 0
            ? half
            : point === end
              ? w - half
              : Math.max(half, Math.min(w - half, x));
        const free = (/** @type {number} */ x) =>
          x - half >= -1 &&
          x + half <= w + 1 &&
          !taken.some(([a, b]) => a < x + half + 8 && b > x - half - 8);
        // Over its place, else a little beside it: the next one further.
        const places = [at];
        const far = half + (point === next ? 1.5 * size : -5);
        for (
          let by = 4;
          by < far && point !== start && point !== end;
          by += 4
        ) {
          places.push(x - by, x + by);
        }
        const place = places.find(free);
        if (place === undefined) {
          continue;
        }
        taken.push([place - half, place + half]);
        const colour =
          point === next
            ? magenta
            : over(point)
              ? dim
              : point === start || point === end
                ? white
                : pale;
        /** @type {Words[]} */
        const words = [[point.name, colour, bold]];
        if (point === start && start.nm === 0) {
          this.text(0, y, words);
        } else if (point === end) {
          this.text(w, y, words, "end");
        } else {
          this.text(place, y, words, "middle");
        }
      }
      const cut = this.nmDrawn();
      if (this.near && !taken.some(([a]) => a < wideAs(cut, size) + 8)) {
        this.text(0, y, [quiet(cut)]);
      }
    }

    /**
     * Words on a pole from corner on: the first of variants that fits beside
     * it, on its left first, if left, and clear of those in taken, which it
     * joins. With must, the last of them stands above it where none does. A
     * pole of the colour none has no line, so the first may stand above it.
     * Whether there was a place.
     * @param {Corner} corner
     * @param {Words[][]} variants
     * @param {{ size: number, left: boolean, must: boolean, pole: string, taken: [number, number][] }} how
     */
    flag([nm, ft], variants, { size, left, must, pole, taken }) {
      const { w } = this;
      const x = this.x(nm);
      const top = this.size;
      for (const words of variants) {
        const wide = words.reduce(
          (sum, [text, , bold]) => sum + wideAs(text, size, bold),
          0,
        );
        const beside = [x - 9 - wide, x + 9];
        const above = Math.max(0, Math.min(w - wide, x - wide / 2));
        const places = (left ? beside : beside.reverse()).concat(
          pole === "none" ? above : [],
        );
        const at = places.find(
          (x1) =>
            x1 >= 0 &&
            x1 + wide <= w &&
            !taken.some(([a, b]) => a < x1 + wide + 14 && b > x1 - 14),
        );
        const last = must && words === variants[variants.length - 1];
        if (at === undefined && !last) {
          continue;
        }
        const x1 = at === undefined ? above : at;
        taken.push([Math.min(x1, x), Math.max(x1 + wide, x)]);
        const line = [
          [x, at === undefined ? top * 1.25 : top * 0.2],
          [x, this.y(ft) - 4],
        ];
        this.line(line, pole, 2);
        this.text(x1, top, words, "start", size);
        return true;
      }
      return false;
    }

    /**
     * On the page Plan, where the climb ends, and where to begin the descent:
     * that alone where both have no place.
     * @param {Corner[]} path
     */
    sayPlanned(path) {
      const descent = descentOf(path);
      if (!descent || descent[0] < this.edge) {
        return;
      }
      const top = Math.max(...path.map(([, ft]) => ft));
      const climb = path.find(([, ft]) => ft > top - 1) || path[0];
      const { legs } = this.legs;
      const before = " before " + legs[legs.length - 1].to;
      const at = bright(timeText(descent[2]));
      const nm = bright(aheadText(this.total - descent[0]) + " NM");
      const says = [
        [quiet("Descend at "), at, quiet(", "), nm, quiet(before)],
        [quiet("Descend at "), at, quiet(", "), nm, quiet(" before")],
        [quiet("Descend "), nm, quiet(before)],
        [quiet("Descend "), nm, quiet(" before")],
      ];
      const how = { size: this.size, must: false, pole: DRAW.dim };
      const count = this.marks.length;
      const climbs =
        climb[0] > Math.max(this.before, this.edge) &&
        descent[0] - climb[0] > 0.5;
      const both = says.some((words) => {
        this.marks.length = count;
        /** @type {[number, number][]} */
        const taken = [];
        const climbed = [quiet("Top of climb "), bright(timeText(climb[2]))];
        return (
          climbs &&
          this.flag(
            descent,
            [words],
            Object.assign({ left: false, taken }, how),
          ) &&
          this.flag(climb, [climbed], Object.assign({ left: true, taken }, how))
        );
      });
      if (!both) {
        this.marks.length = count;
        this.flag(
          descent,
          says,
          Object.assign({}, how, { left: false, must: true, taken: [] }),
        );
      }
    }

    /**
     * On the page Flight, what comes next on ahead: when the aircraft is at
     * the altitude it climbs or goes down to, or leaves its own, or that it
     * should have, and when to begin the descent, then the rate it still needs.
     * A change of a few feet is none, and only an altitude planned is told.
     * @param {Corner[]} ahead
     */
    sayNext(ahead) {
      const { here } = this;
      const { does, ft, altFt, legFt } = /** @type {Flying} */ (this.flying);
      const turns = turnsOn(ahead);
      const final = descentOf(ahead) ? turns.pop() : undefined;
      const falls = (/** @type {Turning} */ turn) => turn.to[1] < turn.from[1];
      // One that is due begins here, also one the aircraft has begun a little
      // early, or flies steeper than counted.
      const isDue = (/** @type {Turning} */ turn) =>
        turn.from[0] - here <
        (does === "down" && falls(turn) ? BEGUN_NM : DUE_NM);
      const change = turns.find(
        ({ to }) => Math.abs(to[1] - ft) > LEVEL_APART_FT,
      );
      if (change && falls(change) && does === "down" && !isDue(change)) {
        // Begun much earlier than counted: nothing of it is true.
        return;
      }
      const how = {
        size: this.size * 1.12,
        left: false,
        must: true,
        pole: DRAW.dim,
        /** @type {[number, number][]} */
        taken: [],
      };
      // The first of them always has a place, the second where there is room.
      const flagAt = (/** @type {Corner} */ corner, says) => {
        const nm = bright(aheadText(corner[0] - here) + " NM");
        const time = [quiet(" · "), bright(toGoText(corner[2]))];
        const must = how.taken.length === 0;
        const ways = [
          [says, nm, ...time],
          [says, nm],
        ];
        this.flag(corner, ways, Object.assign({}, how, { must }));
      };
      const due = !!change && isDue(change);
      if (change && this.isPlanned(change.to[1])) {
        const goal = this.levelAt(change.to[0], change.to[1]);
        if (!due) {
          flagAt(change.from, quiet("To " + goal + " in "));
        } else if (does === (falls(change) ? "down" : "climbs")) {
          flagAt(change.to, quiet("At " + goal + " in "));
        } else if (falls(change) && does !== "climbs") {
          // Until it goes down, where that ends moves on with it.
          this.flag(
            [here, ft, 0],
            [[bright("Descend now"), quiet(" to " + goal)]],
            Object.assign({}, how, { pole: "none" }),
          );
          return;
        }
      }
      if (!final) {
        return;
      }
      const finalFt = this.legs.toFt + CLEAR_FT;
      const high = change ? final.from[1] - final.to[1] : altFt - finalFt;
      if (high < LEAST_DESCENT_FT) {
        return;
      }
      // Begun early, it takes a rate already, once below the altitude planned:
      // from above, the aircraft may only go down to that, or to the next.
      const early =
        turns.length === 0 && does === "down" && !isDue(final) && ft !== legFt;
      if (change || (!early && !isDue(final))) {
        flagAt(final.from, quiet("Descend in "));
      } else if (!early || ft < legFt) {
        this.sayRate(high, ahead[ahead.length - 1], how);
      }
    }

    /**
     * That the descent is due, from high feet above its end, or what rate it
     * takes from now on. Nothing in the last mile, where the rate grows beyond
     * all bounds, nor of one the aircraft can't fly, nor in a climb. Where the
     * elevation of the trip's end isn't known, neither is the rate.
     * @param {number} high
     * @param {Corner} end
     * @param {Parameters<TripDrawing["flag"]>[2]} how
     */
    sayRate(high, [nm, , sec], how) {
      const { does, to, known, ft, altFt } = /** @type {Flying} */ (
        this.flying
      );
      const fpm = (high / sec) * 60;
      if (
        nm - this.here < LAST_NM ||
        does === "climbs" ||
        (known ? fpm > mostFpm(this.route) : does === "down")
      ) {
        return;
      }
      const goal = goalText(altFt - high);
      const says = quiet(does === "down" ? "Needs " : "Descend now: ");
      const rate = bright(rateText(fpm));
      const ways = known
        ? [
            [says, rate, quiet(" to " + goal + " at " + to)],
            [says, rate, quiet(" to " + goal)],
            [says, rate],
          ]
        : [[bright("Descend now")]];
      this.flag(
        [this.here, ft, 0],
        ways,
        Object.assign({}, how, { pole: "none" }),
      );
    }

    /**
     * On final, the rate of descent its glidepath takes at the ground speed
     * now, down to the runway: nothing without one, in a climb, or slower than
     * MIN_LIVE_KT, e.g. a helicopter.
     * @param {Flying} flying
     * @param {Final} final
     */
    sayGlidepath({ does, ft }, { path, kt }) {
      if (!this.ahead || !path || does === "climbs" || !(kt >= MIN_LIVE_KT)) {
        return;
      }
      const slope = Math.tan((Number(path) * Math.PI) / 180);
      const fpm = ((kt * FT_PER_NM) / 60) * slope;
      const rate = rateText(fpm);
      const words = [quiet(path + "° takes "), bright(rate)];
      this.flag([this.here, ft, 0], [words], {
        size: this.size * 1.12,
        left: false,
        must: true,
        pole: "none",
        taken: [],
      });
    }

    /** Whether ft is an altitude planned, or the highest the aircraft gets. */
    isPlanned(/** @type {number} */ ft) {
      return this.steps
        .map((step) => step.ft)
        .concat(this.ceilingFt)
        .some((planned) => Math.abs(planned - ft) < 1);
    }

    /** The aircraft at the altitude ft, its middle where it is. */
    drawPlane(/** @type {number} */ ft) {
      const x = Math.max(
        PLANE_TAIL,
        Math.min(this.w - PLANE_NOSE, this.x(this.here)),
      );
      this.marks.push(...planeMarks(x, this.y(ft)));
    }
  }

  /**
   * The aircraft from the side, its middle at x, y.
   * @returns {Mark[]}
   */
  function planeMarks(/** @type {number} */ x, /** @type {number} */ y) {
    const at = "translate(" + drawnValue(x) + " " + drawnValue(y) + ")";
    const transform = at + " scale(1.2)";
    const { card, white } = DRAW;
    const edge = {
      stroke: card,
      "stroke-width": 3,
      "stroke-linejoin": "round",
    };
    return [
      Object.assign({ transform, d: PLANE_PATH, fill: card }, edge),
      { transform, d: PLANE_PATH, fill: white },
    ].map((at) => ({ tag: "path", at }));
  }

  /**
   * A point of the trip, see TripDrawing.pointsOf: change, whether the
   * altitude after it is another.
   * @typedef {{ nm: number, name: string, ft: number, change: boolean }} TripPoint
   */

  /** The steepest descent the page tells a rate of for route, in ft/min. */
  function mostFpm(/** @type {ServerRoute} */ { performance: perf }) {
    return Math.max(MOST_FPM, MOST_SHARE * (perf ? perf.descentFpm : 0));
  }

  /** A rate of descent in words, and the altitude one ends at. */
  function rateText(/** @type {number} */ fpm) {
    return thousands(Math.round(fpm / 10) * 10) + " ft/min";
  }
  function goalText(/** @type {number} */ ft) {
    return levelText(Math.round(ft / 100) * 100, false);
  }

  /** Words that matter less, and those that matter. */
  function quiet(/** @type {string} */ text) {
    return /** @type {Words} */ ([text, DRAW.dim]);
  }
  function bright(/** @type {string} */ text) {
    return /** @type {Words} */ ([text, DRAW.white, true]);
  }

  /**
   * The line flying goes on along, from the start of the trip, null without
   * one.
   * @param {Flying} flying
   * @returns {Corner[] | null}
   */
  function aheadOf({ here, ahead }) {
    return ahead && ahead.length > 1
      ? ahead.map(([nm, ft, sec]) => [here + nm, ft, sec])
      : null;
  }
