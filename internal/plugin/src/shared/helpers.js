  // ---- shared: helpers ----
  // The route plugin and the EFB app share these, as the requests and
  // facilities, see internal/plugin/src.

  /** s as text of HTML, its markup characters escaped. */
  function escapeHtml(s) {
    return String(s).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * The sim's game states: the framework doesn't export them, the sim has
   * them as a global, e.g. GameState.ingame. Undefined without either.
   */
  function gameStates() {
    if (sdk.GameState) {
      return sdk.GameState;
    }
    return typeof GameState !== "undefined" ? GameState : undefined;
  }

  /** The game states G of no flight: the main menu, loading and briefing. */
  function awayStates(G) {
    return [G.mainmenu, G.loading, G.briefing].filter((s) => s !== undefined);
  }

  /**
   * Whether a flight runs: not in one of awayStates, as the EFB runs in
   * the menus too. Any other state, e.g. none, as the EFB's page may
   * have, or should a pause be one, keeps the flight going, as does a sim
   * whose state can't be told.
   */
  function inFlight() {
    const G = gameStates();
    const state = sdk.GameStateProvider && G && sdk.GameStateProvider.get();
    if (!state || typeof state.get !== "function") {
      return true;
    }
    return !awayStates(G).includes(state.get());
  }

  function onGround() {
    return SimVar.GetSimVarValue("SIM ON GROUND", "bool") !== 0;
  }

  /**
   * The sim's value of name in unit.
   * @param {string} name
   * @param {string} unit
   */
  function readSim(name, unit) {
    return SimVar.GetSimVarValue(name, unit);
  }

  /**
   * Whether the sim has the aircraft's position: on the globe, and not at
   * 0°/0°, see NULL_ISLAND_DEG. Without, how far away a route starts
   * says nothing.
   */
  function positionKnown() {
    return onGlobe(planePosition());
  }

  /**
   * Whether p, { lat, lon }, is a position the sim has: on the globe, and
   * not at 0°/0°, see positionKnown.
   */
  function onGlobe(p) {
    const lat = Math.abs(p.lat);
    const lon = Math.abs(p.lon);
    // NaN fails every comparison: asked for what is valid.
    return (
      lat <= 90 &&
      lon <= 180 &&
      (lat >= NULL_ISLAND_DEG || lon >= NULL_ISLAND_DEG)
    );
  }

  /**
   * How far the aircraft is from the start of a route, in meters.
   * @param {ServerRoute} route
   */
  function distanceFromStart(route) {
    const start = route.points[0];
    const at = planePosition();
    return distanceM(at.lat, at.lon, start.lat, start.lon);
  }

  function groundSpeedKt() {
    return SimVar.GetSimVarValue("GROUND VELOCITY", "knots");
  }

  /**
   * Whether the pilot moves the aircraft by slew, by read, as
   * SimVar.GetSimVarValue: no flight, though it may be off the ground, and
   * fast. UNCONFIRMED in the sim: what it reads as ground speed and height
   * meanwhile.
   * @param {(name: string, unit: string) => any} read
   */
  function slewing(read) {
    return read("IS SLEW ACTIVE", "bool") > 0;
  }

  /**
   * Whether the aircraft flies: off the ground at TAXI_KT or more, as
   * SkyDemonConnect's flight has it, not by slew.
   */
  function flying() {
    return !onGround() && groundSpeedKt() >= TAXI_KT && !slewing(readSim);
  }

  /**
   * What flightSeen tells of a flight: whether the aircraft flew, and
   * where it flies, null where it doesn't.
   * @typedef {{ flew: boolean, at: { lat: number, lon: number } | null }} FlightSeen
   */

  /**
   * Nothing seen of a flight yet: see flightSeen.
   * @returns {FlightSeen}
   */
  function notFlown() {
    return { flew: false, at: null };
  }

  /**
   * What was seen of the flight, seen as before, with the aircraft as it
   * is now: { flew, at }, at where it flies, see flying, null where it
   * doesn't or without its position. It flew once it flies at two looks
   * in a row, moved between them: the sim may still have a state from
   * before the flight as it starts, in the air, but that doesn't move.
   * @param {FlightSeen} seen
   * @returns {FlightSeen}
   */
  function flightSeen(seen) {
    const at = flying() && positionKnown() ? planePosition() : null;
    const before = seen.at;
    return {
      flew:
        seen.flew ||
        (!!before && !!at && (at.lat !== before.lat || at.lon !== before.lon)),
      at,
    };
  }

  /** The aircraft's position, { lat, lon }. */
  function planePosition() {
    return {
      lat: SimVar.GetSimVarValue("PLANE LATITUDE", "degrees"),
      lon: SimVar.GetSimVarValue("PLANE LONGITUDE", "degrees"),
    };
  }

  /**
   * Whether the aircraft is within NEAR_START_M of a route's start.
   * @param {ServerRoute} route
   */
  function nearStart(route) {
    return distanceFromStart(route) <= NEAR_START_M;
  }

  /**
   * Whether the aircraft is within NEAR_START_M of a route's destination:
   * of one flown see flownToEnd.
   * @param {ServerRoute} route
   */
  function nearEnd(route) {
    const end = route.points[route.points.length - 1];
    const at = planePosition();
    return distanceM(at.lat, at.lon, end.lat, end.lon) <= NEAR_START_M;
  }

  /**
   * Where a flight by route may end: its destination and, diverted, its
   * alternate, see ServerRoute.alternate. Not one within NEAR_START_M of its
   * start, e.g. home again: any flight by it was there.
   * @param {ServerRoute} route
   */
  function endsOf(route) {
    const { points, alternate } = route;
    const [start, end] = [points[0], points[points.length - 1]];
    return alternate &&
      distanceM(start.lat, start.lon, alternate.lat, alternate.lon) >
        NEAR_START_M
      ? [end, alternate]
      : [end];
  }

  /**
   * Whether the aircraft is where the flight by route, flown, may end, see
   * endsOf, within NEAR_START_M.
   * @param {ServerRoute} route
   */
  function flownToEnd(route) {
    const at = planePosition();
    return endsOf(route).some(
      (p) => distanceM(at.lat, at.lon, p.lat, p.lon) <= NEAR_START_M,
    );
  }

  /**
   * Whether route is the next one after flown: another that starts within
   * NEAR_START_M of where flown may end, see endsOf. Not once the aircraft
   * took off there, last of takeoffs, the flight's, see Blocks.takeoffs,
   * also of a touch and go: flown is over then, and in circuits any route
   * from there may replace it. Without a takeoff, e.g. in a flight that
   * starts in the air, where flown starts counts as it.
   * @param {ServerRoute} flown
   * @param {ServerRoute} route
   * @param {{ lat: number, lon: number }[]} takeoffs
   */
  function nextRoute(flown, route, takeoffs) {
    const near = (p, q) =>
      distanceM(p.lat, p.lon, q.lat, q.lon) <= NEAR_START_M;
    const start = route.points[0];
    const off = takeoffs[takeoffs.length - 1] || flown.points[0];
    return (
      route.id !== flown.id &&
      endsOf(flown).some((end) => near(end, start) && !near(off, end))
    );
  }

  /**
   * Whether the aircraft arrives at route's destination, its last point,
   * an aerodrome: in flight, within ARRIVAL_PRESET_NM of it and nearer it
   * than the route's departure, so not right after takeoff, never on a
   * circuit, a destination within AERODROME_MATCH_M of the departure.
   * @param {ServerRoute} route
   */
  function arriving(route) {
    const start = route.points[0];
    const end = route.points[route.points.length - 1];
    if (
      route.points.length < 2 ||
      !end.aerodrome ||
      onGround() ||
      !positionKnown()
    ) {
      return false;
    }
    const at = planePosition();
    const m = distanceM(at.lat, at.lon, end.lat, end.lon);
    return (
      m <= ARRIVAL_PRESET_NM * METERS_PER_NM &&
      m < distanceM(at.lat, at.lon, start.lat, start.lon) &&
      distanceM(start.lat, start.lon, end.lat, end.lon) > AERODROME_MATCH_M
    );
  }

  /**
   * Whether the aircraft is on the ground near the start of a route,
   * slower than TAXI_KT: not on a takeoff or landing run, nor touching
   * and going.
   * @param {ServerRoute} route
   */
  function atStart(route) {
    return onGround() && groundSpeedKt() < TAXI_KT && nearStart(route);
  }

  /**
   * What an answer of SkyDemonConnect's without a route tells of a
   * flight without one, by its reason, see routeOf: "none", none saved
   * yet, "", as SkyDemonConnect says it; "off", SkyDemon routes turned off in
   * SkyDemonConnect, whose reason says so, when the cockpit set-up
   * without a route doesn't run, as its switch can't be turned then;
   * "wait" for any other, e.g. the first look at the routes not ended,
   * or the route saved last unreadable: nothing is decided then.
   * @param {string} reason
   */
  function noneKind(reason) {
    if (reason === "") {
      return "none";
    }
    return reason.startsWith("SkyDemon routes are off") ? "off" : "wait";
  }

  /**
   * How far m metres are, in NM, as the texts say it: to a tenth below
   * 10 NM, so that 5.4 NM doesn't read as within NEAR_START_M, else
   * whole, e.g. "5.4" or "120". Just beyond NEAR_START_M it rounds up,
   * e.g. 5.02 NM as "5.1", never "5.0", which would read as within it.
   * @param {number} m
   */
  function nmText(m) {
    const nm = m / METERS_PER_NM;
    let tenths = Math.round(nm * 10) / 10;
    if (m > NEAR_START_M && tenths * METERS_PER_NM <= NEAR_START_M) {
      tenths = Math.ceil(nm * 10 + 1e-9) / 10;
    }
    return tenths < 10 ? tenths.toFixed(1) : String(Math.round(nm));
  }

  /**
   * How far away route starts, in NM, see nmText, or, with from, where
   * the aircraft took off, how far from there, as that decided it, not
   * from where the aircraft is, which may be near the route's start by
   * then.
   * @param {ServerRoute} route
   * @param {{ lat: number, lon: number } | null} [from]
   */
  function startNm(route, from) {
    const start = route.points[0];
    return nmText(
      from
        ? distanceM(from.lat, from.lon, start.lat, start.lon)
        : distanceFromStart(route),
    );
  }

  /**
   * Whether route was saved since liftedAt, by Date.now, the takeoff after
   * a long stand on blocks with the engines running: in the flight that
   * took off then, as both the route plugin and the EFB app decide it.
   * Not one without savedAt, of an older SkyDemonConnect, nor one dated
   * ahead of the PC's clock, either of which may be the route just flown.
   * @param {ServerRoute} route
   * @param {number} liftedAt
   */
  function savedSince(route, liftedAt) {
    return (
      typeof route.savedAt === "number" &&
      route.savedAt > liftedAt &&
      route.savedAt <= Date.now()
    );
  }

  /**
   * Whether route, the newest as it comes, is no route for the flight:
   * saved before the flight, see savedBefore, at startedAt, while the
   * aircraft stands on the ground at the flight's start, not flown yet,
   * as seen tells, see flightSeen, farther than NEAR_START_M from its
   * start, the start test the sends and the cockpit set-up go by, see
   * nearStart: e.g. the last flight's route of another airport. Its start
   * alone tells, not its age. Not without the aircraft's position, see
   * positionKnown.
   * @param {ServerRoute} route
   * @param {FlightSeen} seen
   */
  function startsElsewhere(route, startedAt, seen) {
    return (
      !seen.flew &&
      onGround() &&
      positionKnown() &&
      savedBefore(route, startedAt) &&
      !nearStart(route)
    );
  }

  /**
   * Where the sim has the aircraft, for the log: its position, whether on
   * the ground, and its ground speed.
   */
  function whereText() {
    const at = (name) =>
      Number(SimVar.GetSimVarValue(name, "degrees")).toFixed(4);
    return (
      "at " +
      at("PLANE LATITUDE") +
      ", " +
      at("PLANE LONGITUDE") +
      (onGround() ? " on the ground, " : " in the air, ") +
      Math.round(groundSpeedKt()) +
      " kt"
    );
  }

  /**
   * The highest level of the route's legs: its cruise altitude, as
   * { feet, flightLevel }. The route's own only without any, as a leg
   * without its own already has it.
   * @param {ServerRoute} route
   */
  function highest(route) {
    /** @type {ServerPoint | null} */
    let top = null;
    for (const p of route.points) {
      if ((p.levelFt || 0) > (top ? top.levelFt : 0)) {
        top = p;
      }
    }
    return top
      ? { feet: top.levelFt, flightLevel: !!top.flightLevel }
      : { feet: route.levelFt || 0, flightLevel: !!route.flightLevel };
  }

  /**
   * The level a route is planned at, one for all of it, as the forms have
   * it, see PlannedLevel in performance.go, which contract.test.js checks:
   * the route's own where a leg is flown at it, as SkyDemon may keep that
   * where the pilot changed all its legs, else its highest leg's, as
   * highest has it. 5500 ft and FL55 are two levels.
   * @param {ServerRoute} route
   */
  function plannedLevel(route) {
    const own = (p) =>
      p.levelFt > 0 &&
      p.levelFt === route.levelFt &&
      !!p.flightLevel === !!route.flightLevel;
    return route.points.some(own)
      ? { feet: route.levelFt, flightLevel: !!route.flightLevel }
      : highest(route);
  }

  /**
   * An altitude for the avionics, null without: feet, or as a flight level
   * with flightLevel, which the avionics take as a level, e.g. 55 for FL55,
   * not as feet.
   * @returns {FlightPlanRouteAltitude | null}
   */
  function altitude(feet, flightLevel) {
    if (!(feet > 0)) {
      return null;
    }
    return flightLevel
      ? {
          __Type: "JS_FlightAltitude",
          altitude: Math.round(feet / 100),
          isFlightLevel: true,
        }
      : { __Type: "JS_FlightAltitude", altitude: feet, isFlightLevel: false };
  }

  /**
   * An empty route of the framework's FlightPlanRouteUtils with route's
   * header, as the EFB app sends routes and the route plugin's v2 loads
   * them, as the EFB does: departure and destination the airports'
   * facilities given, none for one not given, the cruise altitude the
   * route's highest level, see highest, unless it has none, and whether
   * it is VFR. The route loaders read neither altitude nor VFR now.
   * @param {ServerRoute} route
   */
  function routeHeader(route, departure, destination) {
    const r = sdk.FlightPlanRouteUtils.emptyRoute();
    if (departure) {
      r.departureAirport = departure.icaoStruct;
    }
    if (destination) {
      r.destinationAirport = destination.icaoStruct;
    }
    const cruise = highest(route);
    const cruiseAltitude = altitude(cruise.feet, cruise.flightLevel);
    if (cruiseAltitude) {
      r.cruiseAltitude = cruiseAltitude;
    }
    r.isVfr = !!route.vfr;
    return r;
  }

  /**
   * An airport's elevation in feet, or NaN: the highest of its own and its
   * runways', as older facilities have none of their own, and one missing
   * may be 0.
   */
  function elevationFt(airport) {
    const meters = (airport.runways || [])
      .map((rwy) => rwy.elevation)
      .concat(airport.altitude)
      .filter((m) => Number.isFinite(m));
    // Whole feet: a round elevation in meters comes back a little above it,
    // which would round the circuit altitude up a step.
    return meters.length > 0
      ? Math.round(Math.max(...meters) / METERS_PER_FT)
      : NaN;
  }

  /**
   * 4300 as 4,300, whole: the sim's browser engine may know no locales.
   * Anything but a number, as from another program than SkyDemonConnect,
   * is NaN, never HTML.
   */
  function thousands(v) {
    return String(Math.round(Number(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  /** A level as SkyDemon shows it: 4,500 ft, or FL55. */
  function levelText(feet, flightLevel) {
    return flightLevel
      ? "FL" + Math.round(feet / 100)
      : thousands(Math.round(feet)) + " ft";
  }

  /**
   * Which of hooks the scripts found, said once as an instrument or the
   * EFB app starts: those found, then each not found, with what is done
   * without it, e.g. "dialog open (openPopup): found; pane wanted
   * (desiredDisplayPane): not found, with no pane selected, one dialog
   * for both panes".
   * @param {Hook[]} hooks
   */
  function hooksText(hooks) {
    const found = hooks.filter((h) => h.found).map((h) => h.name);
    const parts = found.length > 0 ? [found.join(", ") + ": found"] : [];
    for (const h of hooks) {
      if (!h.found) {
        parts.push(h.name + ": not found, " + h.without);
      }
    }
    return parts.join("; ");
  }

  /**
   * The console's line of hooksText, of what, e.g. the G3000.
   * @param {string} what
   * @param {Hook[]} hooks
   */
  function hooksLine(what, hooks) {
    return "[SkyDemonConnect] " + what + " hooks: " + hooksText(hooks);
  }

  /**
   * Keeps hooksText for SkyDemonConnect's log, as a note of its own, see
   * HOOKS_NOTE, which goes with the next request answered: see
   * keepNotes.
   * @param {Hook[]} hooks
   */
  function keepHooks(hooks) {
    keepNotes([HOOKS_NOTE + hooksText(hooks)], false);
  }
  // ---- end shared: helpers ----
