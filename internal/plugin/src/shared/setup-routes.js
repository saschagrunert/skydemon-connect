  // ---- shared: setup-routes ----
  /**
   * Whether route is was, the route set up, saved again in SkyDemon,
   * changed or not: the same file's same route, from the same start, see
   * CockpitSetup.again. Its ID changes with its points and level.
   * @param {ServerRoute} route
   * @param {ServerRoute | null} was
   */
  function savedAgain(route, was) {
    if (!was) {
      return false;
    }
    const a = route.points[0];
    const b = was.points[0];
    return (
      route.name === was.name &&
      route.routeNumber === was.routeNumber &&
      (route.savedAt || 0) !== (was.savedAt || 0) &&
      !!a &&
      !!b &&
      Math.abs(a.lat - b.lat) < START_SAME_DEG &&
      Math.abs(a.lon - b.lon) < START_SAME_DEG
    );
  }

  /**
   * How the aircraft stands in a turnaround, by blocks, see Blocks.ground:
   * "on blocks with the engine stopped", the engines of an aircraft with
   * more; of one whose engines were never seen running, e.g. an electric
   * one or a glider, as Blocks.stillStand takes it.
   * @param {Blocks} blocks
   */
  function turnaroundText(blocks) {
    if (!blocks.ran) {
      return (
        "on blocks for " +
        PARKED_S +
        " s with the parking brake set, or for " +
        STILL_S / 60 +
        " min"
      );
    }
    const n = simCount("NUMBER OF ENGINES", MAX_ENGINES);
    return "on blocks with the engine" + (n > 1 ? "s" : "") + " stopped";
  }

  /**
   * Why the cockpit set-up sets up for route in a turnaround, see
   * CockpitSetup.flown, for the log and its state, see armedLine, e.g.
   * "after the landing at EDDP, on blocks with the engine stopped": at
   * the route's start, by the sim's code of its airport, else its
   * ident, if any, but not for the airport alone, whose name says it;
   * how is how the aircraft stands, see turnaroundText.
   * @param {ServerRoute} route
   * @param {string} how
   */
  function turnaroundWhy(route, how) {
    const at = airportOnly(route)
      ? ""
      : (route.airports || [])[0] || route.points[0].ident || "";
    return "after the landing" + (at ? " at " + at : "") + ", " + how;
  }

  // The ID of the route the cockpit set-up sets up without a route, see
  // airportRoute, before the airport's code: SkyDemonConnect's routes'
  // IDs are hex, never this.
  const AIRPORT_ROUTE = "airport:";

  /**
   * The route the cockpit set-up sets up for where no route counts for
   * the flight, see CockpitSetup.airport: of fac alone, the sim's
   * airport where the aircraft stands, its one point, named e.g. "EDDS,
   * without a route"; VFR, as a flight without a route most likely is,
   * so that COM1's standby, after the field's own frequencies, is its
   * FIS first, see departureCalls; no level, nor loads. Its start is the airport, which the set-up's start
   * test goes by, see whyNot.
   * @returns {ServerRoute}
   */
  function airportRoute(fac) {
    const code = ident(fac);
    return {
      id: AIRPORT_ROUTE + code,
      name: code + ", without a route",
      routeNumber: 0,
      routeCount: 0,
      follows: "",
      points: [
        {
          lat: fac.lat,
          lon: fac.lon,
          levelFt: 0,
          flightLevel: false,
          levelAtEnd: false,
          aerodrome: true,
          type: "Aerodrome",
          ident: code,
        },
      ],
      airports: [code],
      savedAt: 0,
      levelFt: 0,
      flightLevel: false,
      vfr: true,
      aircraft: { name: "", registration: "" },
      loads: [],
      fuelUnit: "",
      fuelShown: "",
      fuelUnitAssumed: false,
      performance: null,
      profile: null,
      cockpitSetup: true,
    };
  }

  /**
   * Whether route is one of airportRoute's, the airport alone, not a
   * route of SkyDemon's.
   * @param {ServerRoute | null | undefined} route
   */
  function airportOnly(route) {
    return !!route && route.id.startsWith(AIRPORT_ROUTE);
  }
  // ---- end shared: setup-routes ----
