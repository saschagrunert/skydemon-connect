  function uuid() {
    if (sdk.UUID && typeof sdk.UUID.GenerateUuid === "function") {
      return sdk.UUID.GenerateUuid();
    }
    return "skydemon-connect-" + Date.now() + "-" + Math.random();
  }

  /** The sim's UTC, as the rest of the page shows times: 14:32Z. */
  function zuluNow() {
    return zuluText(SimVar.GetSimVarValue("E:ZULU TIME", "seconds"));
  }

  /**
   * The moment Tracker.tick looks at: where the aircraft is, located where
   * the sim says so, zulu the sim's UTC, in seconds of the day, and kept as
   * the route just flown stays, see Tracker.kept.
   * @typedef {{ ac: { lat: number, lon: number }, located: boolean, onGround: boolean, zulu: number, kept: boolean }} LiveMoment
   */

  /**
   * Whether a fuel at a point, was as seen before, is low: see
   * Tracker.lookAtFuel.
   * @typedef {(was: { low: LowFuel, worse: number }, gallons: number | null) => LowFuel} FuelLook
   */

  /**
   * How far a point ahead is, and the times and fuel there, see
   * Tracker.ahead: along the route from the aircraft, nm, in seconds, eta
   * the sim's UTC, fuel in gallons, each of these null where not known.
   * @typedef {{ nm: number, ete: number | null, eta: number | null, fuel: number | null }} Ahead
   */

  /**
   * A leg ahead, see Tracker.ahead: the point it goes to, how far, nm, on
   * which true track, and over, its ground speed in the wind now at a true
   * airspeed, 0 for the one now, all in knots.
   * @typedef {{ point: ServerPoint, nm: number, track: number, over: (tas: number) => number }} LegAhead
   */

  /**
   * The FIS of openAIP's sector around the aircraft: its frequency, MHz,
   * and its name, e.g. "MUENCHEN INFORMATION", "" without.
   * @typedef {{ mhz: number, name: string }} AreaFis
   */

  /**
   * Whether the fuel left at the destination is too little, as the class
   * of its colour, "" where not, see lowFuel.
   * @typedef {"" | "sdc-warn" | "sdc-low"} LowFuel
   */

  // From fine to worst.
  const LOW_FUEL = ["", "sdc-warn", "sdc-low"];

  /**
   * The wind, in knots, dir true and from where, and its parts along a way:
   * head from ahead, below 0 from behind, cross from the right, below 0
   * from the left.
   * @typedef {{ dir: number, kt: number }} Wind
   * @typedef {{ head: number, cross: number }} WindAlong
   */

  /**
   * The wind, by its parts from the north and from the east, and the true
   * airspeed, all in knots, and the fuel flow in gallons an hour: see
   * Tracker.lookAtAir.
   * @typedef {{ north: number, east: number, tas: number, flow: number }} Air
   */

  /**
   * The cruise flown beside the one planned at the aircraft's altitude: its
   * true airspeed, tas, and the one planned, planTas, in knots, and the fuel
   * flow planned, planFlow, in gallons an hour, each planned 0 without, and
   * over, whether it burns much more than that: see Tracker.besidePlan.
   * @typedef {{ tas: number, planTas: number, planFlow: number, over: boolean }} BesidePlan
   */

  /**
   * The way straight to the alternate on a diversion: how far it is, how
   * long, in seconds, and when the aircraft is there, null as in Ahead, the
   * heading to steer, null as in Live, the track, its line, see Line, where
   * the diversion began: how far along the route, and how far from the
   * alternate, in NM, and ata, when the aircraft landed there, null before.
   * @typedef {{ ata: number | null, nm: number, ete: number | null, eta: number | null, heading: { deg: number, mag: boolean } | null, track: { deg: number, mag: boolean }, line: Line, began: { along: number, nm: number } }} StraightTo
   */

  /**
   * How the flight goes on, seen from the side: the aircraft's altitude, ft,
   * see Tracker.lineFrom, and its path from there, see pathOf, null without,
   * both as drawn beside the altitudes planned, see Tracker.byAltimeter; its
   * altitude by the altimeter, altFt, and the one its leg is planned at,
   * legFt, 0 without.
   * @typedef {{ ft: number, path: Corner[] | null, altFt: number, legFt: number }} Line
   */

  /**
   * What the aircraft does: on the ground before its takeoff or after, or in
   * the air.
   * @typedef {"starts" | "landed" | "climbs" | "level" | "down"} Does
   */

  /**
   * What the page shows of the flight as it goes, see Tracker.tick. low is what
   * it warns of the fuel left at the destination, see lookAtFuel. metar is the
   * METAR the pilot needs, which Sender.tick adds, see FieldLooks.metar, null
   * or none for none, endsAtAlternate, whether the pilot log ends at the
   * route's alternate, as after a Direct-To to it, null or none where not,
   * alternate, until the landing, the fuel left at the route's alternate, flown
   * to on from the destination, or, on a diversion, straight from the aircraft,
   * see burnTo and diverts, null as in at, low of it, and to, on a diversion
   * alone, the way there, see StraightTo, trip, how the flight goes on, see
   * Line, and what the aircraft does, null where at isn't known, fis, the FIS
   * where the aircraft flies, see FlightFis, tanks, to change them, ""
   * where not, see TankWatch, sun, the sun where it lands, see SunWatch, and
   * cruise, what it flies beside what is planned, see Tracker.besidePlan.
   * @typedef {{ gs: number, fob: number, flow: number, unlimited: boolean, low: LowFuel, lbsPerGallon: number, wind: Wind, along: WindAlong | null, heading: { deg: number, mag: boolean } | null, routeId: string | null, legIndex: number | null, at: (Ahead | null)[], passed: (number | null)[], alternate?: { fuel: number | null, low: LowFuel, to?: StraightTo } | null, trip?: (Line & { does: Does }) | null, metar?: NearestMETAR | null, endsAtAlternate?: boolean, fis?: AreaFis | null, tanks?: string, sun?: SunThen | null, cruise?: BesidePlan | null }} Live
   */

  /**
   * Follows the flight, each tick: where along the route the aircraft is,
   * with what ground speed and fuel, when it passed each point, and when
   * its engines started, it left the blocks, took off, landed, stood and
   * stopped its engines, see Blocks. read is SimVar.GetSimVarValue, or one
   * for tests.
   */
  class Tracker {
    constructor(read) {
      this.read = read;
      // blocks tells the block times, and starts the route followed anew
      // with them, for the next flight: see restartRoute, but one just
      // flown only at its start or the takeoff, see kept. heldRestarts
      // counts the next flights that took off after a long stand on
      // blocks with the engines running, see Blocks.nextOffBlocks, of
      // which the Sender decides anew which route counts: see
      // Sender.heldTurnaround. left counts those and the ones that took off
      // after a turnaround without an engine start, neither with off blocks
      // of its own to see: see PageState.
      this.heldRestarts = 0;
      this.left = 0;
      // flowNow is the engines' fuel flow as of the last tick, in gallons
      // an hour, and flow that smoothed.
      this.flowNow = 0;
      // unlimited: MSFS's assistance keeps the tanks full, as of the last
      // tick, so that what they lose isn't what the engines burn.
      // UNCONFIRMED in the sim: that the SimVar follows it.
      this.unlimited = false;
      // flowTold: the log on the PC was told in this flight whose fuel
      // flow counts, see fuelNotes.
      this.flowTold = false;
      this.blocks = new Blocks(read, (held, turned) => {
        if (turned) {
          this.left++;
          // One new since the landing is at its first leg already.
          if (!this.holding) {
            this.restartRoute();
            this.heldStart = true;
          }
          return;
        }
        if (!held && this.routeId !== null && this.landedOn === this.routeId) {
          this.kept = true;
          return;
        }
        this.restartRoute();
        this.heldStart = held;
        if (held) {
          this.heldRestarts++;
          this.left++;
        }
      });
      this.reset();
    }

    /** For a new flight. */
    reset() {
      this.blocks.reset();
      this.restartRoute();
      this.flow = null;
      this.flowTold = false;
      // climb is how fast the aircraft climbs, in feet a minute, smoothed
      // as flow.
      /** @type {number} */
      this.climb = 0;
      // gs is the ground speed smoothed as flow, and paced the one, kt, the
      // time to go to the next point, at to, is by, in knots: see paceTo.
      /** @type {number} */
      this.gs = 0;
      /** @type {{ to: string, kt: number }} */
      this.paced = { to: "", kt: 0 };
      // asCruise is the fuel left at the destination, in gallons, were all
      // the way cruise, and asNow were it flown as the aircraft flies now:
      // see ahead and lookAtFuel.
      /** @type {number} */
      this.asCruise = 0;
      /** @type {number} */
      this.asNow = 0;
      // air is the wind, the true airspeed and the fuel flow now, smoothed,
      // null where the sim doesn't say, and made the ground speed they make
      // on the track now, smoothed as gs, null without, see onLeg. cruise
      // is air as last flown level, null before, levelFor for how many
      // seconds it flew level, less those of a climb or a descent, and
      // risen how many feet it climbed since cruise, below 0 descended, at
      // most twice MOVED_FT, so that it soon counts the other way: see
      // lookAtAir. place is where the aircraft was as of the last tick, and
      // paused that it is there still.
      /** @type {Air | null} */
      this.air = null;
      /** @type {number | null} */
      this.made = null;
      /** @type {Air | null} */
      this.cruise = null;
      /** @type {number} */
      this.levelFor = 0;
      /** @type {number} */
      this.risen = 0;
      this.place = "";
      this.paused = false;
      // beside is the cruise flown beside the one planned, as last told, null
      // while it isn't: see besidePlan.
      /** @type {BesidePlan | null} */
      this.beside = null;
      // up and down are how much it climbs and descends, from 0 to 1, net how
      // fast it climbs on balance, in feet a minute, and sunk how much it is
      // down from the cruise, from 0 to 1: see lookAtSlopes. legFt is the
      // altitude the leg flown was planned at as of the last tick, see
      // withFigures. fast and thirst are its true airspeed and its fuel flow
      // in cruise as a share of those planned, slowFor for how many seconds
      // it was slower than in one, and forgets for how many more a climb
      // takes such ones back, see lookAtCruise.
      /** @type {number} */
      this.up = 0;
      /** @type {number} */
      this.down = 0;
      /** @type {number} */
      this.net = 0;
      /** @type {number} */
      this.sunk = 0;
      /** @type {number} */
      this.legFt = Infinity;
      /** @type {number} */
      this.fast = 1;
      /** @type {number} */
      this.thirst = 1;
      /** @type {number} */
      this.slowFor = 0;
      /** @type {number} */
      this.forgets = 0;
      // onward is how the flight goes on by SkyDemon's figures, as last
      // counted, null without: see withFigures.
      /** @type {Line | null} */
      this.onward = null;
      // lineClimbs: its line climbs to the altitude planned, see goalOf, and
      // does what the aircraft does, see doesNow.
      this.lineClimbs = false;
      /** @type {Does} */
      this.does = "level";
    }

    /** The block times of the flight, see Blocks. */
    get times() {
      return this.blocks.times;
    }

    /**
     * Follows a route anew, for a new flight, also as the block times start
     * anew for the next, see Blocks.
     */
    restartRoute() {
      this.routeId = null;
      // points are the points of the route followed, by which another is
      // told to go on as it did: see newRoute.
      /** @type {{ lat: number, lon: number }[]} */
      this.points = [];
      // legIndex is the leg flown, by the point it goes to; holding, that
      // it is the first one until the takeoff: see follow.
      this.legIndex = null;
      this.holding = false;
      // passed holds the sim's UTC when the aircraft passed each point of
      // the route followed, null where it didn't, or wasn't seen to: the
      // start's is the takeoff.
      /** @type {(number | null)[]} */
      this.passed = [];
      // closest holds, by index, the nearest the aircraft came to each
      // point from the end of the leg flown on, since it is flown,
      // { nm, at, zulu }, at where and when: see pastLeg and turnedBack.
      // joining is the later leg the aircraft tracks along, { k, at }, k
      // the point it goes to, at where it began to: see laterLeg. aiming is
      // where the aircraft began to track towards the point after the leg
      // flown's, null while it doesn't: see pastLeg. leftEnd: it was more than
      // OFF_ROUTE_NM from the destination since it flew the route, so that
      // a landing near it is its ATA, not a bounce or a circuit at the
      // start of a round trip: see follow. reached: it tracked along the
      // route, not only crossed it, so that a point is passed beyond it
      // however far off, e.g. deviating around weather, but not on a SID
      // off it, alongFrom where it began to, null while it doesn't: see
      // reach and pastLeg.
      /** @type {{ nm: number, at: { lat: number, lon: number }, zulu: number }[]} */
      this.closest = [];
      this.joining = null;
      /** @type {{ lat: number, lon: number } | null} */
      this.aiming = null;
      this.leftEnd = false;
      this.reached = false;
      /** @type {{ lat: number, lon: number } | null} */
      this.alongFrom = null;
      // untracked: the leg was picked up in the air without a track, when
      // timed points had their time already, of the route before; from is
      // the first leg it may be, after those points: see newRoute.
      this.untracked = false;
      this.timed = 0;
      this.from = 1;
      // heldStart: the next flight, which took off after a long stand on
      // blocks with the engines running, see Blocks.nextOffBlocks, or after
      // a turnaround without an engine start, starts its route at its first
      // leg.
      this.heldStart = false;
      // motion is where the track moved along was taken last, { at,
      // track }: see trackOf.
      this.motion = null;
      // landedOn is the route followed as the aircraft last landed, whose
      // destination's ATA that landing is: see tick.
      this.landedOn = null;
      // kept: the route followed is the one just flown, whose log stays as
      // it was flown though the block times started anew: see endKept.
      this.kept = false;
      // endFuel is what the page warns of the fuel left at the destination,
      // low, and for how many seconds it was worse, less those of a climb,
      // worse, and alternateFuel of that at the alternate, were all the way
      // cruise; endLeft and alternateLeft are those with the climb and the
      // descent too: see lookAtFuel.
      /** @type {{ low: LowFuel, worse: number }} */
      this.endFuel = { low: "", worse: 0 };
      /** @type {{ low: LowFuel, worse: number }} */
      this.alternateFuel = { low: "", worse: 0 };
      /** @type {{ low: LowFuel, worse: number }} */
      this.endLeft = { low: "", worse: 0 };
      /** @type {{ low: LowFuel, worse: number }} */
      this.alternateLeft = { low: "", worse: 0 };
      // diversion: on, whether the aircraft diverts, between which two, ends,
      // and least, the least the way to the one it is taken to fly to was
      // longer by than that to the other, in NM: see diverts; paced is that
      // of the way to the alternate, see paceTo, and began where the aircraft
      // was as it began, along route, by its ID, and its way to the alternate,
      // null before, see straightTo.
      this.diversion = noDiversion("");
      // gps is what the sim's GPS has as its last and next waypoints,
      // { prev, next }, their idents, "" without, as of the last tick;
      // gpsSeen the next one the leg flown was last looked at by, null
      // before: see follow. names are the route's points' names as the
      // avionics have them, see tick, null without.
      /** @type {{ prev: string, next: string }} */
      this.gps = { prev: "", next: "" };
      /** @type {string[] | null} */
      this.names = null;
      /** @type {string | null} */
      this.gpsSeen = null;
      // note says the last change of the leg flown, and why, for the log
      // on the PC, "" before: see noteLeg.
      this.note = "";
    }

    /**
     * Looks at the aircraft: returns { live, times }. live is null before
     * the engines run, else { gs, fob, flow, low, lbsPerGallon, wind,
     * along, heading, routeId, legIndex, at, passed }: the fuel in
     * gallons, low see lookAtFuel, lbsPerGallon the fuel's weight, wind
     * the sim's, along its parts by the way over the ground, whose head
     * the ground speed loses, or, slower than WIND_TRACK_KT, by the nose,
     * null where the sim doesn't say, heading the one to steer on the leg
     * flown with that wind, as magnetic gives it, null without a
     * route or too slow, routeId the route followed, null without, at how
     * far each point from the leg flown on is, and the times and fuel
     * there, see ahead, and passed see restartRoute; no way on, at, along a
     * route just flown, see kept. Times are in seconds. names are the
     * route's points' names as the page and the avionics have them, e.g.
     * VRP01 for a user waypoint, see legsOf, null without: the GPS's
     * waypoints are named so, see namedAs. look, if given, says of the same
     * moment whether the pilot log is by the avionics' flight plan, see
     * PlanLog.look: log is its details then, null without, and what live
     * tells of the way is of that. The route is followed all the same.
     * fields are the elevations of the route's ends, see legsOf.
     * @param {ServerRoute | null} route
     * @param {string[] | null} [names]
     * @param {(now: Parameters<PlanLog["look"]>[3]) => FlownLog | null} [look]
     * @param {Fields} [fields]
     * @returns {{ live: Live | null, times: BlockTimes, log: RouteDetails | null }}
     */
    tick(route, names, look, fields = SEA_LEVEL) {
      const read = this.read;
      const zulu = read("E:ZULU TIME", "seconds");
      const gs = read("GROUND VELOCITY", "knots");
      const onGround = read("SIM ON GROUND", "bool") !== 0;
      const { running, flow, sims } = this.blocks.engines();
      this.flowNow = flow;
      this.fuelNotes(!onGround && running && !(sims > 0));
      this.flow =
        this.flow === null || !running
          ? flow
          : this.flow + FLOW_SMOOTHING * (flow - this.flow);

      const fpm = onGround ? 0 : read("VERTICAL SPEED", "feet per minute");
      this.climb += FLOW_SMOOTHING * (fpm - this.climb);

      const agl = onGround ? 0 : read("PLANE ALT ABOVE GROUND", "feet");
      const took = this.times.takeoff !== null && this.times;
      if (this.blocks.look(zulu, gs, agl, onGround, running)) {
        this.landedOn = this.routeId;
      }
      if (took === this.times && took.takeoff === null) {
        // A hop, see Blocks.takeBack: back at the route's start.
        this.restartRoute();
      }
      // Follow and predict from the same fix. Without one keep the leg
      // and the times passed, but show no estimates from 0°/0°.
      const ac = {
        lat: read("PLANE LATITUDE", "degrees"),
        lon: read("PLANE LONGITUDE", "degrees"),
      };
      const located = onGlobe(ac);
      this.endKept(route, located ? ac : null);
      // The points' times move with the block times.
      const set = this.blocks.clockSet;
      if (set) {
        this.passed = this.passed.map((at) => withClock(at, set));
        this.closest.forEach((c) => (c.zulu = timeOfDay(c.zulu + set)));
      }

      const t = this.times;
      this.gps = {
        prev: gpsIdent(read("GPS WP PREV ID", "string")),
        next: gpsIdent(read("GPS WP NEXT ID", "string")),
      };
      this.names = names || null;
      // Also before the engines run, e.g. in a glider, whose takeoff is
      // the start's ATD as any: see follow.
      const following = !!route && route.points.length >= 2;
      if (following && located) {
        this.follow(route, zulu, onGround, ac);
        this.startTold(route);
      }
      const flown =
        following && look
          ? look({ zulu, onGround, ac: located ? ac : null, set: set || 0 })
          : null;
      const log = flown ? flown.d : null;
      const kept = this.kept && following && this.routeId === route.id;
      if (!running && t.takeoff === null && t.landing === null && !kept) {
        return { live: null, times: t, log };
      }

      const fob = read("FUEL TOTAL QUANTITY", "gallons");
      const wind = simWind(read);
      this.lookAtAir(wind, onGround, ac);
      /** @type {Live} */
      const live = {
        gs,
        fob,
        flow: this.flow,
        unlimited: this.unlimited,
        low: "",
        lbsPerGallon: read("FUEL WEIGHT PER GALLON", "pounds"),
        wind,
        along: windAlong(
          wind,
          gs >= WIND_TRACK_KT
            ? read("GPS GROUND TRUE TRACK", "degrees")
            : read("PLANE HEADING DEGREES TRUE", "degrees"),
        ),
        heading: null,
        routeId: null,
        legIndex: null,
        at: [],
        passed: [],
      };
      // Not before the route was followed where the sim had the aircraft's
      // position, see follow.
      if (following && this.routeId === route.id && this.legIndex !== null) {
        const here = { ac, located, onGround, zulu, kept };
        this.liveWay(live, route, this.legIndex, flown, fields, here);
      }
      return { live, times: t, log };
    }

    /**
     * Times route's start, as follow does for a takeoff near it, where
     * SkyDemonConnect told of the takeoff, see Blocks.tookOff.
     * @param {ServerRoute} route
     */
    startTold(route) {
      const { told, times } = this.blocks;
      const start = route.points[0];
      if (
        told &&
        this.routeId === route.id &&
        this.passed[0] === null &&
        distanceM(told.lat, told.lon, start.lat, start.lon) <= NEAR_START_M
      ) {
        this.passed[0] = times.takeoff;
        // As one timed when the leg was picked, see follow.
        this.timed = (this.timed || 0) + 1;
      }
    }

    /**
     * What live tells of the way ahead on the route followed: the heading,
     * each point's time and fuel, the fuel at its end and the alternate, as
     * tick gives it. flown is the pilot log by the avionics' flight plan,
     * null without, legIndex the leg flown of route, fields the elevations
     * of its ends, and at the moment.
     * @param {Live} live
     * @param {ServerRoute} route
     * @param {number} legIndex
     * @param {FlownLog | null} flown
     * @param {Fields} fields
     * @param {LiveMoment} at
     */
    liveWay(live, route, legIndex, flown, fields, at) {
      const { ac, located, onGround, zulu, kept } = at;
      const { gs, fob, wind } = live;
      const on = flown ? flown.d.route : route;
      const ends = flown ? flown.d.legs : fields;
      const leg = flown ? flown.legIndex : legIndex;
      live.routeId = on.id;
      live.legIndex = leg;
      // To a point ATC vectors the aircraft to, the heading is ATC's.
      const direct = !!flown && flown.direct && located;
      const from = direct ? ac : on.points[leg - 1];
      if (!flown || direct || (flown.d.marks || [])[leg] !== VECTORS_MARK) {
        live.heading = headingFor(
          rhumbLine(from, on.points[leg]).track,
          wind,
          this.read("AIRSPEED TRUE", "knots"),
          from,
        );
      }
      if (located && !kept) {
        live.at = this.ahead(on, zulu, gs, fob, ac, leg, ends);
        live.trip = this.tripOn(on, leg, ends, onGround);
        live.cruise = this.besidePlan(on);
      }
      /** @type {FuelLook} */
      const look = (was, gallons) =>
        this.lookAtFuel(was, gallons, on, live, onGround);
      const final = on.points.length - 1;
      const there = live.at[final];
      const left = there ? there.fuel : null;
      const endFuel =
        left !== null ? Math.min(this.asCruise, this.asNow) : null;
      live.low = worst(look(this.endFuel, endFuel), look(this.endLeft, left));
      const last = route.points.length - 1;
      const end = route.points[last];
      this.liveAlternate(live, route, on, leg, ends, look, at);
      // The destination's ATA is the landing near it on the last leg,
      // which the leg flown never moves past, also as the aircraft lands
      // elsewhere: on this route, not one of the route before, e.g. at
      // the start of a direct route after it.
      if (
        this.legIndex === last &&
        this.landedOn === route.id &&
        !kept &&
        distanceM(ac.lat, ac.lon, end.lat, end.lon) <= NEAR_START_M
      ) {
        this.passed[last] = this.times.landing;
      }
      live.passed = flown ? flown.passed : this.passed.slice();
    }

    /**
     * What live tells of the alternate of on, the route or the avionics'
     * flight plan followed for route: the fuel there, and the way there
     * once the aircraft diverts, see diverts. leg is the leg flown of on,
     * look tells whether the fuel at a point is low, see lookAtFuel.
     * @param {Live} live
     * @param {ServerRoute} route
     * @param {ServerRoute} on
     * @param {number} leg
     * @param {Fields} ends
     * @param {FuelLook} look
     * @param {LiveMoment} at
     */
    liveAlternate(live, route, on, leg, ends, look, at) {
      const { ac, onGround } = at;
      const { fob } = live;
      const last = route.points.length - 1;
      const end = route.points[last];
      const there = live.at[on.points.length - 1];
      const left = there ? there.fuel : null;
      const alternate = alternatePoint(on);
      if (!alternate && alternatePoint(route)) {
        live.endsAtAlternate = true;
      }
      // Not on a SID, which may lead away from the only leg; started anew
      // off the route, the leg flown isn't known.
      const looks = this.reached
        ? this.legIndex === last
        : this.passed[0] === null;
      if (!looks) {
        this.diversion = noDiversion("");
      }
      const here =
        alternate &&
        there &&
        looks &&
        this.diverts(ac, end, alternate, on.points[leg])
          ? ac
          : undefined;
      // Landed at the alternate, it stays the next point, as a destination
      // does, until the flight is summed up.
      const landed = onGround && this.times.landing !== null && !here;
      const fuel =
        alternate && left !== null
          ? (here ? fob : left) - this.burnTo(on, alternate, ends, here)
          : null;
      const alternateFuel =
        alternate && left !== null
          ? (here ? fob : this.asCruise) -
            this.burnTo(on, alternate, undefined, here)
          : null;
      const low = worst(
        look(this.alternateFuel, alternateFuel),
        look(this.alternateLeft, fuel),
      );
      live.alternate = null;
      if (alternate && there && !landed) {
        live.alternate = { fuel, low };
        if (here) {
          const to = this.straightTo(on, alternate, ends, ac, live);
          to.ata =
            onGround && to.nm * METERS_PER_NM <= NEAR_START_M
              ? this.times.landing
              : null;
          live.alternate.to = to;
        }
      }
    }

    /**
     * Tells the log on the PC, see keepNotes, that MSFS's unlimited fuel is
     * on, or off again, and, once a flight, with noFlow, flying with an
     * engine running of which the sim has no fuel flow, whether the
     * aircraft's own is taken, see Blocks.engines.
     * @param {boolean} noFlow
     */
    fuelNotes(noFlow) {
      const note = (/** @type {string} */ text) => {
        console.log("[SkyDemonConnect] " + text);
        keepNotes([text], false);
      };
      const on = this.read("UNLIMITED FUEL", "bool") > 0;
      if (on !== this.unlimited) {
        this.unlimited = on;
        note("fuel: MSFS's unlimited fuel is " + (on ? "on" : "off"));
      }
      if (noFlow && !this.flowTold) {
        this.flowTold = true;
        note(
          "fuel: MSFS says no fuel flow with the engine running" +
            (this.flowNow > 0
              ? ", the aircraft's own is taken: " +
                this.flowNow.toFixed(1) +
                " gal/h"
              : ""),
        );
      }
    }

    /**
     * What the page warns of the fuel estimated to be left at the
     * destination of route or its alternate, gallons, null for none, see
     * lowFuel, by was, which keeps it: more once that was so for LOW_FUEL_S
     * seconds, which a climb counts back, as its fuel flow and ground
     * speed, taken for all the way ahead, make it far too little; less only
     * once it is so by LOW_FUEL_CLEAR_MIN too. The page shows the worse of
     * two, see tick: one by asCruise, as the figures of the climb and the
     * descent are not to make it warn later, and one by the fuel shown. At
     * the destination the first goes by asNow too, as an aircraft slower
     * than planned is told so before its cruise is known. Nothing on the
     * ground, nor with unlimited fuel. Started over by a climb, it would
     * never be told in waves or flown by hand; paused, it would be in a
     * climb in steps, too short for the flow and the speed to settle.
     * @param {{ low: LowFuel, worse: number }} was
     * @param {number | null} gallons
     * @param {ServerRoute} route
     * @param {Live} live
     * @param {boolean} onGround
     */
    lookAtFuel(was, gallons, route, live, onGround) {
      const never = onGround || this.unlimited;
      if (never) {
        was.low = "";
      }
      if (never || gallons === null) {
        was.worse = 0;
        return was.low;
      }
      const left = fuelIn(gallons, shownUnit(route), live.lbsPerGallon);
      const worse = (a, b) => LOW_FUEL.indexOf(a) > LOW_FUEL.indexOf(b);
      const now = lowFuel(left, route);
      const clear = lowFuel(left, route, LOW_FUEL_CLEAR_MIN);
      const step = this.climb < CLIMB_FPM ? 1 : -1;
      was.worse = worse(now, was.low) ? Math.max(0, was.worse + step) : 0;
      if (was.worse >= LOW_FUEL_S) {
        was.low = now;
        was.worse = 0;
      } else if (worse(was.low, clear)) {
        was.low = clear;
      }
      return was.low;
    }

    /**
     * Finds the leg flown, noting the points it moved past at zulu. A
     * route new to it on the ground, as the next flight takes off, or
     * before the aircraft was seen flying, e.g. in the air as a flight
     * starts, starts at its first leg, and stays there until the takeoff,
     * wherever the aircraft taxis, e.g. near the last leg of a round trip;
     * one new to it in the air, or flown without a takeoff seen, by the
     * GPS's next waypoint, see pick, else at its nearest leg, see
     * nearestLeg. From there on it goes one leg after the other, at most
     * one a tick, see pastLeg, so that a route that comes back near one of
     * its earlier legs, e.g. a figure of eight, goes on along the route;
     * or, off the leg flown or turned back on it, see turnedBack, to a
     * later leg it joins, see laterLeg; or to the leg to the GPS's next
     * waypoint as that changes to a later point of the route ahead, see
     * gpsPoints; or, landed near the destination once it left it, e.g.
     * after a STAR and an approach off the route, to the last leg. It
     * never goes back, nor does a route saved again in the air, see
     * newRoute.
     * A point is timed when the aircraft came nearest to it, if within
     * NEAR_NM, else not, as not flown: one left out by a direct-to, or the
     * start but for a takeoff near it. Where the sim has no position,
     * e.g. 0°/0° as the flight starts, nothing changes.
     * @param {ServerRoute} route
     */
    follow(route, zulu, onGround, ac) {
      const pts = route.points;
      if (this.routeId !== route.id) {
        this.newRoute(route, onGround, ac);
      }
      this.heldStart = false;
      if (this.kept) {
        return;
      }

      const track = this.trackOf(ac);
      if (this.holding) {
        this.legIndex = 1;
        if (onGround || !this.blocks.flown) {
          return;
        }
        this.holding = false;
        // The GPS's next waypoint as the aircraft took off counts as seen:
        // only a change of it moves the leg flown on.
        this.gpsSeen = this.gps.next;
        const since = this.blocks.airborneSince;
        if (since !== null) {
          const start = pts[0];
          this.passed[0] =
            distanceM(ac.lat, ac.lon, start.lat, start.lon) <= NEAR_START_M
              ? since
              : null;
          this.noteLeg(route, 1, "took off", 0);
        } else {
          // Flown without a takeoff seen, e.g. started in the air: the leg
          // picked where it flies.
          this.legIndex = null;
        }
      }
      // Picked without a track, as the aircraft hadn't moved yet: again
      // once it has one, unless it passed a point since.
      if (
        this.legIndex === null ||
        (this.untracked &&
          Number.isFinite(track) &&
          this.passed.filter((t) => t !== null).length === this.timed)
      ) {
        this.pick(route, ac, track);
        // Those from it on are ahead, also a destination the route before
        // was past.
        const leg = this.legIndex;
        this.passed = this.passed.map((t, k) => (k < leg ? t : null));
        this.timed = this.passed.filter((t) => t !== null).length;
      }
      const i = this.legIndex;
      for (let k = i; k < pts.length; k++) {
        const nm = rhumbLine(ac, pts[k]).nm;
        if (!this.closest[k] || nm < this.closest[k].nm) {
          this.closest[k] = { nm, at: ac, zulu };
        }
      }
      const last = pts.length - 1;
      const end = pts[last];
      if (
        !onGround &&
        distanceM(ac.lat, ac.lon, end.lat, end.lon) >
          OFF_ROUTE_NM * METERS_PER_NM
      ) {
        this.leftEnd = true;
      }
      if (!this.reached) {
        this.reach(route, ac, track);
      }

      // The GPS's next waypoint changed to a later point of the route:
      // on the leg to it, as the avionics fly it, once it is ahead of the
      // aircraft, see gpsPoints. Not to one before the leg flown, e.g. a
      // STAR's or a missed approach's fix named as an earlier point, nor
      // while it stays the same, e.g. not sequenced.
      const next = this.gps.next;
      if (next !== this.gpsSeen) {
        const k = gpsPoints(route, this.names, this.gps, i, ac)[0];
        if (k === undefined || k === i) {
          this.gpsSeen = next;
        } else if (this.gpsTakes(route, k, i, ac, track)) {
          this.gpsSeen = next;
          this.onTo(route, k, "by the GPS's next waypoint");
          return;
        }
      }

      // Landed near the destination, off the route, e.g. after a STAR
      // and an approach the route hasn't: its ATA is the landing. Not
      // before the aircraft left it, e.g. at the start of a round trip.
      if (
        onGround &&
        i < last &&
        this.leftEnd &&
        this.landedOn === route.id &&
        this.times.landing !== null &&
        distanceM(ac.lat, ac.lon, end.lat, end.lon) <= NEAR_START_M
      ) {
        this.onTo(route, last, "landed near it");
        return;
      }

      if (toLeg(ac, pts[i - 1], pts[i]).nm > NEAR_NM || this.turnedBack(ac)) {
        const later = laterLeg(route, ac, i, track);
        if (later === null || !this.joining || this.joining.k !== later) {
          this.joining = later === null ? null : { k: later, at: ac };
        } else if (rhumbLine(this.joining.at, ac).nm >= AWAY_NM) {
          this.onTo(route, later, "joined it");
          return;
        }
      } else {
        this.joining = null;
      }
      // Tracking towards the point after the leg flown's, e.g. after a
      // Direct-To to it, see pastLeg: its track passes within
      // OFF_ROUTE_NM of it, ahead.
      if (i < last && aimsAt(ac, track, pts[i + 1])) {
        this.aiming = this.aiming || ac;
      } else {
        this.aiming = null;
      }
      const far =
        this.reached ||
        (!!this.aiming && rhumbLine(this.aiming, ac).nm >= AWAY_NM);
      if (i < last && pastLeg(ac, route, i, this.closest[i], far)) {
        this.onTo(route, i + 1, "passed");
      }
    }

    /**
     * Starts to follow route, new to it, see follow. In the air, where all
     * its points are the route's before, e.g. saved again with another
     * altitude, it goes on as that did, also on the leg flown where only
     * points after that one changed, unless the aircraft turned back on it,
     * see turnedBack; else the points both start with that the aircraft
     * passed stay passed, with their times.
     * @param {ServerRoute} route
     */
    newRoute(route, onGround, ac) {
      const pts = route.points;
      const holding = onGround || this.heldStart || !this.blocks.flown;
      const before = holding || this.holding ? [] : this.points;
      // same is how many points both start with.
      let same = 0;
      while (
        same < Math.min(before.length, pts.length) &&
        before[same].lat === pts[same].lat &&
        before[same].lon === pts[same].lon
      ) {
        same++;
      }
      this.routeId = route.id;
      if (same === pts.length && same === before.length) {
        return;
      }
      const passed = this.passed;
      this.points = pts;
      this.passed = pts.map((_, k) => (k < same ? passed[k] : null));
      // What tells of the points that changed starts over.
      this.joining = null;
      this.aiming = null;
      this.leftEnd = false;
      this.gpsSeen = null;
      if (
        this.legIndex !== null &&
        this.legIndex < same &&
        !this.turnedBack(ac)
      ) {
        this.closest = this.closest.slice(0, same);
        return;
      }
      this.from = Math.max(
        1,
        Math.min(this.legIndex || 1, same, pts.length - 1),
      );
      this.legIndex = null;
      this.closest = [];
      this.reached = false;
      this.alongFrom = null;
      this.untracked = false;
      this.kept = false;
      this.holding = holding;
      if (holding) {
        this.note =
          "on the first leg, to " +
          pointName(route, this.names, 1) +
          ", until the takeoff";
      }
    }

    /**
     * Whether the aircraft at ac is more than AWAY_NM farther from the point
     * of the leg flown than it was, e.g. turned back short of the
     * destination: farther than an orbit takes it.
     */
    turnedBack(ac) {
      const near = this.closest[this.legIndex];
      const point = this.points[this.legIndex];
      return !!near && rhumbLine(ac, point).nm > near.nm + AWAY_NM;
    }

    /**
     * Ends the log of the route just flown, kept as the engines started
     * again, see kept, route being the one to follow, null without, and ac
     * where the aircraft is, null where not known: once it stands at the
     * route's start, to fly it again, or flies, the route then followed
     * from its first leg on.
     * @param {ServerRoute | null} route
     * @param {{ lat: number, lon: number } | null} ac
     */
    endKept(route, ac) {
      if (!this.kept) {
        return;
      }
      const again = !!route && route.id === this.routeId;
      const start = again ? route.points[0] : null;
      const flies = this.blocks.flown;
      if (
        flies ||
        (ac &&
          start &&
          distanceM(ac.lat, ac.lon, start.lat, start.lon) <= NEAR_START_M)
      ) {
        this.restartRoute();
        this.heldStart = flies && again;
      }
    }

    /**
     * Picks the leg flown in the air at ac, with the aircraft's true
     * track: the leg to the GPS's next waypoint where it is a point of
     * the route ahead of the aircraft, see gpsPoints, the one nearest
     * along the route to the nearest leg where it is named twice, else
     * the nearest, see nearestLeg; none before leg from.
     * @param {ServerRoute} route
     */
    pick(route, ac, track) {
      const pts = route.points;
      const from = this.from;
      const i = Math.max(from, nearestLeg(route, ac, track));
      const byGps = gpsPoints(route, this.names, this.gps, from, ac).filter(
        (k) => this.gpsTakes(route, k, i, ac, track),
      );
      if (byGps.length > 0) {
        const k = byGps.reduce((a, b) =>
          Math.abs(b - i) < Math.abs(a - i) ? b : a,
        );
        this.gpsSeen = this.gps.next;
        this.legIndex = k;
        this.untracked = false;
        const why = "picked anew in the air by the GPS's next waypoint";
        this.noteLeg(route, k, why, k);
        return;
      }
      this.legIndex = i;
      this.untracked = !Number.isFinite(track);
      const off = Math.min(
        ...pts.slice(1).map((p, j) => toLeg(ac, pts[j], p).nm),
      );
      const where =
        off > OFF_ROUTE_NM
          ? off.toFixed(1) +
            " NM off the route, so the " +
            (from > 1 ? "leg after the last point passed" : "first leg") +
            " until the aircraft reaches the route"
          : toLeg(ac, pts[i - 1], pts[i]).nm.toFixed(1) + " NM off it";
      const onTrack = Number.isFinite(track)
        ? "track " + Math.round(track) + "° true"
        : "no track yet";
      this.noteLeg(
        route,
        i,
        "picked anew in the air, " + where + ", " + onTrack,
        i,
      );
    }

    /**
     * Notes whether the aircraft at ac, on its true track, has reached
     * route: tracked along the leg flown or a later one, within NEAR_NM
     * and TRACK_DEG of it, for AWAY_NM, more than OFF_ROUTE_NM from the
     * start, not only crossed it, e.g. on a SID: see reached.
     * @param {ServerRoute} route
     */
    reach(route, ac, track) {
      const pts = route.points;
      const i = this.legIndex;
      const on =
        Number.isFinite(track) &&
        distanceM(ac.lat, ac.lon, pts[0].lat, pts[0].lon) >
          OFF_ROUTE_NM * METERS_PER_NM &&
        pts.slice(i).some((p, j) => fliesAlong(ac, track, pts[i + j - 1], p));
      if (!on) {
        this.alongFrom = null;
      } else if (!this.alongFrom) {
        this.alongFrom = ac;
      } else if (rhumbLine(this.alongFrom, ac).nm >= AWAY_NM) {
        this.reached = true;
      }
    }

    /**
     * Whether the leg flown goes to point k of route, the GPS's next
     * waypoint, see gpsPoints, from leg i, the aircraft at ac on its true
     * track: k ahead, see ahead; and, where the GPS's last waypoint isn't
     * the point before k, as it names no point of the route or none,
     * e.g. after a Direct-To, k the point of leg i or the next, or its leg
     * within OFF_ROUTE_NM, so that a plan of the departure and the
     * destination alone isn't the leg to the destination far from it.
     * @param {ServerRoute} route
     */
    gpsTakes(route, k, i, ac, track) {
      const pts = route.points;
      return (
        ahead(ac, track, pts[k]) &&
        (namedAs(route, this.names, k - 1, this.gps.prev) ||
          k <= i + 1 ||
          toLeg(ac, pts[k - 1], pts[k]).nm <= OFF_ROUTE_NM)
      );
    }

    /**
     * Goes on to leg k of route, why, timing the points from the leg
     * flown's to the one before k as the aircraft came near them, see
     * follow: those it didn't, left out, keep none.
     * @param {ServerRoute} route
     */
    onTo(route, k, why) {
      const from = this.legIndex;
      for (let j = from; j < k; j++) {
        const near = this.closest[j];
        this.passed[j] = near && near.nm <= NEAR_NM ? near.zulu : null;
      }
      this.legIndex = k;
      this.noteLeg(route, k, why, from);
      this.closest = [];
      this.joining = null;
      this.aiming = null;
    }

    /**
     * Notes, for the log on the PC, that the leg flown is the one to point
     * k of route, why, with the points from from before it as timed, or how
     * far off the aircraft was at the nearest until then, at most LEG_NOTE_MAX
     * characters, e.g. "on the leg to OSMOX (passed LOMED at 08:02Z)".
     * @param {ServerRoute} route
     */
    noteLeg(route, k, why, from) {
      const points = [];
      for (let j = from; j < k; j++) {
        const t = this.passed[j];
        const near = this.closest[j];
        const off = near ? " at " + near.nm.toFixed(1) + " NM" : "";
        points.push(
          pointName(route, this.names, j) +
            (t !== null ? " at " + zuluText(t) : " untimed" + off),
        );
      }
      let said = why;
      if (why === "passed") {
        said += " " + points.join(", ");
      } else if (points.length > 0) {
        said += "; " + points.join(", ");
      }
      this.note = (
        "on the leg to " +
        pointName(route, this.names, k) +
        " (" +
        said +
        ")"
      ).slice(0, LEG_NOTE_MAX);
    }

    /**
     * The aircraft's true track at ac: the sim's, else the one it moved
     * along over the last MOTION_NM, NaN before.
     */
    trackOf(ac) {
      const sim = this.read("GPS GROUND TRUE TRACK", "degrees");
      const moved = this.motion ? rhumbLine(this.motion.at, ac) : null;
      if (!moved) {
        this.motion = { at: ac, track: NaN };
      } else if (moved.nm >= MOTION_NM) {
        this.motion = { at: ac, track: moved.track };
      }
      return Number.isFinite(sim) ? sim : this.motion.track;
    }

    /**
     * Takes the wind, the true airspeed and the fuel flow now, smoothed,
     * for the times and the fuel ahead, and, for those all in cruise, as the
     * cruise's once the aircraft flew level for LEVEL_S seconds, which a
     * climb or a descent counts back and a pause, still at the same ac,
     * leaves as they are. While it gains speed after a climb, they aren't
     * yet. The cruise's stay until it lands: see cruiseTo.
     * @param {Wind} wind
     * @param {boolean} onGround
     * @param {{ lat: number, lon: number }} ac
     */
    lookAtAir(wind, onGround, ac) {
      const from = windAlong(wind, 0);
      const tas = this.read("AIRSPEED TRUE", "knots");
      if (!from || !(tas >= MIN_LIVE_KT)) {
        this.air = null;
      } else {
        const now = {
          north: from.head,
          east: from.cross,
          tas,
          flow: this.flow,
        };
        const was = this.air || now;
        const smoothed = (/** @type {keyof Air} */ k) =>
          was[k] + AIR_SMOOTHING * (now[k] - was[k]);
        this.air = {
          north: smoothed("north"),
          east: smoothed("east"),
          tas: smoothed("tas"),
          flow: smoothed("flow"),
        };
      }
      const track = this.read("GPS GROUND TRUE TRACK", "degrees");
      const made = speedOver(this.air, track);
      this.made =
        made === null || this.made === null
          ? made
          : this.made + FLOW_SMOOTHING * (made - this.made);

      const place = ac.lat + "," + ac.lon;
      const first = this.place === "";
      this.paused = place === this.place;
      this.place = place;
      if (onGround) {
        this.levelFor = 0;
        this.risen = 0;
        this.cruise = null;
        this.up = 1;
        this.down = 0;
        this.net = CLIMB_FPM;
        this.sunk = 0;
        this.fast = 1;
        this.thirst = 1;
        this.slowFor = 0;
        this.forgets = 0;
        return;
      }
      if (this.paused) {
        return;
      }
      this.lookAtSlopes(tas, first);
      const risen = this.risen + this.climb / 60;
      this.risen = Math.max(-2 * MOVED_FT, Math.min(2 * MOVED_FT, risen));
      const step = Math.abs(this.climb) < CLIMB_FPM ? 1 : -1;
      this.levelFor = Math.max(0, Math.min(LEVEL_S, this.levelFor + step));
      const { air, cruise } = this;
      if (this.levelFor < LEVEL_S || !air) {
        return;
      }
      // Faster than before on the same level, it is the way on already.
      const faster = !!cruise && this.risen < MOVED_FT && air.tas > cruise.tas;
      if (faster || tas <= GAINS_SPEED * air.tas) {
        this.cruise = air;
        this.risen = 0;
      }
    }

    /**
     * Follows how much the aircraft climbs and descends, up and down: a climb
     * or a descent counts within RISES_S seconds or so, level flight after it
     * over FALLS_S. The speed it gains counts as the height it could have
     * gained instead, as after a climb it isn't in cruise before it has its
     * airspeed, tas now. Flown by hand, up and down, it does some of both all
     * the time, but climbs little on balance: net is over FALLS_S. sunk is by
     * the height it lost since the cruise, 1 from MOVED_FT on, and goes over
     * FALLS_S too once it is in cruise there, so that nothing jumps. Where
     * the page starts in the air, first, it is all by the climb or the
     * descent now.
     * @param {number} tas
     * @param {boolean} first
     */
    lookAtSlopes(tas, first) {
      if (first) {
        this.net = this.read("VERTICAL SPEED", "feet per minute");
        this.up = climbShare(this.net);
        this.down = climbShare(-this.net);
        return;
      }
      const { air } = this;
      const height = air
        ? GAINED_FT * air.tas * AIR_SMOOTHING * Math.max(0, tas - air.tas)
        : 0;
      const follow = (/** @type {number} */ was, /** @type {number} */ fpm) => {
        const now = climbShare(fpm);
        return was + (now - was) / (now > was ? RISES_S : FALLS_S);
      };
      this.up = follow(this.up, this.climb + height);
      this.down = follow(this.down, -this.climb);
      this.net += (this.climb - this.net) / FALLS_S;
      const sunk = Math.min(1, -this.risen / MOVED_FT);
      this.sunk = Math.max(0, sunk, this.sunk - this.sunk / FALLS_S);
    }

    /**
     * Follows what the aircraft's cruise is of the one planned for route at
     * ft, where it is, fast and thirst: the less so the more it climbs or
     * descends, moves, from 0 to 1, and not in a pause. An airspeed below
     * SLOW of the one planned counts only after LEVEL_S seconds, by net, also
     * in waves, as half of the way ahead is by fast there. Climbed on by
     * MOVED_FT from it, also within LEVEL_S seconds of flying faster, it was
     * no cruise, e.g. orbits, and the ones planned count again, within
     * RISES_S or so. The fuel flow is the lesser of the smoothed one and the
     * one now, as the former has the climb's for a while after it.
     * @param {ServerRoute} route
     * @param {number} ft
     * @param {number} moves
     */
    lookAtCruise(route, ft, moves) {
      const { tas, flow } = this.plannedCruise(route, ft);
      const { air } = this;
      if (this.paused || !air || !(tas > 0 && flow > 0)) {
        return;
      }
      const slow = air.tas < SLOW * tas;
      const climbs = climbShare(this.net) > 0.5;
      const climbed = climbs && this.risen >= MOVED_FT;
      if (climbed && this.forgets > 0) {
        this.fast += (1 - this.fast) / RISES_S;
        this.thirst += (1 - this.thirst) / RISES_S;
      }
      if (climbed || !slow) {
        this.forgets = Math.max(0, this.forgets - 1);
      }
      this.slowFor = slow && !climbs ? this.slowFor + 1 : 0;
      this.forgets = this.slowFor >= LEVEL_S ? LEVEL_S : this.forgets;
      if (!slow || this.slowFor >= LEVEL_S) {
        const off = slow ? climbShare(Math.abs(this.net)) : moves;
        const share = (1 - off) / FALLS_S;
        this.fast += share * (air.tas / tas - this.fast);
        const burn = Math.min(this.flow, air.flow);
        this.thirst += share * (burn / flow - this.thirst);
      }
    }

    /**
     * What a leg after the one flown is counted by where all is cruise, see
     * inCruise, of the true airspeed and the fuel flow planned for it, 0
     * without: the cruise's as last flown level, see lookAtAir, not a
     * climb's or a circuit's, before that the ones planned. Climbed on from
     * a level flight at less than SLOW of the airspeed planned, e.g. below
     * an airspace or in orbits, the ones planned too, as that was no cruise;
     * descended from the cruise, an airspeed no higher than now, as a fast
     * aircraft stays slower. Once the page warns of too little fuel, see
     * lookAtFuel, no planned airspeed takes the place of a slower one flown,
     * else that fuel would be enough again.
     * @param {{ tas: number, flow: number }} planned
     */
    cruiseTo(planned) {
      const { air, cruise, risen } = this;
      const { tas, flow } = this.heldCruise(planned) || planned;
      const warned = this.endFuel.low !== "";
      const atMost = risen <= -MOVED_FT || (warned && !cruise);
      return { tas: air && atMost ? Math.min(tas, air.tas) : tas, flow };
    }

    /**
     * The cruise as last flown level, null where the one planned counts, see
     * cruiseTo.
     * @param {{ tas: number, flow: number }} planned
     */
    heldCruise(planned) {
      const { cruise, risen } = this;
      const counts =
        this.endFuel.low !== "" ||
        risen < MOVED_FT ||
        (!!cruise && cruise.tas >= SLOW * planned.tas);
      return counts ? cruise : null;
    }

    /**
     * The true airspeed and the fuel flow planned for route at a level, each
     * 0 without.
     * @param {ServerRoute} route
     * @param {number} levelFt
     */
    plannedCruise(route, levelFt) {
      const perf = route.performance;
      const plan = cruiseAt(perf, levelFt);
      return {
        tas: trueAirspeed(perf, plan, levelFt),
        flow: plan ? this.gallons(plan.burn, route) : 0,
      };
    }

    /**
     * The cruise flown beside the one route plans at this altitude, once the
     * aircraft flew level for LEVEL_S seconds, see lookAtAir, until it climbs
     * or goes down for BESIDE_S of them: null before, or without a plan. It
     * burns much more from OVER_PLAN of the flow planned on, until less than
     * OVER_CLEAR of that.
     * @param {ServerRoute} route
     */
    besidePlan(route) {
      const { air, beside } = this;
      const least = beside ? LEVEL_S - BESIDE_S : LEVEL_S;
      const { tas, flow } = this.plannedCruise(route, this.altitude());
      const known = !!air && this.levelFor >= least && (tas > 0 || flow > 0);
      const over = beside && beside.over ? OVER_CLEAR : OVER_PLAN;
      this.beside = known
        ? {
            tas: air.tas,
            planTas: tas,
            planFlow: flow,
            over: flow > 0 && air.flow > over * flow,
          }
        : null;
      return this.beside;
    }

    /**
     * The ground speeds along a true track by the true airspeed, see
     * speedsOver: without the aircraft's, always the one now.
     * @param {number} track
     */
    speedsOn(track) {
      const over = speedsOver(this.air, track);
      return (/** @type {number} */ tas) => (over && over(tas)) || this.gs;
    }

    /**
     * Whether the aircraft at ac diverts to the alternate from end, the
     * destination: once the way to it, less that to end, fell by DIVERTED_NM,
     * until it rose as much, or the aircraft flies to end, or to next, the
     * next point of the pilot log, e.g. an approach's on the alternate's side:
     * tracks towards it, nearer to it than to the alternate, where a circuit
     * may lead that way too. On the way straight to end it never falls, and
     * too little in a circuit or a go-around. In a hold, on a long downwind
     * or around weather towards the alternate it may, so the destination's
     * fuel is told and warned of all the same. next may be the alternate, put
     * into the avionics' flight plan, which may have it a little nearer than
     * SkyDemon: that isn't on the way to end.
     * @param {{ lat: number, lon: number }} ac
     * @param {ServerPoint} end
     * @param {ServerPoint} alternate
     * @param {ServerPoint} next
     */
    diverts(ac, end, alternate, next) {
      const ends = [end.lat, end.lon, alternate.lat, alternate.lon].join();
      if (ends !== this.diversion.ends) {
        this.diversion = noDiversion(ends);
      }
      const d = this.diversion;
      const { nm } = rhumbLine(ac, alternate);
      const less = rhumbLine(ac, end).nm - nm;
      const track = this.trackOf(ac);
      const flownTo = [end, next].some((point) => {
        const to = rhumbLine(ac, point);
        return (
          to.nm < nm &&
          degreesApart(to.track, track) <= TRACK_DEG &&
          distanceM(point.lat, point.lon, alternate.lat, alternate.lon) >
            AERODROME_MATCH_M
        );
      });
      if (flownTo) {
        d.on = false;
        d.began = null;
        d.least = less;
        return false;
      }
      const nearer = less * (d.on ? -1 : 1);
      d.least = Math.min(d.least, nearer);
      if (nearer >= d.least + DIVERTED_NM) {
        d.on = !d.on;
        d.began = null;
        d.least = -nearer;
      }
      return d.on;
    }

    /**
     * The way on from route's destination to its alternate, nm on a true
     * track, over its ground speeds, see speedsOn, and way, what of it is
     * cruise, see wayOn: with fields, the elevations of the route's ends,
     * with the climb to its altitude and the descent. On a diversion, see
     * diverts, it is from ac, where the aircraft is, instead, with fields
     * from its altitude now. lineOver is how that goes on then, see Line, at
     * a ground speed, kt.
     * @param {ServerRoute} route
     * @param {ServerPoint} alternate
     * @param {Fields} [fields]
     * @param {{ lat: number, lon: number }} [ac]
     */
    wayTo(route, alternate, fields, ac) {
      const end = route.points[route.points.length - 1];
      const { nm, track } = rhumbLine(ac || end, alternate);
      const over = this.speedsOn(track);
      const { performance: perf } = route;
      const planFt = alternate.levelFt || 0;
      const altFt = ac && fields ? this.altitude() : NaN;
      if (!fields || !Number.isFinite(altFt)) {
        const way = fields
          ? wayOn(perf, { nm, levelFt: planFt, over }, fields.toFt)
          : { nm, levelFt: planFt, sec: 0, fuel: 0, changes: [] };
        const line = { ft: NaN, path: null, altFt: NaN, legFt: 0 };
        return { nm, track, over, way, lineOver: () => line };
      }
      const downFt = fields.toFt + CLEAR_FT;
      const by = this.byAltimeter([alternate], [planFt], altFt, downFt);
      const [levelFt] = by.levels;
      const to = (/** @type {number} */ ft) =>
        wayOn(perf, { nm, levelFt: ft, over }, fields.toFt, altFt);
      const goalFt = this.goalOf(altFt, levelFt);
      const lineOver = (/** @type {number | null} */ kt) => {
        const { nm: level, changes } = to(goalFt);
        const path =
          kt !== null && changes.length > 0
            ? pathOf(
                slopesOf(perf),
                changes,
                [nm],
                [(level / kt) * 3600],
                altFt,
              )
            : null;
        return this.lineFrom(altFt, goalFt, planFt, path, by.drawn);
      };
      return {
        nm,
        track,
        over,
        way: to(this.heldAt(altFt, levelFt)),
        lineOver,
      };
    }

    /**
     * The way straight from ac, where the aircraft of live is, to the
     * alternate of route, on a diversion, see StraightTo: its cruise is by
     * the pace of any next point, see paceTo, but the more the aircraft
     * climbs, the more by the cruise planned there, see lookAtCruise.
     * @param {ServerRoute} route
     * @param {ServerPoint} alternate
     * @param {Fields} fields
     * @param {{ lat: number, lon: number }} ac
     * @param {Live} live
     * @returns {StraightTo}
     */
    straightTo(route, alternate, fields, ac, live) {
      const to = this.wayTo(route, alternate, fields, ac);
      const { nm, track, over, way, lineOver } = to;
      let kt = this.paceTo(alternate, { nm, track }, this.diversion.paced);
      if (way.sec > 0) {
        const planned = this.plannedCruise(route, way.levelFt);
        kt += this.up * (over(planned.tas * this.fast) - kt);
      }
      const ete =
        live.gs >= MIN_LIVE_KT ? (way.nm / kt) * 3600 + way.sec : null;
      const zulu = this.read("E:ZULU TIME", "seconds");
      const d = this.diversion;
      if (!d.began || d.began.id !== route.id) {
        const end = live.at[live.at.length - 1];
        // Not before the last point passed: it is told only once the way back
        // to the destination has grown.
        const nms = route.points
          .slice(1)
          .map((p, i) => rhumbLine(route.points[i], p).nm);
        const sum = (/** @type {number[]} */ of) =>
          of.reduce((all, way) => all + way, 0);
        const passed = sum(nms.slice(0, Math.max(0, (live.legIndex || 1) - 1)));
        const along = Math.max(passed, sum(nms) - (end ? end.nm : 0));
        d.began = { id: route.id, along, nm };
      }
      return {
        ata: null,
        nm,
        line: lineOver(ete === null ? null : kt),
        began: { along: d.began.along, nm: d.began.nm },
        ete,
        eta: ete === null ? null : (zulu + ete) % SECONDS_PER_DAY,
        heading: headingFor(
          track,
          live.wind,
          this.read("AIRSPEED TRUE", "knots"),
          ac,
        ),
        track: magnetic(track, ac.lat, ac.lon),
      };
    }

    /**
     * The fuel burnt on from route's destination to its alternate, in
     * gallons, in the wind now, see wayTo: in its climb and descent, and in
     * the cruise as last flown level or as planned there, whichever takes
     * more, without both as the aircraft flies now. By the fuel flow of the
     * way down to the destination, or of a slow level flight before it, more
     * would seem to be left there just as the pilot decides whether to
     * divert.
     * @param {ServerRoute} route
     * @param {ServerPoint} alternate
     * @param {Fields} [fields]
     * @param {{ lat: number, lon: number }} [ac]
     */
    burnTo(route, alternate, fields, ac) {
      if (this.unlimited) {
        return 0;
      }
      const { over, way } = this.wayTo(route, alternate, fields, ac);
      const burnt = (/** @type {{ tas: number, flow: number }} */ by) =>
        (by.flow * way.nm) / over(by.tas);
      const planned = this.plannedCruise(route, way.levelFt);
      const held = this.heldCruise(planned);
      const most = Math.max(burnt(planned), held ? burnt(held) : 0);
      const cruise = most || burnt({ tas: 0, flow: this.flow || 0 });
      return cruise + this.gallons(way.fuel, route);
    }

    /**
     * The aircraft's altitude by the altimeter, so that a pilot on the level
     * planned is on it, also in warm or cold air. UNCONFIRMED in the sim: that
     * the calibrated one is that of the sim's pressure whatever is set, so its
     * true altitude counts where the two are far apart.
     */
    altitude() {
      const ft = this.read("PLANE ALTITUDE", "feet");
      const by = this.read("INDICATED ALTITUDE CALIBRATED", "feet");
      const known = Number.isFinite(by) && by !== 0;
      return known && Math.abs(by - ft) <= ALTIMETER_OFF_FT ? by : ft;
    }

    /**
     * The levels the legs to points are planned at, planned, by the altimeter,
     * the aircraft at ft by it: a flight level is flown on standard pressure,
     * the altitudes and finalFt, where the descent ends, aren't. drawn is how
     * an altitude by the altimeter is drawn beside the levels planned: the
     * nearer to the lowest flight level, the more as on standard pressure.
     * @param {ServerPoint[]} points
     * @param {number[]} planned
     * @param {number} ft
     * @param {number} finalFt
     */
    byAltimeter(points, planned, ft, finalFt) {
      const standard = this.read("PRESSURE ALTITUDE", "feet");
      const known = Number.isFinite(standard) && standard !== 0;
      const off = known ? standard - ft : 0;
      let last = points.find((p) => p.levelFt > 0);
      const high = points.map((p) => {
        last = p.levelFt > 0 ? p : last;
        return !!last && !!last.flightLevel;
      });
      const levels = planned.map((level, i) => (high[i] ? level - off : level));
      const of = (/** @type {boolean} */ is) =>
        levels.filter((_, i) => planned[i] > 0 && high[i] === is);
      const lowest = Math.min(...of(true));
      const base = Math.max(finalFt, ...of(false));
      const drawn = (/** @type {number} */ at) => {
        const share = base < lowest ? (at - base) / (lowest - base) : 0;
        return at + off * (at >= lowest ? 1 : Math.max(0, share));
      };
      return { levels, drawn };
    }

    /**
     * How the flight goes on from altFt, see Line, counted as held at heldFt
     * on a leg planned at levelFt, along path, these but levelFt by the
     * altimeter: drawn makes them the drawing's, see byAltimeter. Near its
     * level the aircraft is on it, so that no climb or descent shows for a few
     * feet.
     * @param {number} altFt
     * @param {number} heldFt
     * @param {number} levelFt
     * @param {Corner[] | null} path
     * @param {(ft: number) => number} drawn
     * @returns {Line}
     */
    lineFrom(altFt, heldFt, levelFt, path, drawn) {
      const ft = drawn(altFt);
      const on = levelFt > 0 && Math.abs(ft - levelFt) <= LEVEL_APART_FT;
      const other = path
        ? path.findIndex(([, at], i) => i > 0 && Math.abs(at - heldFt) >= 1)
        : 0;
      const corners =
        path &&
        path.map(([nm, at, sec], i) => {
          const same = on && (other < 0 || i < other);
          return /** @type {Corner} */ ([nm, same ? levelFt : drawn(at), sec]);
        });
      return {
        ft: on ? levelFt : ft,
        path: corners && on ? turnsOf(corners) : corners,
        altFt,
        legFt: levelFt,
      };
    }

    /**
     * How the flight goes on along route on the leg to its point leg, as
     * ahead has counted it, and what the aircraft does: see Live.
     * @param {ServerRoute} route
     * @param {number} leg
     * @param {Fields} fields
     * @param {boolean} onGround
     */
    tripOn(route, leg, fields, onGround) {
      let line = this.onward;
      if (!line) {
        const points = route.points.slice(1);
        const levels = points.map((p) => p.levelFt || 0);
        const ft = this.altitude();
        const finalFt = fields.toFt + CLEAR_FT;
        const { drawn } = this.byAltimeter(points, levels, ft, finalFt);
        line = this.lineFrom(ft, ft, levels[leg - 1], null, drawn);
      }
      const does = (this.does = this.doesNow(onGround));
      if (!Number.isFinite(line.ft)) {
        return null;
      }
      // After the landing it goes on nowhere.
      const path = does === "landed" ? null : line.path;
      return Object.assign({ does }, line, { path });
    }

    /**
     * What the aircraft does now: it climbs or goes down from CLIMB_FPM on,
     * down once it did for some seconds, until it is about level. It starts
     * until it has begun to climb, for STARTS_S seconds at most.
     * @param {boolean} onGround
     * @returns {Does}
     */
    doesNow(onGround) {
      const { climb } = this;
      if (onGround) {
        return this.times.takeoff === null ? "starts" : "landed";
      }
      const least = (/** @type {Does} */ does) =>
        this.does === does ? LEVEL_FPM : CLIMB_FPM;
      if (climb > least("climbs")) {
        return "climbs";
      }
      if (this.does === "starts" && this.levelFor < STARTS_S) {
        return "starts";
      }
      return this.down > 0.5 && -climb > least("down") ? "down" : "level";
    }

    /**
     * The altitude the trip's line goes to on the leg flown, planned at
     * planFt, the aircraft at ft: the one planned while it climbs, else its
     * own. Unlike heldAt it never lies between the two, as it is one to read.
     * @param {number} ft
     * @param {number} planFt
     */
    goalOf(ft, planFt) {
      const rises = Math.min(this.up, climbShare(this.net));
      const least = this.lineClimbs ? LINE_LEVELS : LINE_CLIMBS;
      this.lineClimbs = rises >= least && this.up >= this.down;
      return this.lineClimbs ? Math.max(ft, planFt) : ft;
    }

    /**
     * The altitude the leg flown is counted at, planned at planFt, the
     * aircraft at ft: the more it climbs, now and on balance, see
     * lookAtSlopes, the more the one planned above it.
     * @param {number} ft
     * @param {number} planFt
     */
    heldAt(ft, planFt) {
      const rises = Math.min(this.up, climbShare(this.net));
      return ft + rises * Math.max(0, planFt - ft);
    }

    /**
     * An amount of route's fuel in gallons, see profileGallons.
     * @param {number} amount
     * @param {ServerRoute} route
     */
    gallons(amount, route) {
      const lbsPerGallon = this.read("FUEL WEIGHT PER GALLON", "pounds");
      return profileGallons(amount, route, lbsPerGallon);
    }

    /**
     * The smoothed ground speed as it will be on the leg flown, on its true
     * track: along the leg the one now, in a turn onto it more or less by
     * what the wind makes of the turn, so that the times are right as it
     * begins, not some time after it.
     * @param {number} track
     */
    onLeg(track) {
      const there = speedOver(this.air, track);
      return there === null || this.made === null
        ? this.gs
        : Math.max(MIN_LIVE_KT, this.gs + there - this.made);
    }

    /**
     * The speed the time to go to the next point, nm ahead on a true track,
     * is by, each tick: it follows the smoothed ground speed for the leg
     * flown, see onLeg, the farther the point the slower, so that the
     * seconds don't jump back and forth with it: see PACE_S. To another
     * point than before it starts at the one the wind leaves on the way
     * there, as that leg was counted by until then: from the old leg's it
     * would take minutes.
     * @param {{ lat: number, lon: number }} point
     * @param {{ nm: number, track: number }} leg
     * @param {{ to: string, kt: number }} was what keeps it between ticks
     */
    paceTo(point, { nm, track }, was) {
      const gs = this.onLeg(track);
      const to = point.lat + "," + point.lon;
      if (to !== was.to) {
        was.to = to;
        was.kt = speedOver(this.air, track) || gs;
      }
      const off = gs - was.kt;
      if (Math.abs(off) > PACE_OFF * was.kt) {
        was.kt = gs;
      } else {
        const sec = (nm / was.kt) * 3600;
        was.kt += Math.min(1, PACE_S / sec) * off;
      }
      return was.kt;
    }

    /**
     * How far each point from the one flown to, by its index to, on is, and
     * the times and fuel there, see Ahead: with unlimited fuel, all that is
     * on board. They are withFigures of the climb or the descent, as far as
     * SkyDemon has any, else inCruise. asCruise is by the latter with any
     * too, and asNow counts each leg by the ground speed and the fuel flow
     * now, with the wind on its track, see onLeg.
     * @param {ServerRoute} route
     * @param {Fields} [fields] the elevations of its ends
     */
    ahead(route, zulu, gs, fob, ac, to = this.legIndex, fields = SEA_LEVEL) {
      /** @type {(Ahead | null)[]} */
      const at = route.points.map(() => null);
      this.gs =
        Math.min(gs, this.gs) < MIN_LIVE_KT
          ? gs
          : this.gs + FLOW_SMOOTHING * (gs - this.gs);
      /** @type {LegAhead[]} */
      const legs = route.points.slice(to).map((point, j) => {
        const from = j === 0 ? ac : route.points[to + j - 1];
        const { nm, track } = rhumbLine(from, point);
        return { point, nm, track, over: this.speedsOn(track) };
      });
      const timed = gs >= MIN_LIVE_KT;
      this.onward = null;
      const cruise = timed ? this.inCruise(route, legs) : [];
      const ways = timed ? this.withFigures(route, legs, cruise, fields) : [];

      let nm = 0;
      let ete = 0;
      let burnt = 0;
      let burntInCruise = 0;
      let hoursAsNow = 0;
      legs.forEach((leg, j) => {
        nm += leg.nm;
        if (!timed) {
          at[to + j] = { nm, ete: null, eta: null, fuel: null };
          return;
        }
        hoursAsNow += leg.nm / (j === 0 ? cruise[j].kt : this.onLeg(leg.track));
        ete += ways[j].sec;
        burnt += this.unlimited ? 0 : ways[j].fuel;
        burntInCruise += this.unlimited ? 0 : cruise[j].fuel;
        at[to + j] = {
          nm,
          ete,
          eta: (zulu + ete) % SECONDS_PER_DAY,
          fuel: this.flow > 0 ? fob - burnt : null,
        };
      });
      this.asCruise = fob - burntInCruise;
      this.asNow = fob - this.flow * hoursAsNow;
      return at;
    }

    /**
     * The seconds and the gallons each of legs takes, all in cruise, by the
     * ground speed kt and the fuel flow. The leg flown is by those now. Each
     * after it is by its own ground speed, in the wind now, at the true
     * airspeed of cruiseTo, without one at the one now; and by the fuel flow
     * now, in a climb by cruiseTo's, the more so the faster it climbs, see
     * climbShare.
     * @param {ServerRoute} route
     * @param {LegAhead[]} legs
     */
    inCruise(route, legs) {
      return legs.map((leg, j) => {
        let kt;
        let { flow } = this;
        if (j === 0) {
          kt = this.paceTo(leg.point, leg, this.paced);
        } else {
          const levelFt = leg.point.levelFt || 0;
          const cruise = this.cruiseTo(this.plannedCruise(route, levelFt));
          kt = leg.over(cruise.tas);
          flow += climbShare(this.climb) * ((cruise.flow || flow) - flow);
        }
        const sec = (leg.nm / kt) * 3600;
        return { sec, fuel: (flow * sec) / 3600, kt, flow };
      });
    }

    /**
     * The seconds and the gallons each of legs takes, with the climbs and
     * descents from the altitude now on by SkyDemon's figures of them, see
     * levelChanges: cruise, see inCruise, where it has none. The more the
     * aircraft climbs, now and on balance, see lookAtSlopes, the more the leg
     * flown, with those right after it planned at its altitude, is still to
     * get to that altitude, not to stay at the one now. At first it climbs on
     * a leg planned higher than the one before and than it flies, else that
     * climb would be gone from the point on until it is seen. The rest of each
     * leg is level: without figures of a climb as in cruise, else as the
     * aircraft flies now, but the more it climbs or descends, moves, the more
     * by its cruise as planned there, see lookAtCruise. On the way down, by
     * sunk, it flies nothing ahead faster than now, as it may have slowed down
     * for the approach.
     * @param {ServerRoute} route
     * @param {LegAhead[]} legs
     * @param {ReturnType<Tracker["inCruise"]>} cruise
     * @param {Fields} fields
     */
    withFigures(route, legs, cruise, fields) {
      const ft = this.altitude();
      const slopes = Number.isFinite(ft) ? slopesOf(route.performance) : null;
      if (!slopes) {
        return cruise;
      }
      const planned = levelsOf(slopes, route.points, fields);
      const finalFt = fields.toFt + CLEAR_FT;
      const points = route.points.slice(1);
      const by = this.byAltimeter(points, planned, ft, finalFt);
      const levels = by.levels.slice(-legs.length);
      const [legFt] = planned.slice(-legs.length);
      if (legFt > this.legFt && levels[0] > ft) {
        this.up = 1;
        this.net = Math.max(this.net, CLIMB_FPM);
      }
      this.legFt = legFt;
      const { up, down } = this;
      const moves = Math.max(up, down);
      this.lookAtCruise(route, ft, moves);

      const now = this.air || { tas: Infinity, flow: this.flow };
      // A climb's flow comes as slowly as up, and goes at once.
      const flowNow = Math.min(this.flow, now.flow);
      const slows = down * (1 - up) * this.sunk;
      const atMost = (/** @type {number} */ tas) =>
        tas - slows * Math.max(0, tas - now.tas);

      const other = levels.findIndex((level) => level !== levels[0]);
      // All of it with the leg flown held at an altitude.
      const countedAt = (/** @type {number} */ nowFt) => {
        const changes = levelChanges(
          slopes,
          legs.map(({ point, nm, over }, j) => ({
            nm,
            levelFt: other < 0 || j < other ? nowFt : levels[j],
            atStart: point.levelAtEnd,
            over: (/** @type {number} */ tas) => over(atMost(tas)),
          })),
          ft,
          finalFt,
        );
        /** @type {number[]} */
        const levelSecs = [];
        const ways = legs.map((leg, j) => {
          const { heldFt, up: climb, down: descent } = changes[j];
          let { kt, flow } = cruise[j];
          if (slopes.climbs) {
            const plan = this.plannedCruise(route, heldFt);
            kt = j === 0 ? kt : leg.over(0);
            kt += moves * (leg.over(atMost(plan.tas * this.fast)) - kt);
            const burn = plan.flow * this.thirst || flowNow;
            flow = flowNow + moves * (burn - flowNow);
          }
          const level = Math.max(0, leg.nm - climb.nm - descent.nm);
          const sec = (level / kt) * 3600;
          levelSecs.push(sec);
          const burnt = this.gallons(climb.fuel + descent.fuel, route);
          return {
            sec: sec + climb.sec + descent.sec,
            fuel: (flow * sec) / 3600 + burnt,
          };
        });
        return { changes, levelSecs, ways };
      };
      const nowFt = this.heldAt(ft, levels[0]);
      const goalFt = this.goalOf(ft, levels[0]);
      const counted = countedAt(nowFt);
      const { changes, levelSecs } =
        Math.abs(goalFt - nowFt) < 1 ? counted : countedAt(goalFt);
      const nms = legs.map((leg) => leg.nm);
      const path = pathOf(slopes, changes, nms, levelSecs, ft);
      this.onward = this.lineFrom(ft, goalFt, legFt, path, by.drawn);
      return counted.ways;
    }
  }

  /** Nothing seen yet of a diversion between ends, see Tracker.diverts. */
  function noDiversion(ends) {
    /** @type {{ id: string, along: number, nm: number } | null} */
    const began = null;
    const paced = { to: "", kt: 0 };
    return { ends, on: false, least: Infinity, paced, began };
  }

  /**
   * The worse of two warnings, see Tracker.lookAtFuel.
   * @param {LowFuel} a
   * @param {LowFuel} b
   */
  function worst(a, b) {
    return LOW_FUEL.indexOf(b) > LOW_FUEL.indexOf(a) ? b : a;
  }

  /**
   * How much fpm, in feet a minute, is a climb: from 0 up to LEVEL_FPM to 1
   * from CLIMB_FPM on, so that nothing jumps to and fro in a shallow one.
   * @param {number} fpm
   */
  function climbShare(fpm) {
    const share = (fpm - LEVEL_FPM) / (CLIMB_FPM - LEVEL_FPM);
    return Math.max(0, Math.min(1, share));
  }

  /**
   * The leg a route picked up in the air at p starts on, by the point it
   * goes to: of those within SAME_LEG_NM of the one nearest to p, the one
   * whose track is nearest to the aircraft's true track, if within
   * LEG_TRACK_DEG, e.g. the last leg of a round trip on final, else the
   * first. Farther than OFF_ROUTE_NM from every leg, off the route, e.g.
   * on a SID, the first leg, until the aircraft reaches the route.
   * @param {ServerRoute} route
   */
  function nearestLeg(route, p, track) {
    const pts = route.points;
    const nm = [];
    for (let i = 1; i < pts.length; i++) {
      nm.push(toLeg(p, pts[i - 1], pts[i]).nm);
    }
    const nearest = Math.min(...nm);
    if (!(nearest <= OFF_ROUTE_NM)) {
      return 1;
    }
    let best = 1 + nm.findIndex((d) => d <= nearest + SAME_LEG_NM);
    let bestDeg = LEG_TRACK_DEG;
    if (Number.isFinite(track)) {
      nm.forEach((d, k) => {
        const deg = degreesApart(rhumbLine(pts[k], pts[k + 1]).track, track);
        if (d <= nearest + SAME_LEG_NM && deg < bestDeg) {
          best = k + 1;
          bestDeg = deg;
        }
      });
    }
    return best;
  }

  /**
   * The first leg after leg i of a route within SAME_LEG_NM of p whose
   * track is within LEG_TRACK_DEG of the aircraft's, by the point it goes
   * to, null without: one joined, e.g. after a direct-to.
   * @param {ServerRoute} route
   */
  function laterLeg(route, p, i, track) {
    const pts = route.points;
    for (let k = i + 1; k < pts.length; k++) {
      if (
        toLeg(p, pts[k - 1], pts[k]).nm <= SAME_LEG_NM &&
        degreesApart(rhumbLine(pts[k - 1], pts[k]).track, track) <=
          LEG_TRACK_DEG
      ) {
        return k;
      }
    }
    return null;
  }

  /**
   * Whether the aircraft at p tracks along the leg from a to b on its true
   * track, not only across it: within NEAR_NM and TRACK_DEG of it.
   */
  function fliesAlong(p, track, a, b) {
    return (
      Number.isFinite(track) &&
      toLeg(p, a, b).nm <= NEAR_NM &&
      degreesApart(rhumbLine(a, b).track, track) <= TRACK_DEG
    );
  }

  /**
   * Whether p is past the end of leg i of a route, which isn't its last,
   * near the nearest it came to it, { nm, at }: beyond it along the leg
   * and within OFF_ROUTE_NM of it, or farther, far, once the aircraft
   * reached the route or tracked towards the next point for AWAY_NM, see
   * aimsAt, e.g. after a Direct-To to it; within PASS_NM of it; or, after
   * an early turn, gone on along the next leg from near it, or clearly
   * nearer to the next leg: see PASS_NM.
   * @param {{ points: { lat: number, lon: number }[] }} route
   */
  function pastLeg(p, route, i, near, far) {
    const pts = route.points;
    const nm = rhumbLine(p, pts[i]).nm;
    const leg = toLeg(p, pts[i - 1], pts[i]);
    if ((leg.along >= 1 && (nm <= OFF_ROUTE_NM || far)) || nm <= PASS_NM) {
      return true;
    }
    if (near.nm > NEAR_NM) {
      return false;
    }
    const track = rhumbLine(pts[i], pts[i + 1]).track;
    const gone = rhumbLine(near.at, p);
    if (
      nm > near.nm + PASS_NM &&
      gone.nm > AWAY_NM &&
      degreesApart(gone.track, track) <= TRACK_DEG
    ) {
      return true;
    }
    const next = toLeg(p, pts[i], pts[i + 1]);
    return nm <= NEAR_NM && next.along > 0 && next.nm < leg.nm - NEXT_LEG_NM;
  }

  /**
   * The points of a route from point from on, not its start, that the
   * GPS's waypoints, gps, { prev, next }, fly to, by index, in order:
   * those named as next whose point before is named as prev, unless prev
   * names no point of the route, e.g. after a Direct-To or on a SID, or
   * is "", see Tracker.gpsTakes, so that a plan of the departure and the
   * destination alone isn't the leg to the destination; none for next
   * "", nor for the route's start again, e.g. of a round trip, while the
   * aircraft at p is near it, where the GPS may name the departure
   * aerodrome. names, see namedAs.
   * @param {ServerRoute} route
   * @param {string[] | null} names
   */
  function gpsPoints(route, names, gps, from, p) {
    const pts = route.points;
    const start = pts[0];
    if (
      !gps.next ||
      (namedAs(route, names, 0, gps.next) &&
        distanceM(p.lat, p.lon, start.lat, start.lon) <= NEAR_START_M)
    ) {
      return [];
    }
    const prevOn =
      !!gps.prev && pts.some((_, k) => namedAs(route, names, k, gps.prev));
    const ks = [];
    for (let k = Math.max(1, from); k < pts.length; k++) {
      if (
        namedAs(route, names, k, gps.next) &&
        (!prevOn || namedAs(route, names, k - 1, gps.prev))
      ) {
        ks.push(k);
      }
    }
    return ks;
  }

  /**
   * Whether the aircraft at p tracks towards point on its true track:
   * ahead of it, the track passing within OFF_ROUTE_NM of it, not, e.g.,
   * along the route farther off.
   */
  function aimsAt(p, track, point) {
    if (!Number.isFinite(track)) {
      return false;
    }
    const to = rhumbLine(p, point);
    const deg = degreesApart(to.track, track);
    return deg < 90 && to.nm * Math.sin(deg * (Math.PI / 180)) <= OFF_ROUTE_NM;
  }

  /**
   * Whether point is ahead of the aircraft at p on its true track: within
   * AHEAD_DEG of it, or within NEAR_NM, or without a track.
   */
  function ahead(p, track, point) {
    const to = rhumbLine(p, point);
    return (
      !Number.isFinite(track) ||
      to.nm <= NEAR_NM ||
      degreesApart(to.track, track) <= AHEAD_DEG
    );
  }

  /**
   * Whether point k of a route has ident, in capitals, as its ident, its
   * name, or its name in names, as the avionics have it, e.g. VRP01 for a
   * user waypoint, see Tracker.tick: never "".
   * @param {ServerRoute} route
   * @param {string[] | null} names
   */
  function namedAs(route, names, k, ident) {
    const point = route.points[k];
    return (
      !!ident &&
      [point.ident, point.name, names && names[k]].some(
        (n) => typeof n === "string" && n.trim().toUpperCase() === ident,
      )
    );
  }

  // What the sim gives for a GPS waypoint without a GPS plan, not a
  // waypoint: "0", or with the TDS GTNXi once the avionics are on, "PPOS"
  // for the last and "GARMIN" for the next.
  const NO_GPS_IDENTS = new Set(["0", "PPOS", "GARMIN"]);

  /**
   * A GPS waypoint's ident, a string SimVar, trimmed, in capitals: "" for
   * none, also for one of NO_GPS_IDENTS.
   */
  function gpsIdent(v) {
    const ident = typeof v === "string" ? v.trim().toUpperCase() : "";
    return NO_GPS_IDENTS.has(ident) ? "" : ident;
  }

  /**
   * Point k of a route as the log on the PC names it: by its ident, else
   * as the avionics have it, see namedAs, else its name, else its
   * position.
   * @param {ServerRoute} route
   * @param {string[] | null} names
   */
  function pointName(route, names, k) {
    const point = route.points[k];
    return String(
      point.ident || (names && names[k]) || point.name || position(point),
    );
  }

  /**
   * The sim's wind at the aircraft, by read, see Tracker.
   * @returns {Wind}
   */
  function simWind(read) {
    return {
      dir: read("AMBIENT WIND DIRECTION", "degrees"),
      kt: read("AMBIENT WIND VELOCITY", "knots"),
    };
  }

  /**
   * The parts of wind by a way, true, in degrees, e.g. the track: null
   * where the sim doesn't say one of them.
   * @param {Wind} wind
   * @param {number | null} way
   * @returns {WindAlong | null}
   */
  function windAlong(wind, way) {
    if (way === null || ![wind.dir, wind.kt, way].every(Number.isFinite)) {
      return null;
    }
    const by = ((wind.dir - way) * Math.PI) / 180;
    return { head: wind.kt * Math.cos(by), cross: wind.kt * Math.sin(by) };
  }

  /**
   * The ground speeds along a true track in air's wind, by the true
   * airspeed, air's own for 0: at least MIN_LIVE_KT, and that where the
   * wind is too strong to hold the track, also with some of it from behind,
   * null without air or a track. The wind along the track is taken once, as
   * levelChanges asks for many.
   * @param {Air | null} air
   * @param {number} track
   */
  function speedsOver(air, track) {
    if (!air || !Number.isFinite(track)) {
      return null;
    }
    const by = (track * Math.PI) / 180;
    const head = air.north * Math.cos(by) + air.east * Math.sin(by);
    const cross = air.east * Math.cos(by) - air.north * Math.sin(by);
    return (/** @type {number} */ tas) => {
      const along2 = (tas || air.tas) ** 2 - cross ** 2;
      return along2 < 0
        ? MIN_LIVE_KT
        : Math.max(MIN_LIVE_KT, Math.sqrt(along2) - head);
    };
  }

  /**
   * The ground speed along a true track in air's wind, see speedsOver.
   * @param {Air | null} air
   * @param {number} track
   */
  function speedOver(air, track) {
    const over = speedsOver(air, track);
    return over ? over(0) : null;
  }

  /**
   * The heading to steer for a true track with wind, { dir, kt }, at a
   * true airspeed, near p, as magnetic gives it: null too slow for one,
   * below MIN_LIVE_KT, or where the wind is too strong to hold the track.
   */
  function headingFor(track, wind, tas, p) {
    if (!(tas >= MIN_LIVE_KT)) {
      return null;
    }
    const rad = Math.PI / 180;
    const kt = wind && wind.kt > 0 ? wind.kt : 0;
    const sin = (kt * Math.sin((wind.dir - track) * rad)) / tas;
    if (Math.abs(sin) > 1) {
      return null;
    }
    return magnetic(track + Math.asin(sin) / rad, p.lat, p.lon);
  }

  /**
   * Where a position is to a leg from a to b, flat over the leg's length:
   * { nm, along }, its distance to the leg and how far along it, 0 at a,
   * 1 at b.
   */
  function toLeg(p, a, b) {
    const k = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
    const bx = lonApart(a.lon, b.lon) * k;
    const by = b.lat - a.lat;
    const px = lonApart(a.lon, p.lon) * k;
    const py = p.lat - a.lat;
    const len2 = bx * bx + by * by;
    const along = len2 > 0 ? (px * bx + py * by) / len2 : 1;
    const t = Math.max(0, Math.min(1, along));
    const dx = px - t * bx;
    const dy = py - t * by;
    return { nm: Math.sqrt(dx * dx + dy * dy) * 60, along };
  }

  /**
   * Degrees of longitude from a to b, east positive, the short way, as
   * rhumbLine goes: over 180° too.
   */
  function lonApart(a, b) {
    const d = (b - a) % 360;
    return d > 180 ? d - 360 : d < -180 ? d + 360 : d;
  }
