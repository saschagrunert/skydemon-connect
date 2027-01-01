  // ---- The avionics' flight plan, for the pilot log -------------------------

  // The legs that end at the fix they name. Others may name the one they
  // start from, as a procedure turn does.
  const TO_FIX = [LEG.IF, LEG.TF, LEG.DF, LEG.CF, LEG.AF, LEG.RF];
  // The legs flown by hand until ATC says otherwise, on a course or heading.
  const BY_HAND = [LEG.FM, LEG.VM];
  // LegDefinitionFlags.MissedApproach: the legs after the runway.
  const MISSED = sdk.LegDefinitionFlags
    ? sdk.LegDefinitionFlags.MissedApproach
    : 2;
  // What a point is marked with in the pilot log: the avionics hold there,
  // turn there for a procedure turn, or are vectored to it.
  const HOLD = "h";
  const TURN = "t";
  const VECTORS = "v";
  // At most this long, as routeserver's MaxPlan, which
  // contract_internal_test.go checks: some 100 points not of the route.
  const PLAN_TEXT_MAX = 3072;
  // An approach's name is cut after this.
  const APPROACH_NAME_MAX = 40;
  // As PLAN_TEXT_MAX, of the SID, the STAR and the limits, some 60 of those,
  // within routeserver's MaxProcedures, and what their names are cut after: a
  // chart's have 7 at most.
  const PROCEDURES_TEXT_MAX = 640;
  const PROCEDURE_NAME_MAX = 12;
  // A fix a chart shows, as SimBrief's plans have them, see charted in
  // ofp.go: not a runway's, nor one made up of a radial and a distance.
  const CHARTED = /^([A-Z]{1,5}|[A-Z]{2}\d{3})$/;
  // A runway's name.
  const RUNWAY_NAME = /^0?([1-9]|[12]\d|3[0-6])([LRCWAB]?)$/;
  // A point whose position isn't known in this many reads in a row: the
  // pilot log is SkyDemon's until it is.
  const NOWHERE_READS = 5;

  // The framework's AltitudeRestrictionType and SpeedRestrictionType, whose
  // values are the same, by what the text has for each: at, at or over, at or
  // under, and of altitudes between two.
  const BETWEEN = 4;
  /** @type {Record<number, string>} */
  const LIMIT_KINDS = { [AT]: "a", 2: "o", 3: "u", [BETWEEN]: "b" };
  // No limit is outside of these, in ft and kt: such data are none.
  const LIMIT_FT = [10, 60000];
  const LIMIT_KT = [40, 400];
  // From here on the avionics show a chart's altitudes as flight levels, see
  // FmsUtils.displayAltitudeAsFlightLevel: its data don't tell which are.
  const LEVELS_FT = 18000;
  // FixTypeFlags.MAP, the missed approach point.
  const MISSED_POINT = 4;

  /** The sim's kind of facility of an ICAO string, undefined for a runway. */
  function facilityTypeOf(icao) {
    const T = sdk.FacilityType;
    return {
      A: T.Airport,
      N: T.NDB,
      U: T.USR,
      V: T.VOR,
      W: T.Intersection,
    }[icao.charAt(0)];
  }

  /** icao where it is a VOR's, else "". */
  function vorIcao(/** @type {string} */ icao) {
    return facilityTypeOf(icao) === sdk.FacilityType.VOR ? icao : "";
  }

  /** Whether leg is one of types, of an older framework maybe undefined. */
  function legIs(leg, types) {
    return leg.type !== undefined && types.includes(leg.type);
  }

  /**
   * One point of the avionics' flight plan. index is that of the route's
   * point it is, undefined for one of the avionics' only. icao is its fix,
   * at the leg that has its position: null for one where SkyDemon has it,
   * any of the route but a destination by its runway. mark: see HOLD. limits
   * are the legs to it of a SID, a STAR or an approach, see limitText.
   * @typedef {{ index?: number, icao: string, at: any, mark: string, limits?: any[] }} PlanPoint
   */

  /**
   * What readPlan has from its reads before, since the load: to is the point
   * flown to, next the route's, by its index, that was or came after it, 0
   * before the first read. past says that they flew to another point than the
   * first. destinations are the flight plan's before the approach loaded and
   * since, those left out where the avionics put them before it.
   * @typedef {{ to: number, next: number, past: boolean, destinations: Set<string> }} PlanBefore
   */

  /**
   * Which of the list's points are those of the SID or of the STAR, from at
   * to end, counted from the start, 0: of one without any, e.g. a SID of
   * vectors alone, the next to come.
   * @typedef {{ at: number, end: number }} PlanSpan
   */

  /** Whether def is a leg of a Direct-To in the flight plan. */
  function ofDirectTo(def) {
    return !!(def.flags & DIRECT_TO);
  }

  /** The fix of each point of the route loaded, { route, plan }. */
  function fixesOf({ route, plan }) {
    const fixes = route.points.map(() => "");
    for (const p of plan.legs) {
      fixes[p.index] = icaoOf(p.fix || p.userFac);
    }
    if (plan.departure) {
      fixes[0] = icaoOf(plan.departure);
    }
    if (plan.destination) {
      fixes[fixes.length - 1] = icaoOf(plan.destination);
    }
    return fixes;
  }

  /**
   * What fms flies of the route loaded, { route, plan }, plan as resolve
   * made it: null for an empty flight plan, or another than the route's,
   * with none of its points but the start, and in an older framework that
   * doesn't tell its segments. points are its points, see
   * PlanPoint, the first always the route's, the last its destination. to
   * is the one flown to, at least 1. direct is how, "" for along the
   * flight plan, "d" by a Direct-To, "o" by one with a flight plan of its
   * own, which doesn't go on after it. approach is the first point of the
   * approach, -1 without, sid and star where the points of the segments of
   * those are, see PlanSpan, null without. A Direct-To back to the departure
   * airport ends the pilot log at the point flown to before, see was.
   *
   * ownFirst: the avionics are the G3X Touch, which makes a Direct-To to the
   * first point itself, see directToOf, not the pilot's until it flew to
   * another. For one off the route it empties the flight plan but for its
   * point: that is put into the route then, as into the flight plan the
   * others keep.
   * @param {Fms} fms
   * @param {{ route: ServerRoute, plan: any }} loaded
   * @param {boolean} ownFirst
   * @param {PlanBefore} was
   */
  function readPlan(fms, loaded, ownFirst, was) {
    const fpl = fms.getPrimaryFlightPlan();
    if (typeof fpl.segments !== "function") {
      return null;
    }
    const segments = [...fpl.segments()];
    const legs = segments.reduce(
      (all, s) => all.concat(s.legs),
      /** @type {any[]} */ ([]),
    );
    const active = legs[fpl.activeLateralLeg];
    // The G3X Touch's Direct-To off the route, not the one it makes to the
    // first point of a flight plan made on the ground.
    let off =
      ownFirst &&
      was.next > 0 &&
      !onGround() &&
      active &&
      ofDirectTo(active) &&
      legs.filter((def) => !ofDirectTo(def)).length === 1
        ? active
        : null;
    const read = off
      ? {
          points: fixesOf(loaded).map(
            /** @returns {PlanPoint} */
            (icao, index) => ({ index, icao, at: null, mark: "" }),
          ),
          to: was.next,
          direct: "",
          approach: -1,
          sid: null,
          star: null,
        }
      : pointsOf(fpl, segments, loaded, ownFirst, was);
    if (!read) {
      return null;
    }
    const { points } = read;
    let { to, direct, approach, sid, star } = read;

    // A Direct-To off the flight plan: a point put before the one flown
    // to, unless it is one of those to come. An airport ends the pilot log.
    const planner = fms.flightPlanner;
    if (planner && planner.activePlanIndex !== PRIMARY_PLAN) {
      const other = planner.getActiveFlightPlan();
      off = [...other.legs()][other.activeLateralLeg];
    }
    if (off) {
      direct = "o";
      const icao = fixIcaoOf(off.leg);
      const ahead = points.findIndex(
        (p, i) => i >= Math.max(1, to) && p.icao === icao,
      );
      if (ahead > 0) {
        to = ahead;
        off = null;
      }
    } else if (direct && to === 0) {
      // Back to the first point. On the ground, none is flown yet.
      off = onGround() ? null : { leg: { fixIcao: points[0].icao } };
      direct = off ? direct : "";
      to = was.to;
    }
    to = Math.max(1, Math.min(to, points.length - 1));
    if (off) {
      const icao = fixIcaoOf(off.leg);
      if (icao === "") {
        return null;
      }
      points.splice(to, 0, { icao, at: off, mark: "" });
      approach += approach >= to ? 1 : 0;
      const last = icao.charAt(0) === "A" ? to : Infinity;
      /** @param {PlanSpan | null} span */
      const moved = (span) => {
        const [at, end] = span
          ? [span.at, span.end].map((i) => (i >= to ? i + 1 : i))
          : [Infinity, 0];
        return at > last || !span ? null : { at, end: Math.min(end, last) };
      };
      sid = moved(sid);
      star = moved(star);
      if (last === to) {
        points.length = to + 1;
        approach = approach > to ? -1 : approach;
      }
    }
    return { points, to, direct, approach, sid, star };
  }

  /**
   * What readPlan returns, of the flight plan fpl alone, whose segments
   * those are: to is 0 for a leg to the first point.
   *
   * No points are: the legs of a Direct-To, which fly to the one before
   * them; those of a missed approach; holds and procedure turns, which mark
   * the one before them, and vectors, which mark the next; and all that end
   * at no fix. The airports the avionics put before an approach, one with
   * each loaded in flight, the destination until then, are none either until
   * they fly there, nor is one an arrival ends at, with the approach at
   * another. An approach that begins at the point before it has that one. A
   * runway is the destination, whose position it has, but a departure's the
   * start; so is the airport an arrival without one ends at.
   * @param {FlightPlan} fpl
   * @param {any[]} segments
   * @param {{ route: ServerRoute, plan: any }} loaded
   * @param {boolean} ownFirst
   * @param {PlanBefore} was
   */
  function pointsOf(fpl, segments, loaded, ownFirst, was) {
    const S = sdk.FlightPlanSegmentType;
    const destination = airportIcaoOf(fpl, "destination");
    const inApproach = planLegsOf(segments, S.Approach).length > 0;
    // The airports put before the approach, not one the pilot added there or
    // holds at. Without an approach, only the destination itself could be.
    if (!inApproach) {
      was.destinations.clear();
    }
    was.destinations.add(destination);
    const put = airportsPut(segments, was.destinations);

    const walk = new PlanWalk(loaded, destination, put);
    const { points } = walk;
    // The point flown to: one past the last for the next to come.
    let to = points.length;
    let direct = "";
    let flat = 0;
    /** @type {Map<any, PlanSpan>} */
    const spans = new Map();
    for (const segment of segments) {
      const at = points.length;
      for (const def of segment.legs) {
        const flown = flat++ === fpl.activeLateralLeg;
        if (!ofDirectTo(def)) {
          walk.add(segment, def, flown);
        } else if (flown) {
          // The G3X Touch's own to the first point isn't the pilot's.
          const own =
            ownFirst &&
            walk.target.at === 0 &&
            !was.past &&
            directToCourse(def.leg) === undefined;
          direct = walk.target.isPoint && !own ? "d" : "";
        }
        if (flown) {
          to = walk.target.at;
        }
      }
      spans.set(segment.segmentType, {
        at,
        end: Math.max(at, points.length - 1),
      });
    }

    was.past = was.past || (fpl.activeLateralLeg < flat && to > 0);
    if (destination !== "") {
      walk.push(walk.end);
    }
    if (!walk.ours) {
      return null;
    }
    return {
      points,
      to: Math.min(to, points.length - 1),
      direct,
      approach:
        inApproach && walk.approach < 0 ? points.length - 1 : walk.approach,
      sid: spans.get(S.Departure) || null,
      star: spans.get(S.Arrival) || null,
    };
  }

  /**
   * The legs of the segments of that type, without a Direct-To's.
   * @param {any[]} segments
   * @param {any} type
   * @returns {any[]}
   */
  function planLegsOf(segments, type) {
    return segments
      .filter((s) => s.segmentType === type)
      .reduce((all, s) => all.concat(s.legs), /** @type {any[]} */ ([]))
      .filter((def) => !ofDirectTo(def));
  }

  /**
   * The legs of the airports the avionics put before the approach, see
   * pointsOf: the last ones enroute and of the arrival to one of
   * destinations, see PlanBefore.
   * @param {any[]} segments
   * @param {Set<string>} destinations
   * @returns {Set<any>}
   */
  function airportsPut(segments, destinations) {
    const S = sdk.FlightPlanSegmentType;
    const put = new Set();
    for (const type of [S.Enroute, S.Arrival]) {
      const legs = planLegsOf(segments, type);
      while (
        legs.length > 0 &&
        !isHold(legs[legs.length - 1]) &&
        destinations.has(fixIcaoOf(legs[legs.length - 1].leg))
      ) {
        put.add(legs.pop());
      }
    }
    return put;
  }

  /**
   * Makes the points of pointsOf, which says what is one, from the legs of
   * the flight plan, added in their order. destination is the flight plan's,
   * and put has the legs of the airports put before its approach.
   */
  class PlanWalk {
    /**
     * @param {{ route: ServerRoute, plan: any }} loaded
     * @param {string} destination
     * @param {Set<any>} put
     */
    constructor(loaded, destination, put) {
      const fixes = fixesOf(loaded);
      const last = fixes.length - 1;
      this.put = put;
      this.start = fixes[0];
      this.destination = destination;
      // airport is the route's destination, "" where it ends at none.
      this.airport = loaded.plan.destination ? fixes[last] : "";
      const routes = destination === this.airport;
      // enroute are the route's points between its ends, used the indexes of
      // those in points, and before that of the last one.
      this.enroute = fixes
        .map((icao, index) => ({ index, icao }))
        .slice(1, this.airport ? last : undefined);
      this.used = new Set();
      this.before = 0;
      /** @type {PlanPoint[]} */
      this.points = [{ index: 0, icao: this.start, at: null, mark: "" }];
      // end is the destination, which is added last, at its runway's leg
      // where there is one; another airport than the route's has no index.
      /** @type {PlanPoint} */
      this.end = routes
        ? { index: last, icao: destination, at: null, mark: "" }
        : { icao: destination, at: {}, mark: "" };
      // approach is the first point of the approach, -1 before one.
      this.approach = -1;
      // ours: whether any is the route's but the start.
      this.ours = destination !== "" && routes;
      // started: a leg to a fix came; vectors: the next point is vectored to.
      this.started = false;
      this.vectors = false;
      // target is the point the last leg flies to, Infinity for the
      // destination, and whether it is one of the list's.
      this.target = { at: 0, isPoint: false };
    }

    /** Puts point behind the others. */
    push(/** @type {PlanPoint} */ point) {
      this.points.push(point);
      point.mark = this.vectors ? VECTORS : point.mark;
      this.vectors = false;
    }

    /**
     * Takes in def, the next leg, of segment, not a Direct-To's. flown: it is
     * the active one.
     * @param {any} segment
     * @param {any} def
     * @param {boolean} flown
     */
    add(segment, def, flown) {
      const { leg } = def;
      const pastEnd = this.target.at === Infinity;
      this.target = { at: this.points.length, isPoint: false };
      const mark = isHold(def) ? HOLD : legIs(leg, [LEG.PI]) ? TURN : "";
      const inApproach =
        segment.segmentType === sdk.FlightPlanSegmentType.Approach;
      if (def.flags & MISSED) {
        this.target.at = Infinity;
      } else if (mark) {
        this.target.at = pastEnd ? Infinity : this.points.length - 1;
        const marked = this.points[this.target.at] || this.end;
        marked.mark = marked.mark || mark;
      } else if (
        legIs(leg, BY_HAND) ||
        (inApproach && legIs(leg, [LEG.ThruDiscontinuity]))
      ) {
        this.vectors = true;
      } else if (legIs(leg, TO_FIX) && fixIcaoOf(leg) !== "") {
        this.addToFix(segment, def, flown);
        this.started = true;
      }
    }

    /**
     * add, of a leg that ends at the fix it names: to the start, the
     * destination or a point on the way.
     * @param {any} segment
     * @param {any} def
     * @param {boolean} flown
     */
    addToFix(segment, def, flown) {
      const S = sdk.FlightPlanSegmentType;
      const type = segment.segmentType;
      const icao = fixIcaoOf(def.leg);
      const isRunway = icao.charAt(0) === "R";
      const departs = type === S.Departure;
      this.target.isPoint = true;
      if (
        (departs && isRunway) ||
        (!this.started &&
          (icao === this.start || (departs && icao.charAt(0) === "A")))
      ) {
        this.target.at = 0;
      } else if (
        type === S.Destination ||
        isRunway ||
        (type === S.Arrival && icao === this.destination)
      ) {
        this.target.at = Infinity;
        this.end.at = isRunway ? def : this.end.at;
      } else {
        this.addOnTheWay(segment, def, flown);
      }
    }

    /**
     * addToFix, of a fix on the way: the point before it again, where the
     * approach begins there, none, for an airport put before the approach,
     * or the next point.
     * @param {any} segment
     * @param {any} def
     * @param {boolean} flown
     */
    addOnTheWay(segment, def, flown) {
      const S = sdk.FlightPlanSegmentType;
      const { points } = this;
      const icao = fixIcaoOf(def.leg);
      const begins = segment.segmentType === S.Approach && this.approach < 0;
      const before = points[points.length - 1];
      if (
        begins &&
        !this.vectors &&
        points.length > 1 &&
        before.icao === icao
      ) {
        this.approach = this.target.at = points.length - 1;
        // The approach's own first, as the avionics have it.
        before.limits = [def, ...(before.limits || [])];
        return;
      }
      const index = this.indexOf(icao);
      this.ours = this.ours || index !== undefined || icao === this.airport;
      const next = segment.legs[segment.legs.indexOf(def) + 1];
      if (
        index === undefined &&
        this.put.has(def) &&
        !flown &&
        !(next && ofDirectTo(next))
      ) {
        this.target.isPoint = false;
        return;
      }
      if (begins) {
        this.approach = points.length;
      }
      this.push({
        index,
        icao,
        at: index === undefined ? def : null,
        mark: "",
        limits: segment.segmentType === S.Enroute ? [] : [def],
      });
      if (index !== undefined) {
        this.used.add(index);
        this.before = index;
      }
    }

    /**
     * The index of the route's point a fix is, undefined for none: the next
     * after the one before it, else, e.g. of a fix the route has twice whose
     * first is gone, any left.
     * @param {string} icao
     */
    indexOf(icao) {
      const left = this.enroute.filter(
        (p) => p.icao === icao && !this.used.has(p.index),
      );
      const next = left.find((p) => p.index > this.before) || left[0];
      return next && next.index;
    }
  }

  /**
   * An altitude limit as the text has it: its kind, see LIMIT_KINDS, and its
   * altitude in tens of ft, of two the upper, "-" and the lower, or a flight
   * level, e.g. o500, b1200-900 or aF100; "" for none, or one with anything
   * odd in it. Rounded to 10 ft, as the data are in metres. It is a leg's, as
   * published, or its verticalData's, which tell what is a flight level.
   * @param {any} limit
   */
  function altitudeLimit({
    altDesc,
    altitude1,
    altitude2,
    displayAltitude1AsFlightLevel: level1,
    displayAltitude2AsFlightLevel: level2,
  }) {
    const altitudes = [[altitude1, level1]]
      .concat(altDesc === BETWEEN ? [[altitude2, level2]] : [])
      .map(([metres, level]) => ({
        ft: Math.round(metres / METERS_PER_FT / 10) * 10,
        level,
      }))
      .sort((a, b) => b.ft - a.ft);
    return LIMIT_KINDS[altDesc] &&
      altitudes.every(({ ft }) => ft >= LIMIT_FT[0] && ft <= LIMIT_FT[1])
      ? LIMIT_KINDS[altDesc] +
          altitudes
            .map(({ ft, level = ft >= LEVELS_FT }) =>
              level && ft % 100 === 0 ? "F" + ft / 100 : ft / 10,
            )
            .join("-")
      : "";
  }

  /**
   * A speed limit as the text has it, e.g. ku250, "" as altitudeLimit's, and
   * for a Mach number, far below any in kt.
   */
  function speedLimit(speedDesc, speed) {
    const kt = Math.round(speed);
    return speedDesc !== BETWEEN &&
      LIMIT_KINDS[speedDesc] &&
      kt >= LIMIT_KT[0] &&
      kt <= LIMIT_KT[1]
      ? "k" + LIMIT_KINDS[speedDesc] + kt
      : "";
  }

  /**
   * The limits at the point def, a leg of a SID, a STAR or an approach, ends
   * at, as a chart has them, see altitudeLimit and speedLimit, "" for none:
   * those published, unless the pilot changed them in the avionics. advanced:
   * these are the G3000, whose verticalData is as published until then. The
   * G1000 and the G3X Touch hold any altitude as At, of two the lower, and
   * none of a SID, nor one before a Direct-To. Not what no chart has as a
   * limit: the glide path's altitude at the missed approach point, and those
   * of the points the avionics make up for a visual approach.
   * @param {any} def
   * @param {boolean} advanced
   */
  function limitText(def, advanced) {
    const { leg } = def;
    const held = def.verticalData || {};
    if (leg.fixTypeFlags & MISSED_POINT || /^[SU]/.test(fixIcaoOf(leg))) {
      return "";
    }
    const chart = altitudeLimit(leg);
    const own = altitudeLimit(held);
    const made = altitudeLimit({
      altDesc: AT,
      altitude1: leg.altDesc === BETWEEN ? leg.altitude2 : leg.altitude1,
    });
    const changed = advanced || chart === "" || own !== made;
    return (
      (own !== "" && changed ? own : chart) +
      (speedLimit(held.speedDesc, held.speed) ||
        speedLimit(leg.speedRestrictionDesc, leg.speedRestriction))
    );
  }

  /** text without what parts the plugin's texts, cut after most. */
  function plainName(text, most) {
    return String(text)
      .replace(/[^ -}]|_/g, " ")
      .slice(0, most);
  }

  /** The ident of the fix leg ends at, "" for none a chart shows. */
  function chartedFix(leg) {
    const ident =
      leg && legIs(leg, TO_FIX) ? fixIcaoOf(leg).substring(7).trim() : "";
    return CHARTED.test(ident) ? ident : "";
  }

  /** A runway's name of two digits, e.g. 08L, "" for none, e.g. of all. */
  function runwayText(name) {
    const m = RUNWAY_NAME.exec(String(name).trim());
    return m ? m[1].padStart(2, "0") + m[2] : "";
  }

  /**
   * What the avionics know of the SID loaded into fpl, or, with arrives, of
   * the STAR, null without one: its name, the fix by which the pilot picks
   * its transition, where a SID ends and a STAR begins, also without a
   * transition, and its runway, "" for those not known. A STAR to all runways
   * has the one of the approach to its airport. facilityOf gives the airport's
   * facility by its ICAO string, null while it isn't known.
   * @param {FlightPlan} fpl
   * @param {boolean} arrives
   * @param {(icao: string) => any} facilityOf
   */
  function procedureOf(fpl, arrives, facilityOf) {
    const details = fpl.procedureDetails || {};
    const kind = arrives ? "arrival" : "departure";
    const index = details[kind + "Index"];
    if (!(index >= 0)) {
      return null;
    }
    const destination = airportIcaoOf(fpl, "destination");
    const icao =
      fixIcaoOf({
        fixIcao: details[kind + "FacilityIcao"],
        fixIcaoStruct: details[kind + "FacilityIcaoStruct"],
      }) || (arrives ? destination : airportIcaoOf(fpl, "origin"));
    const fac = icao !== "" ? facilityOf(icao) : null;
    const loaded = (fac && fac[kind + "s"] && fac[kind + "s"][index]) || {};
    const transition = (loaded.enRouteTransitions || [])[
      details[kind + "TransitionIndex"]
    ];
    const onto = (loaded.runwayTransitions || [])[
      details[arrives ? "arrivalRunwayTransitionIndex" : "departureRunwayIndex"]
    ];
    const legs =
      [transition, { legs: loaded.commonLegs }, onto]
        .map((part) => (part && part.legs) || [])
        .find((part) => part.length > 0) || [];
    const name = String((transition && transition.name) || "").trim();
    const nameOf = (runway) => runwayText(runway && runway.designation);
    return {
      name: plainName(loaded.name || "", PROCEDURE_NAME_MAX).trim(),
      fix: CHARTED.test(name)
        ? name
        : chartedFix(arrives ? legs[0] : legs[legs.length - 1]),
      runway:
        nameOf(arrives ? details.arrivalRunway : details.originRunway) ||
        runwayText(
          onto && onto.runwayNumber + RUNWAY_LETTERS[onto.runwayDesignation],
        ) ||
        (arrives && icao === destination
          ? nameOf(details.destinationRunway)
          : ""),
    };
  }

  /**
   * Tells the EFB app's pilot log what the avionics fly, once that is no
   * longer the route as loaded: its points and the one flown to, as one
   * text the route plugin sends with each request, see pollUrl, and
   * SkyDemonConnect hands on, see routeserver.PlanParam. The EFB app reads
   * it, see planOf there. "" says that the pilot log is SkyDemon's. Beside it
   * goes what SID and STAR it has, and the limits there, see procedures.
   *
   * It is compared with the flight plan as it was right after the load, not
   * with SkyDemon's points: the avionics leave out doubled fixes, and may
   * refuse some.
   */
  class AvionicsPlan {
    /** @param {boolean} ownFirst see readPlan */
    constructor(ownFirst) {
      this.ownFirst = ownFirst;
      /** @type {{ route: ServerRoute, plan: any } | null} */
      this.loaded = null;
      // The points as loaded, and whether they, or the way to them, were
      // changed since.
      this.asLoaded = "";
      this.changed = false;
      /** @type {PlanBefore} */
      this.was = { to: 1, next: 0, past: false, destinations: new Set() };
      // The last text, and the reads in a row without a position of each
      // point.
      // procedures is the text of the SID and the STAR in it, told beside it,
      // "" without: the flight plan's own text can't have them, as an EFB app
      // from before them takes none with anything it doesn't know. See
      // proceduresText, and limitsText for what follows them, which one from
      // before that leaves unread.
      this.told = "";
      this.procedures = "";
      // approach is approachText's, final finalOf's, also without a route of
      // ours loaded.
      this.approach = "";
      /** @type {ApproachFinal | null} */
      this.final = null;
      // flown is what was read of it last, see readPlan, null for nothing.
      /** @type {ReturnType<typeof readPlan>} */
      this.flown = null;
      this.nowhere = 0;
      /** @type {Map<string, any>} */
      this.facilities = new Map();
      this.tries = new LookupTries();
      this.failed = false;
    }

    /**
     * Follows loaded, just loaded into fms.
     * @param {Fms} fms
     * @param {{ route: ServerRoute, plan: any }} loaded
     */
    follow(fms, loaded) {
      this.loaded = loaded;
      this.asLoaded = "";
      this.changed = false;
      this.was = { to: 1, next: 0, past: false, destinations: new Set() };
      this.told = "";
      this.procedures = "";
      this.nowhere = 0;
      try {
        this.asLoaded = this.signature(this.read(fms));
      } catch (e) {
        this.fails(e);
      }
    }

    /**
     * The text of now: the last one still while a load runs, as loading
     * says, or the flight plan is being changed, see changing. Never fails.
     * @param {Fms | null} fms
     * @param {() => boolean} loading
     * @param {() => boolean} busy
     */
    text(fms, loading, busy) {
      try {
        if (fms && !loading() && !changing(fms, busy)) {
          this.approach = this.approachNow(fms);
          this.told = this.loaded ? this.now(fms) : this.told;
        }
      } catch (e) {
        this.told = "";
        this.procedures = "";
        this.flown = null;
        this.fails(e);
      }
      return this.told;
    }

    /**
     * The way ahead of fms by the last read, for NextVor: its VORs by their
     * ICAO, to the point flown to alone where the avionics don't go on after
     * it. null without a route of ours, or with an approach loaded.
     * @param {Fms | null} fms
     * @returns {ReturnType<NextVor["way"]>}
     */
    wayAhead(fms) {
      const { flown, loaded } = this;
      if (!fms || !flown || !loaded || !fms.hasPrimaryFlightPlan()) {
        return null;
      }
      const fpl = fms.getPrimaryFlightPlan();
      if (flown.approach >= 0 || loadedApproach(fpl) || visualRunway(fpl)) {
        return null;
      }
      const { points, to, direct } = flown;
      return {
        to,
        points: points
          .slice(0, direct === "o" ? to + 1 : undefined)
          .map(({ icao, index }) => {
            const of =
              index === undefined ? undefined : loaded.route.points[index];
            return { at: of || null, of, icao: vorIcao(icao) };
          }),
      };
    }

    /** approachText's, "" should it not be read, and final. */
    approachNow(fms) {
      this.final = null;
      try {
        const on = approachOn(fms, this);
        const name = on && on.approach ? this.nameOf(on.approach).trim() : "";
        this.final = on && finalOf(fms, on, name);
        return approachText(fms, on, this.final, this);
      } catch (e) {
        this.fails(e);
        return "";
      }
    }

    /**
     * procedures and behind them the approach, as the fifth part, which an EFB
     * app from before it leaves unread, "" for neither.
     */
    proceduresTold() {
      const { procedures, approach } = this;
      const parts = procedures.split("~");
      return approach
        ? [0, 1, 2, 3]
            .map((i) => parts[i] || "")
            .concat(approach)
            .join("~")
        : procedures;
    }

    fails(e) {
      if (!this.failed) {
        this.failed = true;
        console.error(
          "[SkyDemonConnect] flight plan not read for the pilot log: " +
            errorText(e),
        );
      }
    }

    read(fms) {
      const { was } = this;
      const read =
        this.loaded && fms.hasPrimaryFlightPlan()
          ? readPlan(fms, this.loaded, this.ownFirst, was)
          : null;
      if (read) {
        const next = read.points.slice(read.to).find((p) => p.index);
        was.to = read.to;
        was.next = next && next.index ? next.index : was.next;
      }
      this.flown = read;
      return read;
    }

    /** What of read's result a change of the pilot's changes. */
    signature(read) {
      return read
        ? read.points
            .map((p) => (p.index === undefined ? p.icao : p.index) + p.mark)
            .concat(read.approach >= 0 ? "approach" : [])
            .join(",")
        : "";
    }

    now(fms) {
      const read = this.read(fms);
      const procedures = read ? this.proceduresText(fms, read) : "";
      if (!read || !this.loaded) {
        this.procedures = "";
        return "";
      }
      // A SID or a STAR counts also without a point of its own.
      if (
        read.direct ||
        procedures !== "" ||
        this.signature(read) !== this.asLoaded
      ) {
        this.changed = true;
      }
      if (!this.changed) {
        return "";
      }
      const points = [];
      /** @type {{ from: number, to: number } | null} */
      let run = null;
      for (const p of read.points) {
        if (p.index !== undefined && !p.at && !p.mark) {
          if (run && run.to === p.index - 1) {
            run.to = p.index;
          } else {
            run = { from: p.index, to: p.index };
            points.push(run);
          }
          continue;
        }
        run = null;
        const text = this.pointText(fms, p);
        if (text === "") {
          this.nowhere++;
          if (this.nowhere < NOWHERE_READS) {
            return this.told;
          }
          this.procedures = procedures;
          return "";
        }
        points.push(text);
      }
      this.nowhere = 0;
      const text = [
        this.loaded.route.id,
        read.to,
        read.direct,
        read.approach < 0
          ? ""
          : read.approach + "_" + this.approachName(fms).trim(),
      ]
        .concat(
          points.map((p) =>
            typeof p === "string"
              ? p
              : p.from === p.to
                ? String(p.from)
                : p.from + "-" + p.to,
          ),
        )
        .join("~");
      const fits = text.length <= PLAN_TEXT_MAX;
      this.procedures = fits
        ? this.limitsText(fms, read, procedures)
        : procedures;
      return fits ? text : "";
    }

    /**
     * procedures, proceduresText's, with the limits of read's points, see
     * limitText, each after its point's number, e.g.
     * 9f2c~~~3b1200-900ku250_4o500. Without them all should they be too long
     * or not be read: a point without one alone would read as free of any.
     */
    limitsText(fms, read, procedures) {
      try {
        const { isAdvancedVnav } = /** @type {{ isAdvancedVnav?: boolean }} */ (
          fms
        );
        const limits = read.points
          .map((p, i) => {
            const limit = (p.limits || [])
              .map((def) => limitText(def, isAdvancedVnav === true))
              .find((text) => text !== "");
            return limit ? i + limit : "";
          })
          .filter((text) => text !== "")
          .join("_");
        const text =
          (procedures || (this.loaded && this.loaded.route.id) + "~~") +
          "~" +
          limits;
        return limits !== "" && text.length <= PROCEDURES_TEXT_MAX
          ? text
          : procedures;
      } catch (e) {
        this.fails(e);
        return procedures;
      }
    }

    /**
     * The SID and the STAR loaded, of read, readPlan's, as text, "" for
     * neither or should they not be read: the route's ID, then of each,
     * nothing for none, else its points, see PlanSpan, and what procedureOf
     * knows of it, e.g. 9f2c~1_3_LAVAA5_BBBBB_10R~, the fix and the name
     * once their airport's data are there.
     */
    proceduresText(fms, read) {
      try {
        const fpl = fms.getPrimaryFlightPlan();
        const parts = [read.sid, read.star].map((span, arrives) => {
          const p =
            span &&
            procedureOf(fpl, arrives === 1, (icao) =>
              this.facilityOf(fms, icao),
            );
          return p
            ? [span.at, span.end, p.name, p.fix, p.runway].join("_")
            : "";
        });
        const text = parts.some((p) => p !== "")
          ? [this.loaded && this.loaded.route.id].concat(parts).join("~")
          : "";
        return text.length <= PROCEDURES_TEXT_MAX ? text : "";
      } catch (e) {
        this.fails(e);
        return "";
      }
    }

    /**
     * p, a point of readPlan's, as the text has it: a point of the route by
     * its index, any other by its name after a dot, then its position, but
     * for a point of the route as SkyDemon has it, and its mark. "" for one
     * without a position yet.
     */
    pointText(fms, p) {
      const name =
        p.index === undefined ? "." + p.icao.substring(7).trim() : p.index;
      const mark = p.mark ? "_" + p.mark : "";
      if (!p.at) {
        return name + mark;
      }
      const at = this.positionOf(fms, p);
      return at
        ? name + "_" + at.lat.toFixed(4) + "_" + at.lon.toFixed(4) + mark
        : "";
    }

    /**
     * Where p is: where the avionics calculated its leg's end, else as the
     * leg has it, which legs on the way don't, else its facility.
     */
    positionOf(fms, p) {
      const known = (lat, lon) =>
        Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)
          ? { lat, lon }
          : null;
      const { endLat, endLon } = p.at.calculated || {};
      const leg = p.at.leg || {};
      const at = known(endLat, endLon) || known(leg.lat, leg.lon);
      if (at) {
        return at;
      }
      const fac = this.facilityOf(fms, p.icao);
      return fac ? known(fac.lat, fac.lon) : null;
    }

    /**
     * The sim's facility of icao once it answered, null before, and where it
     * has none: looked up once, but again where the sim didn't answer, see
     * LookupTries.
     */
    facilityOf(fms, icao) {
      const type = facilityTypeOf(icao);
      if (
        !this.facilities.has(icao) &&
        type !== undefined &&
        fms.facLoader &&
        this.tries.due(icao)
      ) {
        this.facilities.set(icao, null);
        within(facility(fms.facLoader, type, icao), SEARCH_MS)
          .then((fac) => this.facilities.set(icao, fac))
          .catch((e) => {
            this.facilities.delete(icao);
            this.tries.fail(icao);
            console.log(
              "[SkyDemonConnect] " +
                icao +
                " of the flight plan not looked up: " +
                errorText(e),
            );
          });
      }
      return this.facilities.get(icao) || null;
    }

    /**
     * The name of the approach loaded, as the avionics show it, "" until
     * its airport's data are there, or should they not tell it.
     */
    approachName(fms) {
      try {
        const F = garmin && garmin.FmsUtils;
        const fpl = fms.getPrimaryFlightPlan();
        const icao = airportIcaoOf(fpl, "destination");
        const at = F && icao !== "" ? this.facilityOf(fms, icao) : null;
        const approach = at && F.getApproachFromPlan(fpl, at);
        return approach ? this.nameOf(approach) : "";
      } catch (e) {
        this.fails(e);
        return "";
      }
    }

    /** The name of approach as the avionics show it, "" without their names. */
    nameOf(approach) {
      const F = garmin && garmin.FmsUtils;
      return F
        ? plainName(
            // It joins "RNAV" and "GPS" or "RNP", which they show apart.
            F.getApproachNameAsString(approach).replace(
              /^RNAV(?=GPS|RNP)/,
              "RNAV ",
            ),
            APPROACH_NAME_MAX,
          )
        : "";
    }
  }
